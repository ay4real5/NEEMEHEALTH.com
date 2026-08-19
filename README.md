# Alora Health

A home health agency management platform: scheduling, electronic visit
verification, clinical documentation, multi-payer billing, payroll, and
compliance reporting, across a web dashboard, a caregiver mobile app, and a
patient portal.

## Quick start

```bash
cp .env.example .env
# Generate the field-encryption key (SSNs, tax IDs, TOTP secrets):
openssl rand -base64 32   # paste into FIELD_ENCRYPTION_KEY

npm install
docker compose up -d postgres redis

npm run build -w @alora/shared          # apps import the shared package
npx prisma migrate dev --schema apps/api/prisma/schema.prisma
npm run db:seed

npm run dev
```

| Surface | URL | Sign in as |
| --- | --- | --- |
| Admin dashboard | http://localhost:3000 | `admin@riverbend.example` |
| Patient portal | http://localhost:3001 | seeded portal account |
| API + Swagger | http://localhost:4000/docs | — |
| Caregiver app | `npm run dev -w @alora/mobile` | `aide@riverbend.example` |

Seeded password for every demo account: `AloraDemo2026!`

## Layout

```
packages/shared     Types, RBAC tables, validators, EDI and geo utilities
apps/api            NestJS modular monolith - the whole backend
apps/web            Next.js admin dashboard
apps/portal         Next.js patient and family portal
apps/mobile         Expo caregiver app, offline-first
docker/             Container builds
```

`packages/shared` is a real dependency, not a convenience: the EVV geo-fence
maths, the permission matrix, and the X12 helpers must behave identically on
the server and in both clients, and duplicating them is how they drift.

## The constraints that shaped this

Some decisions look odd without the reason behind them. The important ones:

**A failed geo-fence check never blocks a clock-in.** A caregiver standing at
the door with no GPS signal must still be able to start work. The event is
recorded, flagged as an exception, and resolved by a supervisor. Refusing the
clock-in would only push people to reconstruct times from memory later, which
is worse evidence and worse care.

**Payroll derives from verified EVV records, never from the schedule.** A
visit that was scheduled but never clocked pays nothing. Paying off the
schedule is how agencies pay for visits that did not happen — and when the same
visit was also billed, how that becomes a false claim.

**Notifications sent over SMS and email carry no clinical content.** Those
channels leave systems covered by a BAA. An outbound message says something
needs attention and links into the authenticated app; the PHI stays behind the
login.

**Nothing holding PHI is hard-deleted.** Users are deactivated, documents are
voided, visits are cancelled. A record that someone accessed a chart has to
outlive the chart's edit history.

**Reads are audited, not just writes.** "Who opened this record" is the
question a breach investigation actually asks, and it is unanswerable from a
write-only log.

**Location is captured at exactly two moments.** Clock-in and clock-out. There
is no background tracking and no live "where is my caregiver" view. State EVV
rules require proof a visit happened at the home; they do not license following
a worker through their day.

## Commands

```bash
npm run dev              # every app in watch mode
npm test                 # all workspaces
npm run typecheck
npm run lint

npm run db:migrate       # apply migrations
npm run db:seed          # demo agency, staff, patients, a week of visits
npm run db:studio        # Prisma Studio
```

Per workspace: `npm test -w @alora/api`, `npm run dev -w @alora/web`, and so on.

## Configuration

Every setting lives in `.env`; see `.env.example` for the annotated list. The
API validates its configuration at boot and **refuses to start in production**
without `FIELD_ENCRYPTION_KEY`, distinct JWT secrets of at least 32 characters,
and the storage settings. Failing at boot is much better than discovering a
malformed key when a nurse saves an admission.

External services are optional in development — Twilio, SendGrid, FCM, and S3
all fall back to logging — so the whole system runs with only Postgres and
Redis.

## Compliance posture

This is the technical groundwork for HIPAA compliance, not compliance itself.
The platform provides encryption at rest and in transit, role-based access with
minimum-necessary defaults, an append-only audit trail with six-year retention,
session timeouts, and PHI redaction in logs.

Actually operating it compliantly still requires organisational work this
repository cannot do: signed BAAs with every vendor that touches PHI (AWS,
Twilio, SendGrid, your clearinghouse and EVV aggregator), a security risk
analysis, workforce training, breach-notification procedures, and a designated
privacy officer.

The EVV state table in `packages/shared/src/constants/evv-states.ts` is a seed
default. Aggregator assignments change as states re-procure — verify against
the state Medicaid agency before going live anywhere new.

## Testing

```bash
npm test                        # everything
npm test -w @alora/shared       # geo, crypto, X12, clinical validators
npm test -w @alora/api          # EDI 837/835, conflicts, payroll
```

The tests worth reading first are the ones covering things that are quietly
wrong when they break: `packages/shared/src/utils/utils.spec.ts` (DST-aware
scheduling, geo-fence accuracy credit, AES-GCM tamper detection) and
`apps/api/src/modules/billing/edi/edi.spec.ts` (X12 envelope structure,
hierarchical level numbering, CAS adjustment parsing, remittance balancing).

## Contributing

See `AGENTS.md` for the architectural conventions, and `CONTRIBUTING.md` for
workflow. The short version: PHI-bearing queries are always tenant-scoped,
every new PHI endpoint gets an `@Audit` decorator, and no clinical content goes
into an SMS.
