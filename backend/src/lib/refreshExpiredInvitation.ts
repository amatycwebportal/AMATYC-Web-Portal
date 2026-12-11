import crypto from 'crypto';
import { Prisma } from '@lib/prisma';
import type { UserRole } from '@shared/types';
import { buildInvitationExpiresAt } from '@lib/invitationLifetime';

const INVITATION_TOKEN_BYTE_LENGTH = 32;

export function createInvitationToken(): string {
  return crypto.randomBytes(INVITATION_TOKEN_BYTE_LENGTH).toString('hex');
}

export type RefreshExpiredInvitationParams = {
  invitationId: string;
  institutionId: string;
  role: UserRole;
  invitedByUserId: string;
  shouldAssignAllRubricsOnAccept: boolean;
};

export function refreshExpiredInvitation(
  transaction: Prisma.TransactionClient,
  params: RefreshExpiredInvitationParams
) {
  return transaction.invitation.update({
    where: { id: params.invitationId },
    data: {
      institutionId: params.institutionId,
      role: params.role,
      assignAllRubricsOnAccept: params.shouldAssignAllRubricsOnAccept,
      acceptedAt: null,
      token: createInvitationToken(),
      expiresAt: buildInvitationExpiresAt(),
      invitedByUser: {
        connect: { id: params.invitedByUserId },
      },
    },
  });
}
