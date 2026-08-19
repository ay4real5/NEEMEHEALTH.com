import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Transactional email via SendGrid.
 *
 * Same constraint as SMS: no clinical content in the body. The email tells the
 * recipient something needs attention and links them into the authenticated
 * app, where the PHI actually lives.
 */
@Injectable()
export class EmailChannel {
  private readonly logger = new Logger(EmailChannel.name);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private client: any;

  constructor(private readonly config: ConfigService) {
    const apiKey = this.config.get<string>('email.sendgridApiKey');
    if (apiKey) {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      this.client = require('@sendgrid/mail');
      this.client.setApiKey(apiKey);
    } else {
      this.logger.warn('SendGrid is not configured; email will be logged instead of sent.');
    }
  }

  async send(to: string, subject: string, body: string, actionUrl?: string | null): Promise<string> {
    const link = actionUrl ? `\n\nOpen: ${actionUrl}` : '';
    const text = `${body}${link}\n\nThis is an automated message from Alora Health. Do not reply.`;

    if (!this.client) {
      this.logger.log(`[Email stub] ${to} - ${subject}`);
      return `stub-${Date.now()}`;
    }

    const [response] = await this.client.send({
      to,
      from: {
        email: this.config.get<string>('email.from'),
        name: this.config.get<string>('email.fromName'),
      },
      subject,
      text,
    });
    return response.headers['x-message-id'] ?? `sg-${Date.now()}`;
  }
}
