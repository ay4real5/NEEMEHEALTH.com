import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import type { Prisma, UserRole } from '@prisma/client';
import { AUDIT_ACTIONS, permissionsForRole } from '@alora/shared';
import { AuditService } from '../../common/services/audit.service';
import { PrismaService } from '../../common/services/prisma.service';
import { paginated, PaginationDto } from '../../common/dto/pagination.dto';
import type { CreateUserDto, UpdateUserDto } from './dto/user.dto';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  async list(agencyId: string, query: PaginationDto) {
    const where: Prisma.UserWhereInput = { agencyId };
    const [data, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        // Never select passwordHash or twoFaSecret, not even to discard later.
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          phone: true,
          role: true,
          isActive: true,
          is2faEnabled: true,
          lastLoginAt: true,
          createdAt: true,
        },
        orderBy: [{ lastName: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.user.count({ where }),
    ]);
    return paginated(data, total, query.page, query.limit);
  }

  async create(agencyId: string, dto: CreateUserDto, actorUserId: string) {
    const existing = await this.prisma.user.findFirst({
      where: { agencyId, email: dto.email.toLowerCase() },
      select: { id: true },
    });
    if (existing) throw new ConflictException('A user with that email already exists.');

    const user = await this.prisma.user.create({
      data: {
        agencyId,
        email: dto.email.toLowerCase().trim(),
        passwordHash: await bcrypt.hash(
          dto.password,
          this.config.get<number>('security.bcryptRounds', 12),
        ),
        firstName: dto.firstName,
        lastName: dto.lastName,
        phone: dto.phone,
        role: dto.role as UserRole,
        passwordChangedAt: new Date(),
      },
      select: { id: true, email: true, firstName: true, lastName: true, role: true },
    });

    await this.audit.record({
      agencyId,
      userId: actorUserId,
      action: AUDIT_ACTIONS.CREATE_USER,
      resourceType: 'users',
      resourceId: user.id,
      details: { role: dto.role },
    });

    return { ...user, permissions: permissionsForRole(dto.role as never) };
  }

  async update(agencyId: string, id: string, dto: UpdateUserDto, actorUserId: string) {
    const existing = await this.prisma.user.findFirst({ where: { id, agencyId } });
    if (!existing) throw new NotFoundException('User not found.');

    const user = await this.prisma.user.update({
      where: { id },
      data: {
        firstName: dto.firstName,
        lastName: dto.lastName,
        phone: dto.phone,
        role: dto.role as UserRole | undefined,
        isActive: dto.isActive,
      },
      select: { id: true, email: true, firstName: true, lastName: true, role: true, isActive: true },
    });

    await this.audit.record({
      agencyId,
      userId: actorUserId,
      action:
        dto.role && dto.role !== existing.role
          ? AUDIT_ACTIONS.CHANGE_ROLE
          : AUDIT_ACTIONS.UPDATE_USER,
      resourceType: 'users',
      resourceId: id,
      details: { from: existing.role, to: dto.role, isActive: dto.isActive },
    });

    return user;
  }

  /**
   * Deactivation, not deletion. A user who touched PHI must stay resolvable
   * from the audit trail for the full retention window.
   */
  async deactivate(agencyId: string, id: string, actorUserId: string) {
    const user = await this.prisma.user.findFirst({ where: { id, agencyId } });
    if (!user) throw new NotFoundException('User not found.');

    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id }, data: { isActive: false } }),
      // Kill every live session immediately rather than waiting for expiry.
      this.prisma.refreshToken.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await this.audit.record({
      agencyId,
      userId: actorUserId,
      action: AUDIT_ACTIONS.DEACTIVATE_USER,
      resourceType: 'users',
      resourceId: id,
    });

    return { id, isActive: false };
  }
}
