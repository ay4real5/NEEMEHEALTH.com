import { Injectable, Logger } from '@nestjs/common';
import { normalizePhone } from '@alora/shared';
import { PrismaService } from '../../common/services/prisma.service';
import { EvvService } from '../evv/evv.service';

export interface IvrContext {
  /** Caller ID from Twilio. For telephony EVV this stands in for location. */
  from: string;
  /** DTMF the caller entered, if any. */
  digits?: string;
  callSid: string;
}

/**
 * Telephony EVV.
 *
 * Exists because a real fraction of home-care aides do not carry a smartphone,
 * or work in homes with no usable signal. The patient's landline becomes the
 * location proof: the call must originate from the number on file, which is
 * why caller ID is verified rather than trusted.
 *
 * The flow is deliberately short - identify the caller, confirm the visit,
 * clock in or out. Every extra prompt is a failure mode on a call that may be
 * happening on a doorstep.
 */
@Injectable()
export class IvrFlowService {
  private readonly logger = new Logger(IvrFlowService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly evv: EvvService,
  ) {}

  /** Entry point. Identifies the patient by caller ID and finds today's visit. */
  async handleIncoming(context: IvrContext): Promise<string> {
    const from = normalizePhone(context.from);
    if (!from) return this.say('We could not read your caller ID. Please try again.', true);

    const patient = await this.findPatientByPhone(from);
    if (!patient) {
      // Do not name the number back: an unrecognised caller learns nothing
      // about which numbers belong to patients.
      return this.say(
        'This number is not registered. Please call your agency office.',
        true,
      );
    }

    const visit = await this.findTodayVisit(patient.id);
    if (!visit) {
      return this.say('No visit is scheduled at this number today. Goodbye.', true);
    }

    const alreadyClockedIn = Boolean(visit.evvRecord?.clockInTime);
    const action = alreadyClockedIn ? 'clock out' : 'clock in';

    return this.gather(
      `Press 1 to ${action}. Press 9 to hear this again.`,
      `/telephony/ivr/confirm?visitId=${visit.id}`,
    );
  }

  /** Second leg: the caller pressed a key. */
  async handleConfirm(visitId: string, context: IvrContext): Promise<string> {
    if (context.digits === '9') {
      return this.gather(
        'Press 1 to continue. Press 9 to hear this again.',
        `/telephony/ivr/confirm?visitId=${visitId}`,
      );
    }
    if (context.digits !== '1') {
      return this.say('No action was taken. Goodbye.', true);
    }

    const from = normalizePhone(context.from);
    const visit = await this.prisma.visit.findUnique({
      where: { id: visitId },
      include: { evvRecord: true, staff: { select: { userId: true } } },
    });

    if (!visit?.staffId || !visit.staff) {
      return this.say('This visit has no assigned caregiver. Please call the office.', true);
    }

    const actor = {
      userId: visit.staff.userId,
      agencyId: visit.agencyId,
      staffProfileId: visit.staffId,
    };

    try {
      if (visit.evvRecord?.clockInTime) {
        await this.evv.clockOut(
          {
            visitId,
            method: 'telephony',
            phoneNumber: from ?? undefined,
            // The call SID makes a redialled call idempotent.
            idempotencyKey: `ivr-out-${context.callSid}`,
          },
          actor,
        );
        return this.say('You are clocked out. Thank you. Goodbye.', true);
      }

      await this.evv.clockIn(
        {
          visitId,
          method: 'telephony',
          phoneNumber: from ?? undefined,
          idempotencyKey: `ivr-in-${context.callSid}`,
        },
        actor,
      );
      return this.say('You are clocked in. Thank you. Goodbye.', true);
    } catch (error) {
      this.logger.error(`IVR clock event failed for visit ${visitId}: ${(error as Error).message}`);
      // Never read an internal error to a caller; the office can see it.
      return this.say(
        'We could not record that. Your agency has been notified. Goodbye.',
        true,
      );
    }
  }

  private async findPatientByPhone(e164: string) {
    // Match on the last ten digits: numbers are stored in whatever format the
    // office typed them.
    const lastTen = e164.slice(-10);
    const candidates = await this.prisma.patient.findMany({
      where: { status: 'active', OR: [{ phoneHome: { not: null } }, { phoneCell: { not: null } }] },
      select: { id: true, phoneHome: true, phoneCell: true },
      take: 500,
    });

    return (
      candidates.find((p) => {
        const home = p.phoneHome?.replace(/\D/g, '').slice(-10);
        const cell = p.phoneCell?.replace(/\D/g, '').slice(-10);
        return home === lastTen || cell === lastTen;
      }) ?? null
    );
  }

  private async findTodayVisit(patientId: string) {
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);

    return this.prisma.visit.findFirst({
      where: {
        patientId,
        scheduledDate: today,
        status: { in: ['scheduled', 'in_progress'] },
      },
      include: { evvRecord: { select: { clockInTime: true } } },
      orderBy: { scheduledStart: 'asc' },
    });
  }

  private say(message: string, hangup: boolean): string {
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<Response>',
      `<Say voice="alice">${this.escape(message)}</Say>`,
      hangup ? '<Hangup/>' : '',
      '</Response>',
    ].join('');
  }

  private gather(message: string, action: string): string {
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<Response>',
      `<Gather numDigits="1" action="${this.escape(action)}" method="POST" timeout="10">`,
      `<Say voice="alice">${this.escape(message)}</Say>`,
      '</Gather>',
      '<Say voice="alice">We did not receive a response. Goodbye.</Say>',
      '<Hangup/>',
      '</Response>',
    ].join('');
  }

  private escape(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}
