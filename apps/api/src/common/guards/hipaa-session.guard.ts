import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthenticatedUser } from '@alora/shared';
import { RedisService } from '../services/redis.service';

/**
 * Idle-session timeout.
 *
 * HIPAA 164.312(a)(2)(iii) requires an automatic logoff after a period of
 * inactivity. The 15-minute access token gives an upper bound, but a user who
 * keeps refreshing stays signed in forever - so idle time is tracked
 * separately, per session, in Redis.
 *
 * The key is the session id from the token, not the user id: signing out an
 * idle desktop must not kill the same nurse's active phone session.
 */
@Injectable()
export class HipaaSessionGuard implements CanActivate {
  private readonly idleTimeoutSeconds: number;

  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService,
  ) {
    this.idleTimeoutSeconds =
      this.config.get<number>('SESSION_IDLE_TIMEOUT_MINUTES', 15) * 60;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const user = request.user as AuthenticatedUser | undefined;

    // Unauthenticated routes have no session to age out.
    if (!user?.sessionId) return true;

    const key = `session:activity:${user.sessionId}`;
    const lastSeen = await this.redis.get(key);

    if (lastSeen === null) {
      // Either the session has never been touched (first request after login)
      // or the key has already expired. Distinguish the two with a marker set
      // at login, so an expired session cannot silently resurrect itself.
      const established = await this.redis.exists(`session:established:${user.sessionId}`);
      if (established) {
        throw new UnauthorizedException('Session timed out due to inactivity.');
      }
    }

    // Sliding window: each authenticated request re-arms the timeout.
    await this.redis.set(key, String(Date.now()), this.idleTimeoutSeconds);
    return true;
  }
}
