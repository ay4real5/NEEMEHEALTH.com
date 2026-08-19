import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  AUDIT_ACTIONS,
  calculateAge,
  isValidSsn,
  maskSsn,
  type AuthenticatedUser,
} from '@alora/shared';
import { AuditService } from '../../common/services/audit.service';
import { EncryptionService } from '../../common/services/encryption.service';
import { PrismaService } from '../../common/services/prisma.service';
import { paginated } from '../../common/dto/pagination.dto';
import type { CreatePatientDto, ListPatientsDto, UpdatePatientDto } from './dto/patient.dto';

/**
 * Patient records.
 *
 * Three rules run through every method here:
 *  - Tenant scoping is on every query. `agencyId` comes from the token, never
 *    from the request, so a well-formed id from another agency returns 404.
 *  - A caregiver sees only patients they are scheduled with. Minimum necessary
 *    (164.502(b)) is not satisfied by "is an employee of this agency".
 *  - The SSN is encrypted on write and never returned in full. Callers get a
 *    masked last-four, which is all an identity confirmation needs.
 */
@Injectable()
export class PatientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly audit: AuditService,
  ) {}

  async list(user: AuthenticatedUser, query: ListPatientsDto) {
    const where: Prisma.PatientWhereInput = {
      agencyId: user.agencyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? {
            OR: [
              { lastName: { contains: query.search, mode: 'insensitive' } },
              { firstName: { contains: query.search, mode: 'insensitive' } },
              { mrn: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(await this.caseloadFilter(user)),
    };

    const [data, total] = await Promise.all([
      this.prisma.patient.findMany({
        where,
        select: {
          id: true,
          mrn: true,
          firstName: true,
          lastName: true,
          dateOfBirth: true,
          status: true,
          city: true,
          state: true,
          phoneCell: true,
          admissionDate: true,
          payerPrimary: { select: { id: true, name: true, payerType: true } },
        },
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.patient.count({ where }),
    ]);

    // A list view is a PHI disclosure too, so it is audited - with the count,
    // not the names.
    this.audit.recordAsync({
      agencyId: user.agencyId,
      userId: user.id,
      action: AUDIT_ACTIONS.VIEW_PATIENT_LIST,
      resourceType: 'patients',
      details: { resultCount: data.length, search: query.search ? '[redacted]' : undefined },
    });

    return paginated(data, total, query.page, query.limit);
  }

  async findOne(user: AuthenticatedUser, id: string) {
    await this.assertCanAccess(user, id);

    const patient = await this.prisma.patient.findFirst({
      where: { id, agencyId: user.agencyId },
      include: {
        diagnoses: { orderBy: { sequenceOrder: 'asc' } },
        allergies: true,
        medications: { where: { isActive: true } },
        primaryPhysician: true,
        payerPrimary: true,
        payerSecondary: true,
        authorizations: { where: { status: 'active' } },
        carePlans: { orderBy: { certificationPeriodStart: 'desc' }, take: 3 },
      },
    });

    if (!patient) throw new NotFoundException('Patient not found.');

    return this.toResponse(patient);
  }

  async create(user: AuthenticatedUser, dto: CreatePatientDto) {
    if (dto.ssn && !isValidSsn(dto.ssn)) {
      throw new ForbiddenException('The provided SSN is not valid.');
    }

    const patient = await this.prisma.patient.create({
      data: {
        agencyId: user.agencyId,
        mrn: dto.mrn,
        firstName: dto.firstName,
        lastName: dto.lastName,
        dateOfBirth: new Date(dto.dateOfBirth),
        gender: dto.gender,
        ssnEncrypted: dto.ssn ? this.encryption.encrypt(dto.ssn) : null,
        phoneHome: dto.phoneHome,
        phoneCell: dto.phoneCell,
        email: dto.email,
        addressLine1: dto.addressLine1,
        addressLine2: dto.addressLine2,
        city: dto.city,
        state: dto.state,
        zip: dto.zip,
        latitude: dto.latitude,
        longitude: dto.longitude,
        geoFenceRadiusMeters: dto.geoFenceRadiusMeters ?? 200,
        emergencyContactName: dto.emergencyContactName,
        emergencyContactPhone: dto.emergencyContactPhone,
        emergencyContactRelation: dto.emergencyContactRelation,
        primaryPhysicianId: dto.primaryPhysicianId,
        payerPrimaryId: dto.payerPrimaryId,
        insuranceMemberId: dto.insuranceMemberId,
        medicareBeneficiaryId: dto.medicareBeneficiaryId,
        medicaidId: dto.medicaidId,
        admissionDate: dto.admissionDate ? new Date(dto.admissionDate) : null,
        status: dto.status ?? 'pending_admission',
      },
    });

    await this.audit.record({
      agencyId: user.agencyId,
      userId: user.id,
      action: AUDIT_ACTIONS.CREATE_PATIENT,
      resourceType: 'patients',
      resourceId: patient.id,
    });

    return this.toResponse(patient);
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdatePatientDto) {
    await this.assertCanAccess(user, id);

    const existing = await this.prisma.patient.findFirst({
      where: { id, agencyId: user.agencyId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Patient not found.');

    const patient = await this.prisma.patient.update({
      where: { id },
      data: {
        ...dto,
        dateOfBirth: dto.dateOfBirth ? new Date(dto.dateOfBirth) : undefined,
        admissionDate: dto.admissionDate ? new Date(dto.admissionDate) : undefined,
        dischargeDate: dto.dischargeDate ? new Date(dto.dischargeDate) : undefined,
        ssn: undefined,
        ...(dto.ssn ? { ssnEncrypted: this.encryption.encrypt(dto.ssn) } : {}),
      } as Prisma.PatientUpdateInput,
    });

    await this.audit.record({
      agencyId: user.agencyId,
      userId: user.id,
      action: AUDIT_ACTIONS.UPDATE_PATIENT,
      resourceType: 'patients',
      resourceId: id,
      details: { fields: Object.keys(dto) },
    });

    return this.toResponse(patient);
  }

  /**
   * Caregivers and nurses see only their own caseload. Returns an empty
   * filter for roles that legitimately need the whole census (schedulers,
   * billers, administrators).
   */
  private async caseloadFilter(user: AuthenticatedUser): Promise<Prisma.PatientWhereInput> {
    if (user.role !== 'caregiver' && user.role !== 'nurse') return {};
    if (!user.staffProfileId) return { id: 'none' };

    return {
      visits: {
        some: {
          staffId: user.staffProfileId,
          status: { in: ['scheduled', 'in_progress', 'completed'] },
        },
      },
    };
  }

  private async assertCanAccess(user: AuthenticatedUser, patientId: string): Promise<void> {
    if (user.role !== 'caregiver' && user.role !== 'nurse') return;

    const assigned = await this.prisma.visit.findFirst({
      where: { patientId, staffId: user.staffProfileId ?? 'none', agencyId: user.agencyId },
      select: { id: true },
    });

    if (!assigned) {
      // Same shape as "does not exist": a caregiver probing ids learns nothing
      // about who else the agency serves.
      throw new NotFoundException('Patient not found.');
    }
  }

  /** Adds derived fields and replaces the encrypted SSN with a masked view. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private toResponse(patient: any) {
    const { ssnEncrypted, ...rest } = patient;
    const ssn = this.encryption.decrypt(ssnEncrypted);
    return {
      ...rest,
      age: calculateAge(patient.dateOfBirth.toISOString().slice(0, 10)),
      ssnMasked: ssn ? maskSsn(ssn) : null,
    };
  }
}
