# Architecture conventions

Rules for anyone — human or agent — writing code in this repository. They exist
because this system holds protected health information, and most of them encode
a specific way it can go wrong.

## Non-negotiables

These are correctness requirements, not style preferences. A change that
violates one is a bug regardless of whether tests pass.

1. **Every PHI query is tenant-scoped.** `agencyId` comes from the
   authenticated token (`@CurrentUser()`), never from a request body, query
   parameter, or path. A well-formed id from another agency must return 404,
   not 403 — a 403 confirms the record exists.

2. **PHI reads are audited.** Any endpoint returning patient data carries
   `@Audit(AUDIT_ACTIONS.X, 'resource')`. List endpoints are audited too, with
   the result count and never the names.

3. **Audit `details` never contains PHI.** `AuditService` redacts against
   `AUDIT_REDACTED_FIELDS` before writing. If you add a field holding clinical
   content or an identifier, add it to that list in the same change.

4. **Nothing PHI-bearing is hard-deleted.** Deactivate, void, or cancel.
   `onDelete: Cascade` in the schema exists for child rows of an already-scoped
   parent, not as a deletion strategy.

5. **No clinical content in SMS or email.** Those channels leave BAA-covered
   systems. Send a notice and a deep link; the PHI stays behind authentication.

6. **Secrets come from the environment.** Never a committed file, never a
   default in code, never a log line. Add new required settings to
   `validate-config.ts` so a missing one fails at boot.

7. **Sensitive identifiers are encrypted at rest.** SSNs, tax IDs, and TOTP
   secrets go through `EncryptionService`. They are never returned in full —
   `maskSsn()` produces the only form allowed in a response.

## Where code goes

| Concern | Location |
| --- | --- |
| Shared between server and clients | `packages/shared/src/` |
| Business logic | `apps/api/src/modules/<domain>/*.service.ts` |
| HTTP surface | `apps/api/src/modules/<domain>/*.controller.ts` |
| Request validation | `apps/api/src/modules/<domain>/dto/` |
| Cross-cutting infrastructure | `apps/api/src/common/` |

Controllers stay thin: validate, delegate, return. Logic worth testing belongs
in a service, and services take primitives and DTOs rather than `Request`.

If a rule or calculation must agree between the API and a client — permission
sets, geo-fence maths, X12 formatting, clinical ranges — it goes in
`packages/shared`. Duplicating it is how the two sides silently diverge.

## Adding an endpoint

```ts
@Get(':id')
@RequirePermissions(PERMISSIONS.PATIENTS_READ)
@Audit(AUDIT_ACTIONS.VIEW_PATIENT, 'patients')
findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
  return this.patients.findOne(user, id);
}
```

Every element is load-bearing: `@RequirePermissions` over `@Roles` (permissions
survive role reshuffles), `ParseUUIDPipe` to reject malformed ids before they
reach the database, `@Audit` because it returns PHI, and `@CurrentUser` so the
service can scope the query itself.

Routes are authenticated by default. `@Public()` is an explicit, rare opt-out —
and "public" still means authenticated by other means, as the Twilio webhooks
show with their signature verification.

## Database

- Migrations, never `db push`, outside a local scratch database.
- Index anything a list view filters or sorts on. The composite indexes on
  `visits` and `evv_records` are the difference between a dashboard that loads
  and one that times out on a real agency's data volume.
- `Json` columns are for genuinely variable payloads — OASIS item sets, custom
  assessments. Anything queried, reported on, or aggregated gets a real column.
- Money is `Decimal`, never `Float`. Rates, charges, and payments must round
  exactly, and a cent lost to binary floating point is a reconciliation defect.
- `Decimal` arrives in JavaScript as a `Prisma.Decimal`. Wrap it in `Number()`
  before arithmetic, and construct it with `new Prisma.Decimal(x.toFixed(2))`
  when writing.

## Time

- Store UTC. Always.
- Agency-local dates go through `toISODateInTimezone` and `combineDateAndTime`.
  A visit "on the 3rd" means the 3rd where the patient lives, and the offset is
  DST-dependent — see the timezone tests in `packages/shared`.
- Prisma returns a `@db.Time` column as a `Date` on the epoch. Take the clock
  portion (`toISOString().slice(11, 16)`); do not treat it as an instant.

## Errors

Throw Nest's HTTP exceptions; `HttpExceptionFilter` shapes the response.

Never forward a raw database error. A Prisma message names tables, columns, and
constraint values, which for a unique-email violation discloses whether an
account exists. The filter translates known codes; add to it rather than
catching per-endpoint.

Match the response to the fact:

- `NotFoundException` — absent, **or** present but outside the caller's scope.
- `ForbiddenException` — the caller may see the resource exists but cannot act.
- `ConflictException` — a legitimate request that the current state refuses:
  a claimed shift, a started visit, an invalid claim transition.

## Background work

Anything that can be slow or can fail independently goes on a BullMQ queue:
claim submission, notification delivery, EVV aggregator transmission, report
generation. A Twilio timeout must never fail the clock-out that triggered it.

Jobs must be idempotent. They will be retried, sometimes after partial success.

## Testing

Test the things that are quietly wrong when they break, not the framework.
Worth covering:

- Anything with real arithmetic: geo-fencing, overtime splits, X12 control
  numbers, remittance balancing.
- Boundaries: DST transitions, month ends, the exact hour overtime begins,
  authorisation exhaustion at the final unit.
- Access control: that a caregiver cannot reach a patient outside their
  caseload, that a portal account cannot reach another patient.

Fixtures use fictional names and structurally invalid SSNs. Never copy a real
record into a test, a seed, or a comment.

## Style

Match the surrounding code. Beyond that:

- Comments explain *why*, especially where the obvious approach is wrong.
  `// this is the FLSA workweek, not the pay period` earns its place;
  `// increment the counter` does not.
- Name things after the domain: `certificationPeriodEnd`, not `endDate2`.
- `any` needs a reason next to it. Prisma's deep includes are the usual one.
- Prefer a boring explicit branch to a clever one-liner. This code is read by
  people debugging a payroll discrepancy at speed.
