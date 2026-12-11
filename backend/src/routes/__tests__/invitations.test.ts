import { randomBytes, randomUUID } from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { afterAll, assert, beforeAll, describe, expect, test, vi } from 'vitest';

import { sendInviteEmail } from '@lib/mailer';
import { INVITATION_LIFETIME_MS } from '@lib/invitationLifetime';
import { prisma } from '@lib/prisma';
import { GENERAL_PATHWAY_ID } from '@shared/pathways';
import { CURRENT_PRIVACY_POLICY_VERSION } from '@shared/privacyPolicy';
import invitationsRouter from '../invitations';

vi.mock('@lib/mailer', () => ({
  sendInviteEmail: vi.fn().mockResolvedValue(undefined),
}));

const MILLISECONDS_PER_DAY = 86_400_000;
const EXPIRY_ASSERTION_TOLERANCE_MS = 1_000;

function expectInvitationLifetime(
  expiresAt: Date,
  startedAtMs: number,
  finishedAtMs: number
): void {
  expect(expiresAt.getTime()).toBeGreaterThanOrEqual(
    startedAtMs + INVITATION_LIFETIME_MS - EXPIRY_ASSERTION_TOLERANCE_MS
  );
  expect(expiresAt.getTime()).toBeLessThanOrEqual(
    finishedAtMs + INVITATION_LIFETIME_MS + EXPIRY_ASSERTION_TOLERANCE_MS
  );
}

type TestSessionUser = {
  id: string;
  role: 'PROJECT_LEAD' | 'LOCAL_LEADER' | 'USER';
  institutionId?: string | null;
};

function attachUserMiddleware(user: TestSessionUser | undefined) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (user) {
      (req as Request & { user: TestSessionUser }).user = user;
    }
    next();
  };
}

function buildInvitationsTestApp(user: TestSessionUser | undefined) {
  const sessionUser = user
    ? {
        privacyConsentAcceptedAt: new Date(),
        privacyPolicyVersion: CURRENT_PRIVACY_POLICY_VERSION,
        ...user,
      }
    : undefined;
  const testApp = express();
  testApp.use(express.json());
  testApp.use(attachUserMiddleware(sessionUser));
  testApp.use('/api/invitations', invitationsRouter);
  return testApp;
}

describe('invitations routes', () => {
  let institutionId: string;
  let institutionName: string;
  let academicSchoolYear: string;
  let secondInstitutionId: string;
  let inviteeUserId: string;
  let inviterUserId: string;
  let projectLeadUserId: string;
  let facultyUserId: string;
  const invitationIdsToDelete: string[] = [];

  beforeAll(async () => {
    const institution = await prisma.institution.create({
      data: { name: `invitations-test-${randomUUID()}`, academicSchoolYear: '25/26' },
    });
    institutionId = institution.id;
    institutionName = institution.name;
    academicSchoolYear = institution.academicSchoolYear;

    const invitee = await prisma.user.create({
      data: {
        googleId: `invitations-invitee-${randomUUID()}`,
        name: 'Invitee User',
        email: `invitations-invitee-${randomUUID()}@example.com`,
        role: 'USER',
      },
    });
    inviteeUserId = invitee.id;

    const inviter = await prisma.user.create({
      data: {
        googleId: `invitations-inviter-${randomUUID()}`,
        name: 'Inviter User',
        email: `invitations-inviter-${randomUUID()}@example.com`,
        role: 'LOCAL_LEADER',
        institutionId,
      },
    });
    inviterUserId = inviter.id;

    const projectLead = await prisma.user.create({
      data: {
        googleId: `invitations-project-lead-${randomUUID()}`,
        name: 'Project Lead',
        email: `invitations-project-lead-${randomUUID()}@example.com`,
        role: 'PROJECT_LEAD',
      },
    });
    projectLeadUserId = projectLead.id;

    const faculty = await prisma.user.create({
      data: {
        googleId: `invitations-faculty-${randomUUID()}`,
        name: 'Institution User',
        email: `invitations-user-${randomUUID()}@example.com`,
        role: 'USER',
        institutionId,
      },
    });
    facultyUserId = faculty.id;

    const secondInstitution = await prisma.institution.create({
      data: { name: `invitations-test-${randomUUID()}`, academicSchoolYear: '25/26' },
    });
    secondInstitutionId = secondInstitution.id;
  });

  afterAll(async () => {
    if (invitationIdsToDelete.length > 0) {
      await prisma.invitation.deleteMany({
        where: { id: { in: invitationIdsToDelete } },
      });
    }
    await prisma.userRubricAssignment.deleteMany({
      where: { userId: inviteeUserId },
    });
    await prisma.user.deleteMany({
      where: { id: { in: [inviteeUserId, inviterUserId, projectLeadUserId, facultyUserId] } },
    });
    await prisma.institution.delete({
      where: { id: institutionId },
    });
    await prisma.institution.delete({
      where: { id: secondInstitutionId },
    });
  });

  test('GET /invitations returns ok', async () => {
    const testApp = buildInvitationsTestApp(undefined);
    const response = await request(testApp).get('/api/invitations');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });

  test('GET /invitations/token-status reports an expired token', async () => {
    const token = randomBytes(32).toString('hex');
    const email = `status-expired-${randomUUID()}@example.com`;
    const invitation = await prisma.invitation.create({
      data: {
        email,
        institutionId,
        role: 'USER',
        token,
        expiresAt: new Date(Date.now() - MILLISECONDS_PER_DAY),
      },
    });
    invitationIdsToDelete.push(invitation.id);

    const testApp = buildInvitationsTestApp(undefined);
    const response = await request(testApp).get('/api/invitations/token-status').query({ token });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'expired' });
    const createdUser = await prisma.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
    });
    expect(createdUser).toBeNull();
  });

  test('GET /invitations/token-status reports an active token', async () => {
    const token = randomBytes(32).toString('hex');
    const invitation = await prisma.invitation.create({
      data: {
        email: `status-active-${randomUUID()}@example.com`,
        institutionId,
        role: 'USER',
        token,
        expiresAt: new Date(Date.now() + MILLISECONDS_PER_DAY),
      },
    });
    invitationIdsToDelete.push(invitation.id);

    const testApp = buildInvitationsTestApp(undefined);
    const response = await request(testApp).get('/api/invitations/token-status').query({ token });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'active' });
  });

  test('POST /invitations/accept returns 401 when not authenticated', async () => {
    const testApp = buildInvitationsTestApp(undefined);
    const response = await request(testApp).post('/api/invitations/accept').send({ token: 'any' });

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: 'Not authenticated' });
  });

  test('POST /invitations/accept returns 400 when token is missing', async () => {
    const testApp = buildInvitationsTestApp({ id: inviteeUserId, role: 'USER' });
    const response = await request(testApp).post('/api/invitations/accept').send({});

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Token is required' });
  });

  test('POST /invitations/accept returns 400 when token is not a string', async () => {
    const testApp = buildInvitationsTestApp({ id: inviteeUserId, role: 'USER' });
    const response = await request(testApp).post('/api/invitations/accept').send({ token: 12345 });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Token is required' });
  });

  test('POST /invitations/accept returns 404 when invitation does not exist', async () => {
    const testApp = buildInvitationsTestApp({ id: inviteeUserId, role: 'USER' });
    const response = await request(testApp)
      .post('/api/invitations/accept')
      .send({ token: randomBytes(32).toString('hex') });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: 'Invitation not found' });
  });

  test('POST /invitations/accept returns 409 when invitation was already accepted', async () => {
    const token = randomBytes(32).toString('hex');
    const invitation = await prisma.invitation.create({
      data: {
        email: `accepted-${randomUUID()}@example.com`,
        institutionId,
        role: 'LOCAL_LEADER',
        token,
        acceptedAt: new Date(),
        expiresAt: new Date(Date.now() + MILLISECONDS_PER_DAY),
      },
    });
    invitationIdsToDelete.push(invitation.id);

    const testApp = buildInvitationsTestApp({ id: inviteeUserId, role: 'USER' });
    const response = await request(testApp).post('/api/invitations/accept').send({ token });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: 'Invitation already accepted' });
  });

  test('POST /invitations/accept returns 400 when invitation is expired', async () => {
    const token = randomBytes(32).toString('hex');
    const invitation = await prisma.invitation.create({
      data: {
        email: `expired-${randomUUID()}@example.com`,
        institutionId,
        role: 'LOCAL_LEADER',
        token,
        expiresAt: new Date(Date.now() - MILLISECONDS_PER_DAY),
      },
    });
    invitationIdsToDelete.push(invitation.id);

    const testApp = buildInvitationsTestApp({ id: inviteeUserId, role: 'USER' });
    const response = await request(testApp).post('/api/invitations/accept').send({ token });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Invitation expired' });
  });

  test('POST /invitations/accept links user to institution and marks invitation accepted', async () => {
    const token = randomBytes(32).toString('hex');
    const invitation = await prisma.invitation.create({
      data: {
        email: `fresh-${randomUUID()}@example.com`,
        institutionId,
        role: 'LOCAL_LEADER',
        token,
        expiresAt: new Date(Date.now() + MILLISECONDS_PER_DAY),
      },
    });
    invitationIdsToDelete.push(invitation.id);

    const testApp = buildInvitationsTestApp({ id: inviteeUserId, role: 'USER' });
    const response = await request(testApp).post('/api/invitations/accept').send({ token });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });

    const updatedUser = await prisma.user.findUniqueOrThrow({
      where: { id: inviteeUserId },
    });
    expect(updatedUser.institutionId).toBe(institutionId);
    expect(updatedUser.role).toBe('LOCAL_LEADER');

    const updatedInvitation = await prisma.invitation.findUniqueOrThrow({
      where: { token },
    });
    assert(updatedInvitation.acceptedAt, 'acceptedAt should be set');
    expect(updatedInvitation.acceptedAt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  test('POST /invitations/accept assigns all rubrics when invitation flag is set', async () => {
    const rubric = await prisma.rubric.create({
      data: {
        title: `invite-all-rubrics-${randomUUID()}`,
        description: 'invitation test rubric',
        active: true,
      },
    });
    const token = randomBytes(32).toString('hex');
    const invitation = await prisma.invitation.create({
      data: {
        email: `all-rubrics-${randomUUID()}@example.com`,
        institutionId,
        role: 'USER',
        token,
        assignAllRubricsOnAccept: true,
        expiresAt: new Date(Date.now() + MILLISECONDS_PER_DAY),
      },
    });
    invitationIdsToDelete.push(invitation.id);

    const testApp = buildInvitationsTestApp({ id: inviteeUserId, role: 'USER' });
    const response = await request(testApp).post('/api/invitations/accept').send({ token });

    expect(response.status).toBe(200);

    const latestVersion = await prisma.rubricVersion.findFirst({
      where: { rubricId: rubric.id },
      orderBy: { versionNum: 'desc' },
    });
    assert(latestVersion);
    const assignment = await prisma.userRubricAssignment.findFirst({
      where: {
        userId: inviteeUserId,
        rubricVersionId: latestVersion.id,
      },
    });
    expect(assignment).not.toBeNull();

    await prisma.userRubricAssignment.deleteMany({ where: { userId: inviteeUserId } });
    await prisma.rubricVersion.deleteMany({ where: { rubricId: rubric.id } });
    await prisma.rubric.delete({ where: { id: rubric.id } });
  });

  test('POST /invitations/accept creates one general pathway assignment per rubric and rejects a second accept', async () => {
    const rubric = await prisma.rubric.create({
      data: {
        title: `invite-dup-check-${randomUUID()}`,
        description: 'duplicate prevention',
        active: true,
      },
    });
    const token = randomBytes(32).toString('hex');
    const invitation = await prisma.invitation.create({
      data: {
        email: `dup-check-${randomUUID()}@example.com`,
        institutionId,
        role: 'USER',
        token,
        assignAllRubricsOnAccept: true,
        expiresAt: new Date(Date.now() + MILLISECONDS_PER_DAY),
      },
    });
    invitationIdsToDelete.push(invitation.id);

    const testApp = buildInvitationsTestApp({ id: inviteeUserId, role: 'USER' });
    const firstResponse = await request(testApp).post('/api/invitations/accept').send({ token });
    expect(firstResponse.status).toBe(200);

    const secondResponse = await request(testApp).post('/api/invitations/accept').send({ token });
    expect(secondResponse.status).toBe(409);

    const latestVersion = await prisma.rubricVersion.findFirst({
      where: { rubricId: rubric.id },
      orderBy: { versionNum: 'desc' },
    });
    assert(latestVersion);

    const generalAssignmentCount = await prisma.userRubricAssignment.count({
      where: {
        userId: inviteeUserId,
        rubricVersionId: latestVersion.id,
        pathwayId: GENERAL_PATHWAY_ID,
      },
    });
    expect(generalAssignmentCount).toBe(1);

    await prisma.userRubricAssignment.deleteMany({ where: { userId: inviteeUserId } });
    await prisma.rubricVersion.deleteMany({ where: { rubricId: rubric.id } });
    await prisma.rubric.delete({ where: { id: rubric.id } });
  });

  test('POST /invitations/invite returns 400 when email is missing', async () => {
    const testApp = buildInvitationsTestApp({
      id: inviterUserId,
      role: 'LOCAL_LEADER',
      institutionId,
    });
    const response = await request(testApp).post('/api/invitations/invite').send({
      role: 'LOCAL_LEADER',
      institutionId,
    });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Email is required' });
    expect(sendInviteEmail).not.toHaveBeenCalled();
  });

  test('POST /invitations/invite returns 401 when not authenticated', async () => {
    const testApp = buildInvitationsTestApp(undefined);
    const response = await request(testApp)
      .post('/api/invitations/invite')
      .send({
        email: `role-missing-${randomUUID()}@example.com`,
        role: 'USER',
        institutionId,
      });

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: 'Not authenticated' });
    expect(sendInviteEmail).not.toHaveBeenCalled();
  });

  test('POST /invitations/invite returns 403 for non-admin user', async () => {
    const testApp = buildInvitationsTestApp({
      id: facultyUserId,
      role: 'USER',
      institutionId,
    });
    const response = await request(testApp)
      .post('/api/invitations/invite')
      .send({
        email: `forbidden-${randomUUID()}@example.com`,
        role: 'USER',
        institutionId,
      });

    expect(response.status).toBe(403);
    expect(response.body).toEqual({ error: 'Forbidden' });
    expect(sendInviteEmail).not.toHaveBeenCalled();
  });

  test('POST /invitations/invite returns 409 when a pending invitation already exists', async () => {
    vi.mocked(sendInviteEmail).mockClear();

    const email = `pending-dup-${randomUUID()}@example.com`;
    const testApp = buildInvitationsTestApp({
      id: projectLeadUserId,
      role: 'PROJECT_LEAD',
    });
    const firstResponse = await request(testApp).post('/api/invitations/invite').send({
      email,
      role: 'USER',
      institutionId,
    });
    expect(firstResponse.status).toBe(200);

    const created = await prisma.invitation.findUniqueOrThrow({ where: { email } });
    invitationIdsToDelete.push(created.id);

    const secondResponse = await request(testApp).post('/api/invitations/invite').send({
      email,
      role: 'USER',
      institutionId,
    });
    expect(secondResponse.status).toBe(409);
    expect(secondResponse.body).toEqual({
      error: 'A pending invitation already exists for this email.',
    });
    expect(sendInviteEmail).toHaveBeenCalledTimes(1);
  });

  test('POST /invitations/invite replaces an expired invitation and the new token can be accepted', async () => {
    vi.mocked(sendInviteEmail).mockClear();

    const email = `expired-reinvite-${randomUUID()}@example.com`;
    const previousToken = randomBytes(32).toString('hex');
    const expiredInvitation = await prisma.invitation.create({
      data: {
        email,
        institutionId,
        role: 'USER',
        token: previousToken,
        expiresAt: new Date(Date.now() - MILLISECONDS_PER_DAY),
        assignAllRubricsOnAccept: false,
        invitedByUser: { connect: { id: inviterUserId } },
      },
    });
    invitationIdsToDelete.push(expiredInvitation.id);

    const acceptingUser = await prisma.user.create({
      data: {
        googleId: `expired-reinvite-user-${randomUUID()}`,
        name: 'Expired Reinvite User',
        email: `expired-reinvite-user-${randomUUID()}@example.com`,
        role: 'USER',
      },
    });

    try {
      const targetInstitution = await prisma.institution.findUniqueOrThrow({
        where: { id: secondInstitutionId },
      });
      const testApp = buildInvitationsTestApp({
        id: projectLeadUserId,
        role: 'PROJECT_LEAD',
      });
      const refreshStartedAt = Date.now();
      const response = await request(testApp).post('/api/invitations/invite').send({
        email,
        role: 'LOCAL_LEADER',
        institutionId: secondInstitutionId,
        assignAllRubricsOnAccept: true,
      });
      const refreshFinishedAt = Date.now();

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ status: 'ok', assigned: false });

      const refreshed = await prisma.invitation.findUniqueOrThrow({
        where: { id: expiredInvitation.id },
      });
      expect(refreshed.institutionId).toBe(secondInstitutionId);
      expect(refreshed.role).toBe('LOCAL_LEADER');
      expect(refreshed.assignAllRubricsOnAccept).toBe(true);
      expect(refreshed.invitedById).toBe(projectLeadUserId);
      expect(refreshed.token).not.toBe(previousToken);
      expect(refreshed.acceptedAt).toBeNull();
      expectInvitationLifetime(refreshed.expiresAt, refreshStartedAt, refreshFinishedAt);
      expect(sendInviteEmail).toHaveBeenCalledTimes(1);
      expect(sendInviteEmail).toHaveBeenCalledWith({
        toEmail: email,
        token: refreshed.token,
        institutionName: targetInstitution.name,
        academicSchoolYear: targetInstitution.academicSchoolYear,
        role: 'LOCAL_LEADER',
        invitedByName: 'Project Lead',
        expiresAt: refreshed.expiresAt,
      });

      const acceptApp = buildInvitationsTestApp({ id: acceptingUser.id, role: 'USER' });
      const expiredLinkResponse = await request(acceptApp)
        .post('/api/invitations/accept')
        .send({ token: previousToken });
      expect(expiredLinkResponse.status).toBe(404);
      expect(expiredLinkResponse.body).toEqual({ error: 'Invitation not found' });

      const acceptResponse = await request(acceptApp)
        .post('/api/invitations/accept')
        .send({ token: refreshed.token });
      expect(acceptResponse.status).toBe(200);
      expect(acceptResponse.body).toEqual({ status: 'ok' });

      const acceptedInvitation = await prisma.invitation.findUniqueOrThrow({
        where: { id: expiredInvitation.id },
      });
      assert(acceptedInvitation.acceptedAt, 'acceptedAt should be set');
    } finally {
      await prisma.userRubricAssignment.deleteMany({ where: { userId: acceptingUser.id } });
      await prisma.user.delete({ where: { id: acceptingUser.id } });
      await prisma.invitation.deleteMany({ where: { id: expiredInvitation.id } });
    }
  });

  test('POST /invitations/invite assigns a user who signed up after their invitation expired', async () => {
    vi.mocked(sendInviteEmail).mockClear();

    const existingUser = await prisma.user.create({
      data: {
        googleId: `expired-existing-${randomUUID()}`,
        name: 'Expired Existing User',
        email: `expired-existing-${randomUUID()}@example.com`,
        role: 'USER',
      },
    });
    const previousToken = randomBytes(32).toString('hex');
    const expiredInvitation = await prisma.invitation.create({
      data: {
        email: existingUser.email,
        institutionId,
        role: 'USER',
        token: previousToken,
        expiresAt: new Date(Date.now() - MILLISECONDS_PER_DAY),
      },
    });
    invitationIdsToDelete.push(expiredInvitation.id);

    try {
      const testApp = buildInvitationsTestApp({
        id: inviterUserId,
        role: 'LOCAL_LEADER',
        institutionId,
      });
      const response = await request(testApp).post('/api/invitations/invite').send({
        email: existingUser.email,
        role: 'USER',
        institutionId,
      });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ status: 'ok', assigned: true });
      expect(sendInviteEmail).not.toHaveBeenCalled();

      const updatedUser = await prisma.user.findUniqueOrThrow({ where: { id: existingUser.id } });
      expect(updatedUser.institutionId).toBe(institutionId);

      const storedInvitation = await prisma.invitation.findUniqueOrThrow({
        where: { id: expiredInvitation.id },
      });
      expect(storedInvitation.token).toBe(previousToken);
      assert(storedInvitation.acceptedAt, 'expired invitation should be marked accepted');
    } finally {
      await prisma.userRubricAssignment.deleteMany({ where: { userId: existingUser.id } });
      await prisma.user.delete({ where: { id: existingUser.id } });
    }
  });

  test('POST /invitations/invite keeps an expired invitation when the user belongs to another institution', async () => {
    vi.mocked(sendInviteEmail).mockClear();

    const existingMember = await prisma.user.create({
      data: {
        googleId: `expired-other-inst-${randomUUID()}`,
        name: 'Expired Other Institution User',
        email: `expired-other-inst-${randomUUID()}@example.com`,
        role: 'USER',
        institutionId: secondInstitutionId,
      },
    });
    const previousToken = randomBytes(32).toString('hex');
    const previousExpiresAt = new Date(Date.now() - MILLISECONDS_PER_DAY);
    const expiredInvitation = await prisma.invitation.create({
      data: {
        email: existingMember.email,
        institutionId,
        role: 'USER',
        token: previousToken,
        expiresAt: previousExpiresAt,
      },
    });
    invitationIdsToDelete.push(expiredInvitation.id);
    const storedBefore = await prisma.invitation.findUniqueOrThrow({
      where: { id: expiredInvitation.id },
    });

    try {
      const testApp = buildInvitationsTestApp({
        id: inviterUserId,
        role: 'LOCAL_LEADER',
        institutionId,
      });
      const response = await request(testApp).post('/api/invitations/invite').send({
        email: existingMember.email,
        role: 'USER',
        institutionId,
      });

      expect(response.status).toBe(409);
      expect(response.body).toEqual({ error: 'User is already assigned to another institution' });
      expect(sendInviteEmail).not.toHaveBeenCalled();

      const storedInvitation = await prisma.invitation.findUniqueOrThrow({
        where: { id: expiredInvitation.id },
      });
      expect(storedInvitation.token).toBe(previousToken);
      expect(storedInvitation.expiresAt.getTime()).toBe(storedBefore.expiresAt.getTime());
    } finally {
      await prisma.user.delete({ where: { id: existingMember.id } });
    }
  });

  test('POST /invitations/invite assigns existing user without institution to local leader institution', async () => {
    vi.mocked(sendInviteEmail).mockClear();

    const existingUser = await prisma.user.create({
      data: {
        googleId: `invitations-existing-${randomUUID()}`,
        name: 'Existing User',
        email: `invitations-existing-${randomUUID()}@example.com`,
        role: 'USER',
      },
    });
    const rubric = await prisma.rubric.create({
      data: {
        title: `invite-existing-user-${randomUUID()}`,
        description: 'Existing user assignment',
        active: true,
      },
    });

    try {
      const testApp = buildInvitationsTestApp({
        id: inviterUserId,
        role: 'LOCAL_LEADER',
        institutionId,
      });
      const response = await request(testApp).post('/api/invitations/invite').send({
        email: existingUser.email,
        role: 'USER',
        institutionId,
        assignAllRubricsOnAccept: true,
      });

      expect(response.status, JSON.stringify(response.body)).toBe(200);
      expect(response.body).toEqual({ status: 'ok', assigned: true });
      expect(sendInviteEmail).not.toHaveBeenCalled();

      const updatedUser = await prisma.user.findUniqueOrThrow({
        where: { id: existingUser.id },
      });
      expect(updatedUser.institutionId).toBe(institutionId);
      expect(updatedUser.role).toBe('USER');

      const assignmentCount = await prisma.userRubricAssignment.count({
        where: {
          userId: existingUser.id,
          pathwayId: GENERAL_PATHWAY_ID,
          rubricVersion: { rubricId: rubric.id },
        },
      });
      expect(assignmentCount).toBe(1);
    } finally {
      await prisma.userRubricAssignment.deleteMany({ where: { userId: existingUser.id } });
      await prisma.scaleVersion.deleteMany({
        where: { rubricVersion: { rubricId: rubric.id } },
      });
      await prisma.rubricVersion.deleteMany({ where: { rubricId: rubric.id } });
      await prisma.rubric.delete({ where: { id: rubric.id } });
      await prisma.user.delete({ where: { id: existingUser.id } });
    }
  });

  test('POST /invitations/invite assigns existing user already at the same institution', async () => {
    vi.mocked(sendInviteEmail).mockClear();

    const existingMember = await prisma.user.create({
      data: {
        googleId: `invitations-same-inst-${randomUUID()}`,
        name: 'Same Institution User',
        email: `invitations-same-inst-${randomUUID()}@example.com`,
        role: 'USER',
        institutionId,
      },
    });

    try {
      const testApp = buildInvitationsTestApp({
        id: inviterUserId,
        role: 'LOCAL_LEADER',
        institutionId,
      });
      const response = await request(testApp).post('/api/invitations/invite').send({
        email: existingMember.email,
        role: 'USER',
        institutionId,
      });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ status: 'ok', assigned: true });
      expect(sendInviteEmail).not.toHaveBeenCalled();
    } finally {
      await prisma.user.delete({ where: { id: existingMember.id } });
    }
  });

  test('POST /invitations/invite returns 409 when existing user belongs to another institution', async () => {
    const existingMember = await prisma.user.create({
      data: {
        googleId: `invitations-other-inst-${randomUUID()}`,
        name: 'Other Institution User',
        email: `invitations-other-inst-${randomUUID()}@example.com`,
        role: 'USER',
        institutionId: secondInstitutionId,
      },
    });

    try {
      const testApp = buildInvitationsTestApp({
        id: inviterUserId,
        role: 'LOCAL_LEADER',
        institutionId,
      });
      const response = await request(testApp).post('/api/invitations/invite').send({
        email: existingMember.email,
        role: 'USER',
        institutionId,
      });

      expect(response.status).toBe(409);
      expect(response.body).toEqual({ error: 'User is already assigned to another institution' });
      expect(sendInviteEmail).not.toHaveBeenCalled();
    } finally {
      await prisma.user.delete({ where: { id: existingMember.id } });
    }
  });

  test('POST /invitations/invite returns 409 when existing user is a local leader at another institution', async () => {
    const otherLocalLeader = await prisma.user.create({
      data: {
        googleId: `invitations-other-leader-${randomUUID()}`,
        name: 'Other Local Leader',
        email: `invitations-other-leader-${randomUUID()}@example.com`,
        role: 'LOCAL_LEADER',
        institutionId: secondInstitutionId,
      },
    });

    try {
      const testApp = buildInvitationsTestApp({
        id: inviterUserId,
        role: 'LOCAL_LEADER',
        institutionId,
      });
      const response = await request(testApp).post('/api/invitations/invite').send({
        email: otherLocalLeader.email,
        role: 'USER',
        institutionId,
      });

      expect(response.status).toBe(409);
      expect(response.body).toEqual({ error: 'User is already assigned to another institution' });
    } finally {
      await prisma.user.delete({ where: { id: otherLocalLeader.id } });
    }
  });

  test('POST /invitations/invite returns 409 when existing user is a local leader at the same institution', async () => {
    const sameInstitutionLeader = await prisma.user.create({
      data: {
        googleId: `invitations-same-leader-${randomUUID()}`,
        name: 'Same Institution Leader',
        email: `invitations-same-leader-${randomUUID()}@example.com`,
        role: 'LOCAL_LEADER',
        institutionId,
      },
    });

    try {
      const testApp = buildInvitationsTestApp({
        id: inviterUserId,
        role: 'LOCAL_LEADER',
        institutionId,
      });
      const response = await request(testApp).post('/api/invitations/invite').send({
        email: sameInstitutionLeader.email,
        role: 'USER',
        institutionId,
      });

      expect(response.status).toBe(409);
      expect(response.body).toEqual({
        error: 'User is already a College lead at this institution',
      });
    } finally {
      await prisma.user.delete({ where: { id: sameInstitutionLeader.id } });
    }
  });

  test('POST /invitations/invite returns 409 when existing user is a project lead', async () => {
    const testApp = buildInvitationsTestApp({
      id: inviterUserId,
      role: 'LOCAL_LEADER',
      institutionId,
    });
    const projectLead = await prisma.user.findUniqueOrThrow({ where: { id: projectLeadUserId } });
    const response = await request(testApp).post('/api/invitations/invite').send({
      email: projectLead.email,
      role: 'USER',
      institutionId,
    });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: 'Cannot invite an existing Administrator' });
    expect(sendInviteEmail).not.toHaveBeenCalled();
  });

  test('POST /invitations/invite creates invitation with provided role for project lead', async () => {
    vi.mocked(sendInviteEmail).mockClear();

    const email = `new-invite-${randomUUID()}@example.com`;
    const testApp = buildInvitationsTestApp({
      id: projectLeadUserId,
      role: 'PROJECT_LEAD',
    });
    const response = await request(testApp).post('/api/invitations/invite').send({
      email,
      role: 'LOCAL_LEADER',
      institutionId,
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', assigned: false });

    const created = await prisma.invitation.findUniqueOrThrow({ where: { email } });
    invitationIdsToDelete.push(created.id);

    expect(created.institutionId).toBe(institutionId);
    expect(created.role).toBe('LOCAL_LEADER');
    expect(created.invitedById).toBe(projectLeadUserId);
    expect(created.token.length).toBeGreaterThan(0);
    expect(created.assignAllRubricsOnAccept).toBe(false);

    expect(sendInviteEmail).toHaveBeenCalledTimes(1);
    expect(sendInviteEmail).toHaveBeenCalledWith({
      toEmail: email,
      token: created.token,
      institutionName,
      academicSchoolYear,
      role: 'LOCAL_LEADER',
      invitedByName: 'Project Lead',
      expiresAt: created.expiresAt,
    });
  });

  test('POST /invitations/invite stores assignAllRubricsOnAccept when true', async () => {
    vi.mocked(sendInviteEmail).mockClear();

    const email = `all-rubrics-flag-${randomUUID()}@example.com`;
    const testApp = buildInvitationsTestApp({
      id: projectLeadUserId,
      role: 'PROJECT_LEAD',
    });
    const response = await request(testApp).post('/api/invitations/invite').send({
      email,
      role: 'USER',
      institutionId,
      assignAllRubricsOnAccept: true,
    });

    expect(response.status).toBe(200);

    const created = await prisma.invitation.findUniqueOrThrow({ where: { email } });
    invitationIdsToDelete.push(created.id);
    expect(created.assignAllRubricsOnAccept).toBe(true);
  });

  test('POST /invitations/invite blocks local leader inviting to another institution', async () => {
    const testApp = buildInvitationsTestApp({
      id: inviterUserId,
      role: 'LOCAL_LEADER',
      institutionId,
    });
    const response = await request(testApp)
      .post('/api/invitations/invite')
      .send({
        email: `wrong-inst-${randomUUID()}@example.com`,
        role: 'USER',
        institutionId: secondInstitutionId,
      });

    expect(response.status).toBe(403);
    expect(response.body).toEqual({
      error: 'College leads can only invite users to their own institution.',
    });
  });

  test('POST /invitations/invite blocks local leader inviting an Administrator', async () => {
    const testApp = buildInvitationsTestApp({
      id: inviterUserId,
      role: 'LOCAL_LEADER',
      institutionId,
    });
    const response = await request(testApp)
      .post('/api/invitations/invite')
      .send({
        email: `admin-role-${randomUUID()}@example.com`,
        role: 'PROJECT_LEAD',
        institutionId,
      });

    expect(response.status).toBe(403);
    expect(response.body).toEqual({
      error: 'College leads can only invite Users and College leads',
    });
  });

  test('POST /invitations/invite lets local leader invite another local leader', async () => {
    vi.mocked(sendInviteEmail).mockClear();
    const email = `lead-invite-${randomUUID()}@example.com`;
    const testApp = buildInvitationsTestApp({
      id: inviterUserId,
      role: 'LOCAL_LEADER',
      institutionId,
    });
    const response = await request(testApp).post('/api/invitations/invite').send({
      email,
      role: 'LOCAL_LEADER',
      institutionId,
    });

    expect(response.status).toBe(200);
    const created = await prisma.invitation.findUniqueOrThrow({ where: { email } });
    invitationIdsToDelete.push(created.id);
    expect(created.role).toBe('LOCAL_LEADER');
  });

  test('POST /invitations/invite promotes an existing same-institution user', async () => {
    const existingUser = await prisma.user.create({
      data: {
        googleId: `invitations-promote-${randomUUID()}`,
        name: 'Promoted User',
        email: `invitations-promote-${randomUUID()}@example.com`,
        role: 'USER',
        institutionId,
      },
    });

    try {
      const testApp = buildInvitationsTestApp({
        id: inviterUserId,
        role: 'LOCAL_LEADER',
        institutionId,
      });
      const response = await request(testApp).post('/api/invitations/invite').send({
        email: existingUser.email,
        role: 'LOCAL_LEADER',
        institutionId,
      });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ status: 'ok', assigned: true });
      const updated = await prisma.user.findUniqueOrThrow({ where: { id: existingUser.id } });
      expect(updated.role).toBe('LOCAL_LEADER');
    } finally {
      await prisma.user.delete({ where: { id: existingUser.id } });
    }
  });
});
