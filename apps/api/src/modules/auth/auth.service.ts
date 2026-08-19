import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import * as bcrypt from 'bcrypt';
import { authenticator } from 'otplib';
import {
  AUDIT_ACTIONS,
  MOBILE_APP_ROLES,
  PORTAL_ROLES,
  WEB_DASHBOARD_ROLES,
  permissionsForRole,
  safeCompare,
  type AuthTokens,
  type AuthenticatedUser,
  type UserRole,
} from '@alora/shared';
import { AuditService } from '../../common/services/audit.service';
import { EncryptionService } from '../../common/services/encryption.service';
import { PrismaService } from '../../common/services/prisma.service';
import { RedisService } from '../../common/services/redis.service';
import type { LoginDto } from './dto/login.dto';

export type ClientSurface = 'web' | 'mobile' | 'portal';

export interface LoginContext {
  ipAddress?: string;
  userAgent?: string;
  surface: ClientSurface;
  correlationId?: string;
}

const SURFACE_ROLES: Record<ClientSurface, UserRole[]> = {
  web: WEB_DASHBOARD_ROLES,
  mobile: MOBILE_APP_ROLES,
  portal: PORTAL_ROLES,
};

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly bcryptRounds: number;
  private readonly maxFailedAttempts: number;
  private readonly lockMinutes: number;
  private readonly idleTimeoutSeconds: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly redis: RedisService,
    private readonly encryption: EncryptionService,
    private readonly audit: AuditService,
  ) {
    this.bcryptRounds = this.config.get<number>('security.bcryptRounds', 12);
    this.maxFailedAttempts = this.config.get<number>('security.maxFailedLoginAttempts', 5);
    this.lockMinutes = this.config.get<number>('security.accountLockMinutes', 30);
    this.idleTimeoutSeconds =
      this.config.get<number>('security.sessionIdleTimeoutMinutes', 15) * 60;
  }

  async login(dto: LoginDto, context: LoginContext) {
    const user = await this.prisma.user.findFirst({
      where: { email: dto.email.toLowerCase().trim() },
      include: { staffProfile: true, agency: { select: { id: true, isActive: true } } },
    });

    // Always spend the cost of a hash comparison, even when no such user
    // exists, so response timing does not disclose which emails are registered.
    const passwordMatches = user
      ? await bcrypt.compare(dto.password, user.passwordHash)
      : await this.dummyCompare(dto.password);

    if (!user || !passwordMatches) {
      if (user) await this.registerFailedAttempt(user.id, user.agencyId, context);
      throw new UnauthorizedException('Invalid email or password.');
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
      throw new UnauthorizedException(
        `Account is locked. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      );
    }

    if (!user.isActive || !user.agency.isActive) {
      throw new UnauthorizedException('This account is no longer active.');
    }

    // A caregiver has no business in the billing dashboard, and a patient
    // portal login must never mint a token that opens the admin app.
    if (!SURFACE_ROLES[context.surface].includes(user.role)) {
      await this.audit.record({
        agencyId: user.agencyId,
        userId: user.id,
        action: AUDIT_ACTIONS.LOGIN_FAILED,
        details: { reason: 'wrong_surface', surface: context.surface, role: user.role },
        ipAddress: context.ipAddress,
        correlationId: context.correlationId,
      });
      throw new ForbiddenException('This account cannot sign in from this application.');
    }

    if (user.is2faEnabled) {
      if (!dto.totpCode) {
        // Credentials were correct; the client should now prompt for a code.
        return { requires2fa: true as const };
      }
      if (!this.verifyTotp(user.twoFaSecret, dto.totpCode)) {
        await this.registerFailedAttempt(user.id, user.agencyId, context);
        throw new UnauthorizedException('Invalid verification code.');
      }
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
    });

    const tokens = await this.issueTokens(
      {
        id: user.id,
        agencyId: user.agencyId,
        email: user.email,
        role: user.role as UserRole,
        permissions: permissionsForRole(user.role as UserRole),
        sessionId: randomUUID(),
        staffProfileId: user.staffProfile?.id,
      },
      context,
    );

    await this.audit.record({
      agencyId: user.agencyId,
      userId: user.id,
      action: AUDIT_ACTIONS.LOGIN_SUCCESS,
      details: { surface: context.surface },
      ipAddress: context.ipAddress,
      userAgent: context.userAgent,
      correlationId: context.correlationId,
    });

    return {
      user: this.toPublicUser(user),
      tokens,
    };
  }

  /**
   * Rotate a refresh token.
   *
   * The old token is revoked as it is used. If a revoked token is ever
   * presented again, that is a replay - the whole session family is killed
   * rather than just refusing the one request, because the only ways it
   * happens are a stolen token or a cloned device.
   */
  async refresh(refreshToken: string, context: LoginContext) {
    let payload: { sub: string; sid: string };
    try {
      payload = await this.jwt.verifyAsync(refreshToken, {
        secret: this.config.get<string>('jwt.refreshSecret'),
      });
    } catch {
      throw new UnauthorizedException('Invalid refresh token.');
    }

    const tokenHash = this.encryption.hash(refreshToken);
    const stored = await this.prisma.refreshToken.findFirst({
      where: { userId: payload.sub, tokenHash },
    });

    if (!stored) {
      throw new UnauthorizedException('Invalid refresh token.');
    }

    if (stored.revokedAt) {
      this.logger.warn(`Refresh token replay detected for session ${payload.sid}.`);
      await this.revokeSessionFamily(payload.sub, payload.sid);
      throw new UnauthorizedException('This session has been terminated. Please sign in again.');
    }

    if (stored.expiresAt < new Date()) {
      throw new UnauthorizedException('Refresh token has expired.');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { staffProfile: true, agency: { select: { isActive: true } } },
    });

    if (!user?.isActive || !user.agency.isActive) {
      throw new UnauthorizedException('This account is no longer active.');
    }

    await this.prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    });

    const tokens = await this.issueTokens(
      {
        id: user.id,
        agencyId: user.agencyId,
        email: user.email,
        // Permissions are re-resolved on refresh, so a role change lands
        // within one access-token lifetime.
        role: user.role as UserRole,
        permissions: permissionsForRole(user.role as UserRole),
        sessionId: stored.sessionId,
        staffProfileId: user.staffProfile?.id,
      },
      context,
    );

    return { tokens };
  }

  async logout(userId: string, sessionId: string, agencyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId, sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.redis.del(`session:activity:${sessionId}`, `session:established:${sessionId}`);
    await this.audit.record({ agencyId, userId, action: AUDIT_ACTIONS.LOGOUT });
  }

  /** Sign out every device. Used on password change and by an admin revoking access. */
  async logoutAll(userId: string, agencyId: string): Promise<void> {
    const sessions = await this.prisma.refreshToken.findMany({
      where: { userId, revokedAt: null },
      select: { sessionId: true },
    });
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.redis.del(
      ...sessions.flatMap((s) => [
        `session:activity:${s.sessionId}`,
        `session:established:${s.sessionId}`,
      ]),
    );
    await this.audit.record({ agencyId, userId, action: AUDIT_ACTIONS.LOGOUT });
  }

  async changePassword(
    userId: string,
    agencyId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });

    if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
      throw new UnauthorizedException('Current password is incorrect.');
    }
    if (await bcrypt.compare(newPassword, user.passwordHash)) {
      throw new BadRequestException('The new password must differ from the current one.');
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash: await bcrypt.hash(newPassword, this.bcryptRounds),
        passwordChangedAt: new Date(),
      },
    });

    // A password change invalidates every existing session: if the reason was
    // a suspected compromise, leaving other devices signed in defeats it.
    await this.logoutAll(userId, agencyId);
    await this.audit.record({ agencyId, userId, action: AUDIT_ACTIONS.PASSWORD_CHANGED });
  }

  async setupTwoFactor(userId: string, email: string): Promise<{ secret: string; otpauthUrl: string }> {
    const secret = authenticator.generateSecret();
    // Stored encrypted and not yet enabled - enabling requires proving the
    // user can generate a code, so a failed setup cannot lock them out.
    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFaSecret: this.encryption.encrypt(secret) },
    });
    return {
      secret,
      otpauthUrl: authenticator.keyuri(email, 'Alora Health', secret),
    };
  }

  async confirmTwoFactor(userId: string, agencyId: string, code: string): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!this.verifyTotp(user.twoFaSecret, code)) {
      throw new BadRequestException('Invalid verification code.');
    }
    await this.prisma.user.update({ where: { id: userId }, data: { is2faEnabled: true } });
    await this.audit.record({ agencyId, userId, action: AUDIT_ACTIONS.TWO_FA_ENABLED });
  }

  async validateJwtUser(payload: {
    sub: string;
    agencyId: string;
    role: UserRole;
    permissions: string[];
    sid: string;
  }): Promise<AuthenticatedUser | null> {
    // Checked on every request, not just at login: this is what makes an
    // urgent deactivation take effect immediately rather than in 15 minutes.
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        agencyId: true,
        email: true,
        role: true,
        isActive: true,
        staffProfile: { select: { id: true, discipline: true, isActive: true } },
      },
    });

    if (!user?.isActive) return null;

    return {
      id: user.id,
      agencyId: user.agencyId,
      email: user.email,
      role: user.role as UserRole,
      permissions: payload.permissions,
      sessionId: payload.sid,
      staffProfileId: user.staffProfile?.id,
      discipline: user.staffProfile?.discipline,
    };
  }

  private async issueTokens(user: AuthenticatedUser, context: LoginContext): Promise<AuthTokens> {
    const accessTtl = this.config.get<string>('jwt.accessTtl', '15m');
    const refreshTtl = this.config.get<string>('jwt.refreshTtl', '7d');

    const accessToken = await this.jwt.signAsync(
      {
        sub: user.id,
        agencyId: user.agencyId,
        role: user.role,
        permissions: user.permissions,
        sid: user.sessionId,
      },
      { secret: this.config.get<string>('jwt.accessSecret'), expiresIn: accessTtl },
    );

    const refreshToken = await this.jwt.signAsync(
      { sub: user.id, sid: user.sessionId },
      { secret: this.config.get<string>('jwt.refreshSecret'), expiresIn: refreshTtl },
    );

    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        // Only the hash is stored: a leaked database gives no usable tokens.
        tokenHash: this.encryption.hash(refreshToken),
        sessionId: user.sessionId,
        deviceInfo: context.userAgent?.slice(0, 255),
        ipAddress: context.ipAddress,
        expiresAt: new Date(Date.now() + this.parseTtlMs(refreshTtl)),
      },
    });

    // Marks the session as live so HipaaSessionGuard can tell "never seen"
    // from "idled out".
    await this.redis.set(
      `session:established:${user.sessionId}`,
      String(Date.now()),
      Math.floor(this.parseTtlMs(refreshTtl) / 1000),
    );
    await this.redis.set(`session:activity:${user.sessionId}`, String(Date.now()), this.idleTimeoutSeconds);

    return {
      accessToken,
      refreshToken,
      expiresIn: Math.floor(this.parseTtlMs(accessTtl) / 1000),
      tokenType: 'Bearer',
    };
  }

  private async registerFailedAttempt(
    userId: string,
    agencyId: string,
    context: LoginContext,
  ): Promise<void> {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { failedLoginAttempts: { increment: 1 } },
      select: { failedLoginAttempts: true },
    });

    await this.audit.record({
      agencyId,
      userId,
      action: AUDIT_ACTIONS.LOGIN_FAILED,
      details: { attempt: user.failedLoginAttempts },
      ipAddress: context.ipAddress,
      userAgent: context.userAgent,
      correlationId: context.correlationId,
    });

    if (user.failedLoginAttempts >= this.maxFailedAttempts) {
      await this.prisma.user.update({
        where: { id: userId },
        data: { lockedUntil: new Date(Date.now() + this.lockMinutes * 60_000) },
      });
      await this.audit.record({
        agencyId,
        userId,
        action: AUDIT_ACTIONS.ACCOUNT_LOCKED,
        ipAddress: context.ipAddress,
      });
    }
  }

  private async revokeSessionFamily(userId: string, sessionId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId, sessionId },
      data: { revokedAt: new Date() },
    });
    await this.redis.del(`session:activity:${sessionId}`, `session:established:${sessionId}`);
  }

  private verifyTotp(encryptedSecret: string | null, code: string): boolean {
    const secret = this.encryption.decrypt(encryptedSecret);
    if (!secret) return false;
    // otplib's own check is constant-time over the window; the explicit
    // comparison below guards the single-step path.
    if (authenticator.check(code, secret)) return true;
    return safeCompare(code, authenticator.generate(secret));
  }

  /**
   * Burn roughly the same time as a real bcrypt comparison when the account
   * does not exist, so login timing cannot be used to enumerate users.
   */
  private async dummyCompare(password: string): Promise<boolean> {
    const placeholder = '$2b$12$C6UzMDM.H6dfI/f/IKcEeO1SgV0aBRTsK8N.G0KX7GWzO9lPvXm6y';
    await bcrypt.compare(password, placeholder);
    return false;
  }

  private parseTtlMs(ttl: string): number {
    const match = /^(\d+)([smhd])$/.exec(ttl);
    if (!match) return 15 * 60_000;
    const value = Number(match[1]);
    const unit = match[2];
    const multipliers: Record<string, number> = {
      s: 1000,
      m: 60_000,
      h: 3_600_000,
      d: 86_400_000,
    };
    return value * multipliers[unit];
  }

  private toPublicUser(user: {
    id: string;
    agencyId: string;
    email: string;
    firstName: string;
    lastName: string;
    phone: string | null;
    role: string;
    isActive: boolean;
    is2faEnabled: boolean;
    lastLoginAt: Date | null;
  }) {
    return {
      id: user.id,
      agencyId: user.agencyId,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      phone: user.phone,
      role: user.role as UserRole,
      isActive: user.isActive,
      is2faEnabled: user.is2faEnabled,
      lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    };
  }
}
