import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AUDIT_ACTIONS, type AuthenticatedUser } from '@alora/shared';
import { AuditService } from '../../common/services/audit.service';
import { PrismaService } from '../../common/services/prisma.service';

/**
 * Secure internal messaging.
 *
 * The reason this exists rather than "just use SMS": care coordination talk is
 * clinical. A nurse asking a supervisor about a patient's wound is PHI, and
 * routing that through a consumer messaging channel is a disclosure the agency
 * cannot account for. Here it stays inside the authenticated app, and a thread
 * tagged with a patient is audited as chart access.
 */
@Injectable()
export class MessagingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listThreads(user: AuthenticatedUser) {
    return this.prisma.messageThread.findMany({
      where: {
        agencyId: user.agencyId,
        isArchived: false,
        participants: { some: { userId: user.id } },
      },
      include: {
        participants: {
          include: { user: { select: { id: true, firstName: true, lastName: true, role: true } } },
        },
        patient: { select: { id: true, firstName: true, lastName: true } },
        messages: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
      orderBy: { lastMessageAt: 'desc' },
      take: 100,
    });
  }

  async createThread(
    user: AuthenticatedUser,
    input: { subject?: string; participantIds: string[]; patientId?: string },
  ) {
    // Everyone on a thread must belong to the same agency; a thread is the
    // easiest accidental route for PHI to cross a tenant boundary.
    const participants = await this.prisma.user.findMany({
      where: { id: { in: input.participantIds }, agencyId: user.agencyId, isActive: true },
      select: { id: true },
    });

    if (participants.length !== input.participantIds.length) {
      throw new ForbiddenException('One or more participants are not valid for this agency.');
    }

    const ids = [...new Set([user.id, ...participants.map((p) => p.id)])];

    return this.prisma.messageThread.create({
      data: {
        agencyId: user.agencyId,
        subject: input.subject,
        patientId: input.patientId,
        lastMessageAt: new Date(),
        participants: { create: ids.map((userId) => ({ userId })) },
      },
      include: { participants: true },
    });
  }

  async listMessages(user: AuthenticatedUser, threadId: string) {
    const thread = await this.assertParticipant(user, threadId);

    const messages = await this.prisma.secureMessage.findMany({
      where: { threadId },
      include: { sender: { select: { id: true, firstName: true, lastName: true, role: true } } },
      orderBy: { createdAt: 'asc' },
      take: 500,
    });

    // Reading a patient-tagged thread is chart access and is logged as such.
    if (thread.patientId) {
      this.audit.recordAsync({
        agencyId: user.agencyId,
        userId: user.id,
        action: AUDIT_ACTIONS.VIEW_CLINICAL_RECORD,
        resourceType: 'message_threads',
        resourceId: threadId,
        details: { patientId: thread.patientId },
      });
    }

    await this.prisma.messageThreadParticipant.update({
      where: { threadId_userId: { threadId, userId: user.id } },
      data: { lastReadAt: new Date() },
    });

    return messages;
  }

  async sendMessage(
    user: AuthenticatedUser,
    threadId: string,
    body: string,
    attachmentIds: string[] = [],
  ) {
    await this.assertParticipant(user, threadId);

    const [message] = await this.prisma.$transaction([
      this.prisma.secureMessage.create({
        data: { threadId, senderId: user.id, body, attachmentIds },
        include: { sender: { select: { firstName: true, lastName: true } } },
      }),
      this.prisma.messageThread.update({
        where: { id: threadId },
        data: { lastMessageAt: new Date() },
      }),
    ]);

    return message;
  }

  private async assertParticipant(user: AuthenticatedUser, threadId: string) {
    const thread = await this.prisma.messageThread.findFirst({
      where: {
        id: threadId,
        agencyId: user.agencyId,
        participants: { some: { userId: user.id } },
      },
    });

    // Same response for "not a participant" and "does not exist", so thread
    // ids cannot be probed.
    if (!thread) throw new NotFoundException('Conversation not found.');
    return thread;
  }
}
