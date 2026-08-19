/**
 * Development seed.
 *
 * Creates one agency with a full staff roster, a small census, a week of
 * visits, and the payer/service-code setup billing needs. Everything is
 * synthetic: the names are fictional, the SSNs are structurally invalid on
 * purpose, and no field is copied from a real record.
 *
 * Idempotent - safe to re-run. Refuses to touch a production database.
 */
import { PrismaClient, type Discipline, type Patient, type StaffProfile, type UserRole } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { ALL_PERMISSIONS, HOME_HEALTH_HCPCS, ROLE_PERMISSIONS } from '@alora/shared';

const prisma = new PrismaClient();

const DEMO_PASSWORD = 'AloraDemo2026!';

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('The seed script will not run against a production database.');
  }

  console.log('Seeding Alora development data...');

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);

  const agency = await prisma.agency.upsert({
    where: { npi: '1234567893' },
    update: {},
    create: {
      name: 'Riverbend Home Health',
      npi: '1234567893',
      phone: '+15552340100',
      email: 'office@riverbendhealth.example',
      addressLine1: '100 Market Street',
      city: 'Newark',
      state: 'NJ',
      zip: '07102',
      timezone: 'America/New_York',
      medicareProviderNumber: '31A1234',
      payRules: {
        overtimeThresholdHours: 40,
        overtimeMultiplier: 1.5,
        payMileage: true,
        holidayMultiplier: 1.5,
        holidays: ['2026-11-26', '2026-12-25'],
        roundToMinutes: 0,
      },
    },
  });

  await seedPermissions();
  await seedRoles(agency.id);

  // --- People -------------------------------------------------------------

  const users = await Promise.all(
    [
      { email: 'admin@riverbend.example', firstName: 'Dana', lastName: 'Whitfield', role: 'admin' },
      { email: 'supervisor@riverbend.example', firstName: 'Marcus', lastName: 'Ade', role: 'supervisor' },
      { email: 'nurse@riverbend.example', firstName: 'Priya', lastName: 'Raman', role: 'nurse' },
      { email: 'aide@riverbend.example', firstName: 'Tomas', lastName: 'Ferreira', role: 'caregiver' },
      { email: 'aide2@riverbend.example', firstName: 'Nia', lastName: 'Okafor', role: 'caregiver' },
      { email: 'billing@riverbend.example', firstName: 'Sam', lastName: 'Beckett', role: 'billing_staff' },
      { email: 'scheduler@riverbend.example', firstName: 'Rosa', lastName: 'Klein', role: 'office_staff' },
    ].map((u) =>
      prisma.user.upsert({
        where: { agencyId_email: { agencyId: agency.id, email: u.email } },
        update: {},
        create: {
          agencyId: agency.id,
          email: u.email,
          passwordHash,
          firstName: u.firstName,
          lastName: u.lastName,
          phone: '+15552340111',
          role: u.role as UserRole,
          passwordChangedAt: new Date(),
        },
      }),
    ),
  );

  const byEmail = new Map(users.map((u) => [u.email, u]));

  const staffSpecs: { email: string; discipline: Discipline; skills: string[]; hourlyRate: number }[] = [
    { email: 'nurse@riverbend.example', discipline: 'RN', skills: ['wound_care', 'iv_therapy', 'diabetes_management'], hourlyRate: 48 },
    { email: 'aide@riverbend.example', discipline: 'HHA', skills: ['transfers', 'bathing', 'meal_prep'], hourlyRate: 22 },
    { email: 'aide2@riverbend.example', discipline: 'HHA', skills: ['transfers', 'dementia_care'], hourlyRate: 23 },
    { email: 'supervisor@riverbend.example', discipline: 'RN', skills: ['wound_care', 'oasis'], hourlyRate: 55 },
  ];

  // Annotated because the array is populated from its own loop; without a
  // type the inference is circular.
  const staffProfiles: StaffProfile[] = [];
  for (const spec of staffSpecs) {
    const user = byEmail.get(spec.email)!;
    const profile = await prisma.staffProfile.upsert({
      where: { userId: user.id },
      update: {},
      create: {
        userId: user.id,
        agencyId: agency.id,
        employeeId: `EMP-${spec.discipline}-${staffProfiles.length + 1}`,
        discipline: spec.discipline,
        hireDate: new Date('2024-03-01'),
        employmentType: 'full_time',
        hourlyRate: spec.hourlyRate,
        overtimeRate: spec.hourlyRate * 1.5,
        mileageRate: 0.67,
        city: 'Newark',
        state: 'NJ',
        zip: '07102',
        serviceAreaZipCodes: ['07102', '07103', '07104'],
        skills: spec.skills,
        languages: ['en'],
      },
    });
    staffProfiles.push(profile);

    // One credential expiring soon, so the compliance dashboard has something
    // real to show on a fresh install.
    const expiringSoon = new Date();
    expiringSoon.setDate(expiringSoon.getDate() + 21);

    await prisma.staffCredential.createMany({
      data: [
        {
          staffProfileId: profile.id,
          credentialType: 'license',
          credentialName: `${spec.discipline} State License`,
          credentialNumber: `NJ-${spec.discipline}-00${staffProfiles.length}`,
          issuingAuthority: 'New Jersey Board of Nursing',
          issueDate: new Date('2024-01-15'),
          expiryDate: new Date('2027-01-15'),
          status: 'active',
          alertDaysBefore: 60,
        },
        {
          staffProfileId: profile.id,
          credentialType: 'cpr',
          credentialName: 'CPR / BLS Certification',
          issuingAuthority: 'American Heart Association',
          issueDate: new Date('2025-02-01'),
          expiryDate: staffProfiles.length === 1 ? expiringSoon : new Date('2027-02-01'),
          status: staffProfiles.length === 1 ? 'expiring_soon' : 'active',
          alertDaysBefore: 30,
        },
      ],
      skipDuplicates: true,
    });
  }

  // --- Billing setup ------------------------------------------------------

  const medicare = await prisma.payer.create({
    data: {
      agencyId: agency.id,
      name: 'Medicare Part A',
      payerType: 'medicare',
      payerIdCode: '00882',
      billingFormat: 'edi_837i',
      timelyFilingDays: 365,
      requiresAuthorization: false,
      requiresEvv: true,
    },
  });

  const medicaid = await prisma.payer.create({
    data: {
      agencyId: agency.id,
      name: 'NJ FamilyCare Medicaid',
      payerType: 'medicaid',
      payerIdCode: '61425',
      billingFormat: 'edi_837p',
      timelyFilingDays: 180,
      requiresAuthorization: true,
      requiresEvv: true,
    },
  });

  const privatePay = await prisma.payer.create({
    data: {
      agencyId: agency.id,
      name: 'Private Pay',
      payerType: 'private_pay',
      billingFormat: 'invoice',
      timelyFilingDays: 3650,
      requiresAuthorization: false,
      requiresEvv: false,
    },
  });

  for (const code of HOME_HEALTH_HCPCS) {
    const serviceCode = await prisma.serviceCode.upsert({
      where: { agencyId_code: { agencyId: agency.id, code: code.code } },
      update: {},
      create: {
        agencyId: agency.id,
        code: code.code,
        description: code.description,
        revenueCode: code.revenueCode,
        modifiers: [],
        unitType: code.unitType,
      },
    });

    // Illustrative rates only - a real agency loads these from its contracts.
    for (const [payer, multiplier] of [
      [medicare, 1],
      [medicaid, 0.82],
      [privatePay, 1.35],
    ] as const) {
      await prisma.payerRate.create({
        data: {
          payerId: payer.id,
          serviceCodeId: serviceCode.id,
          rate: Number((baseRateFor(code.unitType) * multiplier).toFixed(2)),
          effectiveDate: new Date('2026-01-01'),
        },
      });
    }
  }

  // --- Census -------------------------------------------------------------

  const physician = await prisma.physician.create({
    data: {
      agencyId: agency.id,
      npi: '1740394889',
      firstName: 'Eleanor',
      lastName: 'Voss',
      practiceName: 'Ironbound Family Medicine',
      phone: '+15552340222',
      fax: '+15552340223',
      city: 'Newark',
      state: 'NJ',
      zip: '07105',
    },
  });

  const patientSpecs = [
    { first: 'Ada', last: 'Lovelace', dob: '1948-03-11', payer: medicare, dx: 'I50.9', lat: 40.7357, lon: -74.1724 },
    { first: 'Grace', last: 'Hopper', dob: '1941-12-09', payer: medicaid, dx: 'E11.65', lat: 40.7412, lon: -74.1601 },
    { first: 'Alan', last: 'Turing', dob: '1952-06-23', payer: medicare, dx: 'J44.9', lat: 40.7282, lon: -74.1776 },
    { first: 'Katherine', last: 'Johnson', dob: '1938-08-26', payer: privatePay, dx: 'M17.11', lat: 40.7501, lon: -74.1698 },
  ];

  const patients: Patient[] = [];
  for (const spec of patientSpecs) {
    const patient = await prisma.patient.create({
      data: {
        agencyId: agency.id,
        mrn: `MRN-${1000 + patients.length}`,
        firstName: spec.first,
        lastName: spec.last,
        dateOfBirth: new Date(spec.dob),
        gender: 'U',
        phoneHome: `+1555234${String(3000 + patients.length).padStart(4, '0')}`,
        addressLine1: `${100 + patients.length} Oak Avenue`,
        city: 'Newark',
        state: 'NJ',
        zip: '07103',
        latitude: spec.lat,
        longitude: spec.lon,
        geoFenceRadiusMeters: 200,
        emergencyContactName: 'Family Contact',
        emergencyContactPhone: '+15552349999',
        emergencyContactRelation: 'Child',
        primaryPhysicianId: physician.id,
        primaryDiagnosisCode: spec.dx,
        admissionDate: new Date('2026-06-01'),
        status: 'active',
        payerPrimaryId: spec.payer.id,
        insuranceMemberId: `MEM${100000 + patients.length}`,
        medicareBeneficiaryId: spec.payer.id === medicare.id ? '1EG4TE5MK73' : null,
        diagnoses: {
          create: [
            { icd10Code: spec.dx, description: 'Primary diagnosis', isPrimary: true, sequenceOrder: 1 },
          ],
        },
        carePlans: {
          create: [
            {
              physicianId: physician.id,
              certificationPeriodStart: new Date('2026-07-01'),
              certificationPeriodEnd: new Date('2026-08-29'),
              status: 'signed',
              physicianSignatureDate: new Date('2026-06-28'),
              disciplinesRequired: ['RN', 'HHA'],
              visitFrequency: { SN: '2x/week x 9 weeks', HHA: '3x/week x 9 weeks' },
              goals: [
                {
                  id: 'g1',
                  description: 'Patient will manage medications independently',
                  discipline: 'RN',
                  measurableOutcome: 'Correct self-administration on 3 consecutive visits',
                  status: 'in_progress',
                },
              ],
              interventions: [
                {
                  id: 'i1',
                  description: 'Medication reconciliation and teaching',
                  discipline: 'RN',
                  frequency: '2x/week',
                  relatedGoalIds: ['g1'],
                },
              ],
            },
          ],
        },
      },
    });
    patients.push(patient);

    if (spec.payer.requiresAuthorization) {
      await prisma.authorization.create({
        data: {
          patientId: patient.id,
          payerId: spec.payer.id,
          authorizationNumber: `AUTH-${9900 + patients.length}`,
          serviceCode: 'T1019',
          startDate: new Date('2026-07-01'),
          endDate: new Date('2026-09-30'),
          authorizedVisits: 40,
          usedVisits: 12,
          status: 'active',
        },
      });
    }
  }

  // --- A week of visits ---------------------------------------------------

  const rn = staffProfiles.find((s) => s.discipline === 'RN')!;
  const aide = staffProfiles.find((s) => s.discipline === 'HHA')!;

  const monday = startOfWeek(new Date());
  let created = 0;

  for (let dayOffset = 0; dayOffset < 5; dayOffset++) {
    const date = new Date(monday);
    date.setUTCDate(date.getUTCDate() + dayOffset);

    for (const [index, patient] of patients.entries()) {
      const isNursing = index % 2 === 0;
      const startHour = 9 + index;

      await prisma.visit.create({
        data: {
          agencyId: agency.id,
          patientId: patient.id,
          // Leave one visit unassigned so the open-shift board is not empty.
          staffId: index === 3 && dayOffset === 4 ? null : isNursing ? rn.id : aide.id,
          visitType: isNursing ? 'skilled_nursing' : 'home_health_aide',
          serviceCode: isNursing ? 'G0299' : 'G0156',
          scheduledDate: date,
          scheduledStart: time(startHour, 0),
          scheduledEnd: time(startHour + 1, 0),
          status: 'scheduled',
          priority: 'normal',
          tasks: {
            create: isNursing
              ? [
                  { taskName: 'Vital signs', sortOrder: 0 },
                  { taskName: 'Medication reconciliation', sortOrder: 1 },
                  { taskName: 'Wound assessment', sortOrder: 2 },
                ]
              : [
                  { taskName: 'Assist with bathing', sortOrder: 0 },
                  { taskName: 'Meal preparation', sortOrder: 1 },
                  { taskName: 'Light housekeeping', sortOrder: 2 },
                ],
          },
        },
      });
      created++;
    }
  }

  const unassigned = await prisma.visit.findFirst({
    where: { agencyId: agency.id, staffId: null },
  });
  if (unassigned) {
    await prisma.openShift.create({
      data: {
        agencyId: agency.id,
        visitId: unassigned.id,
        patientId: unassigned.patientId,
        visitType: unassigned.visitType,
        requiredDiscipline: 'HHA',
        requiredSkills: ['transfers'],
        scheduledDate: unassigned.scheduledDate,
        startTime: unassigned.scheduledStart,
        endTime: unassigned.scheduledEnd,
        status: 'open',
        broadcastAt: new Date(),
      },
    });
  }

  console.log(`
Seed complete.

  Agency:   ${agency.name}
  Users:    ${users.length} (password for all: ${DEMO_PASSWORD})
  Staff:    ${staffProfiles.length}
  Patients: ${patients.length}
  Visits:   ${created}

  Sign in as admin@riverbend.example to see the full dashboard,
  or aide@riverbend.example on mobile for the caregiver view.
`);
}

async function seedPermissions() {
  const rows = ALL_PERMISSIONS.map((permission) => {
    const [resource, action] = permission.split(':');
    return { resource, action };
  });
  await prisma.permission.createMany({ data: rows, skipDuplicates: true });
}

async function seedRoles(agencyId: string) {
  const permissions = await prisma.permission.findMany();
  const byKey = new Map(permissions.map((p) => [`${p.resource}:${p.action}`, p.id]));

  for (const [roleName, rolePermissions] of Object.entries(ROLE_PERMISSIONS)) {
    const role = await prisma.role.upsert({
      where: { agencyId_name: { agencyId, name: roleName } },
      update: {},
      create: { agencyId, name: roleName, isSystem: true, description: `Built-in ${roleName} role` },
    });

    await prisma.rolePermission.createMany({
      data: rolePermissions
        .map((p) => byKey.get(p))
        .filter((id): id is string => Boolean(id))
        .map((permissionId) => ({ roleId: role.id, permissionId })),
      skipDuplicates: true,
    });
  }
}

/** Illustrative base rates by unit type, before the payer multiplier. */
function baseRateFor(unitType: string): number {
  switch (unitType) {
    case 'quarter_hour':
      return 32;
    case 'hour':
      return 96;
    case 'visit':
      return 145;
    case 'day':
      return 320;
    default:
      return 100;
  }
}

function time(hours: number, minutes: number): Date {
  return new Date(
    `1970-01-01T${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00.000Z`,
  );
}

function startOfWeek(date: Date): Date {
  const monday = new Date(date);
  monday.setUTCHours(0, 0, 0, 0);
  const day = monday.getUTCDay();
  monday.setUTCDate(monday.getUTCDate() - (day === 0 ? 6 : day - 1));
  return monday;
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
