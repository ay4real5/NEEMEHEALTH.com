import { Injectable, NotFoundException } from '@nestjs/common';
import type { Discipline, Prisma } from '@prisma/client';
import { AUDIT_ACTIONS, maskSsn } from '@alora/shared';
import { AuditService } from '../../common/services/audit.service';
import { EncryptionService } from '../../common/services/encryption.service';
import { PrismaService } from '../../common/services/prisma.service';
import { paginated } from '../../common/dto/pagination.dto';
import { CredentialsService } from './credentials.service';
import type { CreateStaffDto, ListStaffDto, UpdateStaffDto } from './dto/staff.dto';

@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly credentials: CredentialsService,
    private readonly audit: AuditService,
  ) {}

  async list(agencyId: string, query: ListStaffDto) {
    const where: Prisma.StaffProfileWhereInput = {
      agencyId,
      ...(query.discipline ? { discipline: query.discipline as Discipline } : {}),
      ...(query.activeOnly !== false ? { isActive: true } : {}),
      ...(query.search
        ? {
            user: {
              OR: [
                { lastName: { contains: query.search, mode: 'insensitive' } },
                { firstName: { contains: query.search, mode: 'insensitive' } },
              ],
            },
          }
        : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.staffProfile.findMany({
        where,
        include: {
          user: {
            select: { id: true, firstName: true, lastName: true, email: true, phone: true },
          },
          credentials: { select: { credentialType: true, expiryDate: true, status: true } },
        },
        orderBy: { user: { lastName: 'asc' } },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.staffProfile.count({ where }),
    ]);

    // Compliance status rides along with the list, because a scheduler
    // choosing a caregiver needs to see it before assigning, not after.
    const data = await Promise.all(
      rows.map(async (staff) => ({
        ...this.stripSensitive(staff),
        compliance: await this.credentials.complianceSummary(agencyId, staff.id),
      })),
    );

    return paginated(data, total, query.page, query.limit);
  }

  async findOne(agencyId: string, id: string) {
    const staff = await this.prisma.staffProfile.findFirst({
      where: { id, agencyId },
      include: {
        user: {
          select: { id: true, firstName: true, lastName: true, email: true, phone: true, isActive: true },
        },
        credentials: { orderBy: { expiryDate: 'asc' } },
        availability: { orderBy: { dayOfWeek: 'asc' } },
        timeOff: { where: { status: { in: ['pending', 'approved'] } } },
      },
    });
    if (!staff) throw new NotFoundException('Staff member not found.');

    return {
      ...this.stripSensitive(staff),
      compliance: await this.credentials.complianceSummary(agencyId, id),
    };
  }

  async create(agencyId: string, dto: CreateStaffDto, actorUserId: string) {
    const staff = await this.prisma.staffProfile.create({
      data: {
        agencyId,
        userId: dto.userId,
        employeeId: dto.employeeId,
        discipline: dto.discipline as Discipline,
        hireDate: dto.hireDate ? new Date(dto.hireDate) : null,
        employmentType: dto.employmentType ?? 'full_time',
        hourlyRate: dto.hourlyRate,
        perVisitRate: dto.perVisitRate,
        overtimeRate: dto.overtimeRate,
        mileageRate: dto.mileageRate,
        // Payroll needs the SSN, so it is stored encrypted rather than not
        // stored - but it never leaves this service in the clear.
        ssnEncrypted: dto.ssn ? this.encryption.encrypt(dto.ssn) : null,
        addressLine1: dto.addressLine1,
        city: dto.city,
        state: dto.state,
        zip: dto.zip,
        serviceAreaZipCodes: dto.serviceAreaZipCodes ?? [],
        maxPatients: dto.maxPatients,
        skills: dto.skills ?? [],
        languages: dto.languages ?? [],
      },
      include: { user: { select: { firstName: true, lastName: true, email: true } } },
    });

    await this.audit.record({
      agencyId,
      userId: actorUserId,
      action: 'CREATE_STAFF_PROFILE',
      resourceType: 'staff_profiles',
      resourceId: staff.id,
      details: { discipline: dto.discipline },
    });

    return this.stripSensitive(staff);
  }

  async update(agencyId: string, id: string, dto: UpdateStaffDto, actorUserId: string) {
    const existing = await this.prisma.staffProfile.findFirst({ where: { id, agencyId } });
    if (!existing) throw new NotFoundException('Staff member not found.');

    const staff = await this.prisma.staffProfile.update({
      where: { id },
      data: {
        employeeId: dto.employeeId,
        hourlyRate: dto.hourlyRate,
        perVisitRate: dto.perVisitRate,
        overtimeRate: dto.overtimeRate,
        mileageRate: dto.mileageRate,
        serviceAreaZipCodes: dto.serviceAreaZipCodes,
        maxPatients: dto.maxPatients,
        skills: dto.skills,
        languages: dto.languages,
        isActive: dto.isActive,
        terminationDate: dto.terminationDate ? new Date(dto.terminationDate) : undefined,
        ...(dto.ssn ? { ssnEncrypted: this.encryption.encrypt(dto.ssn) } : {}),
      },
      include: { user: { select: { firstName: true, lastName: true, email: true } } },
    });

    await this.audit.record({
      agencyId,
      userId: actorUserId,
      action: AUDIT_ACTIONS.UPDATE_USER,
      resourceType: 'staff_profiles',
      resourceId: id,
      details: { fields: Object.keys(dto) },
    });

    return this.stripSensitive(staff);
  }

  /** Replaces the encrypted SSN with a masked view before it leaves the service. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private stripSensitive(staff: any) {
    const { ssnEncrypted, ...rest } = staff;
    const ssn = this.encryption.decrypt(ssnEncrypted);
    return { ...rest, ssnMasked: ssn ? maskSsn(ssn) : null };
  }
}
