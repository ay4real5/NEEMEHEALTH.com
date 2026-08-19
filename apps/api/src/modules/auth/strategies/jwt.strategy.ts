import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { AuthenticatedUser, UserRole } from '@alora/shared';
import { AuthService } from '../auth.service';

interface AccessTokenPayload {
  sub: string;
  agencyId: string;
  role: UserRole;
  permissions: string[];
  sid: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    config: ConfigService,
    private readonly authService: AuthService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      // Expiry is enforced by passport-jwt rather than by us, so a stale
      // token can never slip through a hand-rolled comparison.
      ignoreExpiration: false,
      secretOrKey: config.get<string>('jwt.accessSecret'),
    });
  }

  async validate(payload: AccessTokenPayload): Promise<AuthenticatedUser> {
    const user = await this.authService.validateJwtUser(payload);
    if (!user) {
      // The signature was valid but the account is gone or deactivated.
      throw new UnauthorizedException('Authentication required.');
    }
    return user;
  }
}
