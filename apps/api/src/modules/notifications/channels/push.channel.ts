import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Push to the caregiver app via FCM.
 *
 * Push notifications land on a device that is already enrolled and PIN-locked,
 * so a short clinical hint is defensible - but the payload here still stays
 * generic, because a notification renders on a lock screen anyone can see.
 */
@Injectable()
export class PushChannel {
  private readonly logger = new Logger(PushChannel.name);
  private readonly serverKey?: string;

  constructor(private readonly config: ConfigService) {
    this.serverKey = this.config.get<string>('push.fcmServerKey');
    if (!this.serverKey) {
      this.logger.warn('FCM is not configured; push will be logged instead of sent.');
    }
  }

  async send(token: string, title: string, body: string, actionUrl?: string | null): Promise<string> {
    if (!this.serverKey) {
      this.logger.log(`[Push stub] ${token.slice(0, 12)}... - ${title}`);
      return `stub-${Date.now()}`;
    }

    const response = await fetch('https://fcm.googleapis.com/fcm/send', {
      method: 'POST',
      headers: {
        Authorization: `key=${this.serverKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        to: token,
        notification: { title, body },
        data: actionUrl ? { actionUrl } : {},
      }),
    });

    if (!response.ok) {
      throw new Error(`FCM responded ${response.status}`);
    }
    const result = (await response.json()) as { multicast_id?: number };
    return String(result.multicast_id ?? Date.now());
  }
}
