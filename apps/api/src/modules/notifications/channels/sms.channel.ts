import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { normalizePhone } from '@alora/shared';

/**
 * SMS via Twilio.
 *
 * Twilio will sign a BAA, but SMS still traverses carrier infrastructure that
 * is not covered - so the message body never carries clinical detail. It is a
 * nudge to open the app, nothing more.
 */
@Injectable()
export class SmsChannel {
  private readonly logger = new Logger(SmsChannel.name);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private client: any;

  constructor(private readonly config: ConfigService) {
    const sid = this.config.get<string>('twilio.accountSid');
    const token = this.config.get<string>('twilio.authToken');
    if (sid && token) {
      // Required lazily so a missing Twilio config does not break boot in dev.
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      this.client = require('twilio')(sid, token);
    } else {
      this.logger.warn('Twilio is not configured; SMS will be logged instead of sent.');
    }
  }

  async send(to: string, title: string, body: string): Promise<string> {
    const normalized = normalizePhone(to);
    if (!normalized) throw new Error(`Not a valid phone number: ${to}`);

    const text = `${title}: ${body}`.slice(0, 320);

    if (!this.client) {
      this.logger.log(`[SMS stub] ${normalized}: ${text}`);
      return `stub-${Date.now()}`;
    }

    const message = await this.client.messages.create({
      to: normalized,
      from: this.config.get<string>('twilio.phoneNumber'),
      body: text,
    });
    return message.sid;
  }
}
