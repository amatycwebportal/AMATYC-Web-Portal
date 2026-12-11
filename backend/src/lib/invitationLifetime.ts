const MILLISECONDS_PER_DAY = 86_400_000;

export const INVITATION_LIFETIME_DAYS = 7;

export const INVITATION_LIFETIME_MS = INVITATION_LIFETIME_DAYS * MILLISECONDS_PER_DAY;

type InvitationTiming = {
  acceptedAt: Date | null;
  expiresAt: Date;
};

export function buildInvitationExpiresAt(from: Date = new Date()): Date {
  return new Date(from.getTime() + INVITATION_LIFETIME_MS);
}

export function isInvitationExpired(expiresAt: Date, now: Date = new Date()): boolean {
  return expiresAt.getTime() < now.getTime();
}

export function isExpiredUnacceptedInvitation(
  invitation: InvitationTiming,
  now: Date = new Date()
): boolean {
  return invitation.acceptedAt === null && isInvitationExpired(invitation.expiresAt, now);
}
