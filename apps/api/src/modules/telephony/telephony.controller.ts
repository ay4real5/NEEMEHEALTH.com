import {
  Body,
  Controller,
  Header,
  Headers,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { IvrFlowService } from './ivr-flow.service';

/**
 * Twilio webhooks for telephony EVV.
 *
 * These are @Public because Twilio cannot present a JWT - but "public" here
 * means "authenticated differently", not "unauthenticated". Every request is
 * verified against Twilio's HMAC signature, so an attacker cannot forge a
 * clock-in by POSTing to this URL.
 */
@ApiExcludeController()
@Controller('telephony')
export class TelephonyController {
  constructor(
    private readonly ivr: IvrFlowService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Post('ivr')
  @Header('Content-Type', 'text/xml')
  async incoming(
    @Body() body: Record<string, string>,
    @Headers('x-twilio-signature') signature: string,
    @Req() req: Request,
  ): Promise<string> {
    this.verifySignature(signature, req, body);
    return this.ivr.handleIncoming({
      from: body.From,
      digits: body.Digits,
      callSid: body.CallSid,
    });
  }

  @Public()
  @Post('ivr/confirm')
  @Header('Content-Type', 'text/xml')
  async confirm(
    @Query('visitId') visitId: string,
    @Body() body: Record<string, string>,
    @Headers('x-twilio-signature') signature: string,
    @Req() req: Request,
  ): Promise<string> {
    this.verifySignature(signature, req, body);
    return this.ivr.handleConfirm(visitId, {
      from: body.From,
      digits: body.Digits,
      callSid: body.CallSid,
    });
  }

  /**
   * Twilio signs each webhook with the full URL and sorted POST parameters,
   * keyed by the account auth token. Without this check, anyone who learns the
   * URL can clock a caregiver in from anywhere.
   */
  private verifySignature(
    signature: string | undefined,
    req: Request,
    body: Record<string, string>,
  ): void {
    const authToken = this.config.get<string>('twilio.authToken');
    if (!authToken) {
      // No token configured means we cannot verify. In development that is
      // acceptable; in production it is a refusal, not a pass-through.
      if (this.config.get<string>('env') === 'production') {
        throw new UnauthorizedException('Webhook verification is not configured.');
      }
      return;
    }

    if (!signature) throw new UnauthorizedException('Missing webhook signature.');

    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const twilio = require('twilio');
    const url = `${this.config.get<string>('twilio.ivrWebhookUrl') ?? ''}${req.originalUrl.replace(/^.*\/telephony/, '')}`;

    if (!twilio.validateRequest(authToken, signature, url, body)) {
      throw new UnauthorizedException('Invalid webhook signature.');
    }
  }
}
