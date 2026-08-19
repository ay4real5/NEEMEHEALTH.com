import { Logger, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { PERMISSIONS, type UserRole } from '@alora/shared';

interface SocketPrincipal {
  userId: string;
  agencyId: string;
  role: UserRole;
  permissions: string[];
}

/**
 * Live visit feed for the supervisor dashboard.
 *
 * Rooms are per-agency, which is the tenant boundary: a socket joins exactly
 * one agency room and every emit is addressed to that room, so a broadcast
 * cannot cross agencies even if a handler forgets to filter.
 *
 * Payloads carry ids and status, never clinical detail. The dashboard fetches
 * what it needs over the authenticated REST API - a websocket frame is easy to
 * leak into a log or a proxy, and it should not be worth reading.
 */
@WebSocketGateway({
  namespace: '/live',
  cors: { origin: true, credentials: true },
})
export class LiveMonitorGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(LiveMonitorGateway.name);

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    try {
      const token = this.extractToken(client);
      if (!token) throw new Error('missing token');

      const payload = await this.jwt.verifyAsync<{
        sub: string;
        agencyId: string;
        role: UserRole;
        permissions: string[];
      }>(token, { secret: this.config.get<string>('jwt.accessSecret') });

      if (!payload.permissions?.includes(PERMISSIONS.LIVE_MONITOR_READ)) {
        throw new Error('missing live_monitor:read');
      }

      const principal: SocketPrincipal = {
        userId: payload.sub,
        agencyId: payload.agencyId,
        role: payload.role,
        permissions: payload.permissions,
      };
      client.data.principal = principal;

      await client.join(this.agencyRoom(payload.agencyId));
      this.logger.log(`Live monitor connected: agency ${payload.agencyId}`);
    } catch (error) {
      // Never explain why - an unauthenticated socket learns nothing.
      this.logger.warn(`Rejected live monitor socket: ${(error as Error).message}`);
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket): void {
    const principal = client.data.principal as SocketPrincipal | undefined;
    if (principal) {
      this.logger.log(`Live monitor disconnected: agency ${principal.agencyId}`);
    }
  }

  /** Supervisors can narrow the feed to one caregiver without a reconnect. */
  @SubscribeMessage('watch:staff')
  watchStaff(@ConnectedSocket() client: Socket, @MessageBody() body: { staffId: string }) {
    const principal = client.data.principal as SocketPrincipal | undefined;
    if (!principal) return { ok: false };
    void client.join(`agency:${principal.agencyId}:staff:${body.staffId}`);
    return { ok: true };
  }

  // ---- emitters used by EvvService and the scheduler ---------------------

  visitStarted(agencyId: string, payload: { visitId: string; staffId: string; withinGeofence: boolean | null }) {
    this.server.to(this.agencyRoom(agencyId)).emit('visit:started', payload);
  }

  visitCompleted(agencyId: string, payload: { visitId: string; staffId: string; totalMinutes: number }) {
    this.server.to(this.agencyRoom(agencyId)).emit('visit:completed', payload);
  }

  visitLate(agencyId: string, payload: { visitId: string; staffId: string | null; minutesLate: number }) {
    this.server.to(this.agencyRoom(agencyId)).emit('visit:late', payload);
  }

  visitNoShow(agencyId: string, payload: { visitId: string; staffId: string | null }) {
    this.server.to(this.agencyRoom(agencyId)).emit('visit:noshow', payload);
  }

  evvException(agencyId: string, payload: { evvRecordId: string; visitId: string; codes: string[] }) {
    this.server.to(this.agencyRoom(agencyId)).emit('evv:exception', payload);
  }

  shiftAssigned(agencyId: string, payload: { visitId: string; staffId: string }) {
    this.server.to(this.agencyRoom(agencyId)).emit('shift:assigned', payload);
  }

  openShiftBroadcast(agencyId: string, payload: { openShiftId: string; discipline: string }) {
    this.server.to(this.agencyRoom(agencyId)).emit('shift:open', payload);
  }

  private agencyRoom(agencyId: string): string {
    return `agency:${agencyId}`;
  }

  private extractToken(client: Socket): string | null {
    const auth = client.handshake.auth?.token as string | undefined;
    if (auth) return auth.replace(/^Bearer /i, '');
    const header = client.handshake.headers.authorization;
    if (typeof header === 'string') return header.replace(/^Bearer /i, '');
    return null;
  }
}
