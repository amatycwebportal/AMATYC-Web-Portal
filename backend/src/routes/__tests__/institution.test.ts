import { randomUUID } from 'crypto';
import request from 'supertest';
import { afterAll, assert, beforeAll, describe, expect, test, vi } from 'vitest';
import { INVITATION_LIFETIME_MS } from '@lib/invitationLifetime';
import { prisma } from '@lib/prisma';
import { withPrivacyConsent } from '../../../__tests__/withPrivacyConsent';

vi.mock('@lib/mailer', () => ({
  sendInviteEmail: vi.fn().mockResolvedValue(undefined),
}));

import { sendInviteEmail } from '@lib/mailer';
import app from '../../app';

const sendInviteEmailMock = vi.mocked(sendInviteEmail);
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

describe('institution routes — create', () => {
  const createdInstitutionIds: string[] = [];
  let inviterUserId: string | undefined;

  beforeAll(async () => {
    const inviter = await prisma.user.create({
      data: withPrivacyConsent({
        googleId: `test-inviter-google-${randomUUID()}`,
        name: 'Test Inviter',
        email: `test-inviter-${randomUUID()}@example.com`,
        role: 'PROJECT_LEAD',
      }),
    });
    inviterUserId = inviter.id;
  });

  afterAll(async () => {
    if (createdInstitutionIds.length > 0) {
      await prisma.invitation.deleteMany({
        where: { institutionId: { in: createdInstitutionIds } },
      });
      await prisma.institution.deleteMany({
        where: { id: { in: createdInstitutionIds } },
      });
    }
    if (inviterUserId) {
      await prisma.user.delete({ where: { id: inviterUserId } });
    }
  });

  test('POST /institutions/create persists data and sends invite email', async () => {
    assert(inviterUserId, 'inviter should exist after beforeAll');
    sendInviteEmailMock.mockClear();

    const name = `Test institution ${randomUUID()}`;
    const academicSchoolYear = '25/26';
    const localLeaderName = 'Test Local Leader';
    const localLeaderEmail = `local-leader-${randomUUID()}@example.com`;
    const invitedByuser = { id: inviterUserId };

    const response = await request(app)
      .post('/api/institutions/create')
      .send({ name, academicSchoolYear, localLeaderName, localLeaderEmail, invitedByuser });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });

    const institutionRow = await prisma.institution.findFirst({
      where: { name },
    });

    assert(institutionRow, 'institution row should exist after create');

    createdInstitutionIds.push(institutionRow.id);
    expect(institutionRow.name).toBe(name);
    expect(institutionRow.academicSchoolYear).toBe(academicSchoolYear);

    const invitationRow = await prisma.invitation.findFirst({
      where: { email: localLeaderEmail, institutionId: institutionRow.id },
    });
    assert(invitationRow, 'invitation row should exist after create');

    expect(sendInviteEmailMock).toHaveBeenCalledTimes(1);
    expect(sendInviteEmailMock).toHaveBeenCalledWith({
      toEmail: localLeaderEmail,
      token: invitationRow.token,
      institutionName: name,
      academicSchoolYear,
      role: 'LOCAL_LEADER',
      invitedByName: 'Test Inviter',
      expiresAt: invitationRow.expiresAt,
    });
  });

  test('POST /institutions/create returns 400 when required fields are missing', async () => {
    sendInviteEmailMock.mockClear();

    const response = await request(app).post('/api/institutions/create').send({});

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Missing required fields' });
    expect(sendInviteEmailMock).not.toHaveBeenCalled();
  });

  test('POST /institutions/create attaches existing signed-in user as local leader', async () => {
    assert(inviterUserId, 'inviter should exist after beforeAll');

    const existingLeader = await prisma.user.create({
      data: {
        googleId: `test-existing-leader-${randomUUID()}`,
        name: 'Existing User',
        email: `existing-leader-${randomUUID()}@example.com`,
        role: 'USER',
      },
    });

    try {
      sendInviteEmailMock.mockClear();

      const name = `Test institution ${randomUUID()}`;
      const response = await request(app)
        .post('/api/institutions/create')
        .send({
          name,
          academicSchoolYear: '25/26',
          localLeaderName: 'Invitee Name',
          localLeaderEmail: existingLeader.email,
          invitedByuser: { id: inviterUserId },
        });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ status: 'ok' });
      expect(sendInviteEmailMock).not.toHaveBeenCalled();

      const createdInstitution = await prisma.institution.findFirst({
        where: { name },
      });
      assert(createdInstitution);
      createdInstitutionIds.push(createdInstitution.id);

      const updatedUser = await prisma.user.findUniqueOrThrow({
        where: { id: existingLeader.id },
      });
      expect(updatedUser.role).toBe('LOCAL_LEADER');
      expect(updatedUser.institutionId).toBe(createdInstitution.id);
      expect(updatedUser.name).toBe('Invitee Name');
    } finally {
      await prisma.user.delete({ where: { id: existingLeader.id } });
    }
  });

  test('POST /institutions/create returns 409 when existing user already leads another institution', async () => {
    assert(inviterUserId, 'inviter should exist after beforeAll');

    const ledInstitution = await prisma.institution.create({
      data: { name: `Led institution ${randomUUID()}`, academicSchoolYear: '25/26' },
    });
    createdInstitutionIds.push(ledInstitution.id);

    const existingLeader = await prisma.user.create({
      data: {
        googleId: `test-existing-local-leader-${randomUUID()}`,
        name: 'Existing Local Leader',
        email: `existing-local-leader-${randomUUID()}@example.com`,
        role: 'LOCAL_LEADER',
        institutionId: ledInstitution.id,
      },
    });

    try {
      sendInviteEmailMock.mockClear();
      const name = `No reassignment institution ${randomUUID()}`;
      const response = await request(app)
        .post('/api/institutions/create')
        .send({
          name,
          academicSchoolYear: '25/26',
          localLeaderName: 'Invitee Name',
          localLeaderEmail: existingLeader.email,
          invitedByuser: { id: inviterUserId },
        });

      expect(response.status).toBe(409);
      expect(response.body).toEqual({ error: 'User is already assigned to another institution' });
      expect(sendInviteEmailMock).not.toHaveBeenCalled();

      const orphanInstitution = await prisma.institution.findFirst({
        where: { name },
      });
      expect(orphanInstitution).toBeNull();
    } finally {
      await prisma.user.delete({ where: { id: existingLeader.id } });
    }
  });

  test('POST /institutions/create returns 409 when invitation already exists and does not create institution', async () => {
    assert(inviterUserId, 'inviter should exist after beforeAll');

    const existingInstitution = await prisma.institution.create({
      data: {
        name: `Existing invitation institution ${randomUUID()}`,
        academicSchoolYear: '25/26',
      },
    });
    createdInstitutionIds.push(existingInstitution.id);
    const existingInvitationEmail = `existing-invite-${randomUUID()}@example.com`;
    await prisma.invitation.create({
      data: {
        email: existingInvitationEmail,
        institutionId: existingInstitution.id,
        role: 'LOCAL_LEADER',
        token: randomUUID().replaceAll('-', ''),
        invitedByUser: {
          connect: {
            id: inviterUserId,
          },
        },
      },
    });

    try {
      sendInviteEmailMock.mockClear();
      const name = `No orphan institution ${randomUUID()}`;
      const response = await request(app)
        .post('/api/institutions/create')
        .send({
          name,
          academicSchoolYear: '25/26',
          localLeaderName: 'Invitee Name',
          localLeaderEmail: existingInvitationEmail,
          invitedByuser: { id: inviterUserId },
        });

      expect(response.status).toBe(409);
      expect(response.body).toEqual({ error: 'Invitation already exists for this email' });
      expect(sendInviteEmailMock).not.toHaveBeenCalled();

      const orphanInstitution = await prisma.institution.findFirst({
        where: { name },
      });
      expect(orphanInstitution).toBeNull();
    } finally {
      await prisma.invitation.deleteMany({
        where: { email: existingInvitationEmail },
      });
    }
  });

  test('POST /institutions/create refreshes an expired invitation onto the new institution', async () => {
    assert(inviterUserId, 'inviter should exist after beforeAll');

    const existingInstitution = await prisma.institution.create({
      data: {
        name: `Expired invitation institution ${randomUUID()}`,
        academicSchoolYear: '24/25',
      },
    });
    createdInstitutionIds.push(existingInstitution.id);
    const localLeaderEmail = `expired-leader-${randomUUID()}@example.com`;
    const previousToken = randomUUID().replaceAll('-', '');
    const expiredInvitation = await prisma.invitation.create({
      data: {
        email: localLeaderEmail,
        institutionId: existingInstitution.id,
        role: 'USER',
        token: previousToken,
        expiresAt: new Date(Date.now() - MILLISECONDS_PER_DAY),
        invitedByUser: { connect: { id: inviterUserId } },
      },
    });

    sendInviteEmailMock.mockClear();
    const name = `Refreshed institution ${randomUUID()}`;
    const academicSchoolYear = '25/26';
    const refreshStartedAt = Date.now();
    const response = await request(app)
      .post('/api/institutions/create')
      .send({
        name,
        academicSchoolYear,
        localLeaderName: 'Invitee Name',
        localLeaderEmail,
        invitedByuser: { id: inviterUserId },
      });
    const refreshFinishedAt = Date.now();

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });

    const institutionRow = await prisma.institution.findFirst({ where: { name } });
    assert(institutionRow, 'institution row should exist after create');
    createdInstitutionIds.push(institutionRow.id);

    const refreshed = await prisma.invitation.findUniqueOrThrow({
      where: { id: expiredInvitation.id },
    });
    expect(refreshed.institutionId).toBe(institutionRow.id);
    expect(refreshed.role).toBe('LOCAL_LEADER');
    expect(refreshed.token).not.toBe(previousToken);
    expect(refreshed.acceptedAt).toBeNull();
    expect(refreshed.assignAllRubricsOnAccept).toBe(false);
    expectInvitationLifetime(refreshed.expiresAt, refreshStartedAt, refreshFinishedAt);
    expect(sendInviteEmailMock).toHaveBeenCalledTimes(1);
    expect(sendInviteEmailMock).toHaveBeenCalledWith({
      toEmail: localLeaderEmail,
      token: refreshed.token,
      institutionName: name,
      academicSchoolYear,
      role: 'LOCAL_LEADER',
      invitedByName: 'Test Inviter',
      expiresAt: refreshed.expiresAt,
    });
  });

  test('POST /institutions/create returns 400 when academic school year format is invalid', async () => {
    assert(inviterUserId, 'inviter should exist after beforeAll');
    sendInviteEmailMock.mockClear();

    const response = await request(app)
      .post('/api/institutions/create')
      .send({
        name: `Invalid year institution ${randomUUID()}`,
        academicSchoolYear: '2025/2026',
        localLeaderName: 'Test Leader',
        localLeaderEmail: `invalid-year-${randomUUID()}@example.com`,
        invitedByuser: { id: inviterUserId },
      });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Academic school year must be in YY/YY format' });
    expect(sendInviteEmailMock).not.toHaveBeenCalled();
  });

  test('DELETE /institutions/:institutionId removes institution and detaches users', async () => {
    assert(inviterUserId, 'inviter should exist after beforeAll');
    const institution = await prisma.institution.create({
      data: {
        name: `Delete institution ${randomUUID()}`,
        academicSchoolYear: '25/26',
      },
    });

    const institutionUser = await prisma.user.create({
      data: {
        googleId: `delete-institution-user-${randomUUID()}`,
        name: 'Institution User',
        email: `delete-inst-user-${randomUUID()}@example.com`,
        role: 'USER',
        institutionId: institution.id,
      },
    });

    const agent = request.agent(app);
    const loginResponse = await agent.get(`/api/auth/test-login/${inviterUserId}`);
    expect(loginResponse.status).toBe(200);

    const response = await agent.delete(`/api/institutions/${institution.id}`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });

    const deletedInstitution = await prisma.institution.findUnique({
      where: { id: institution.id },
    });
    expect(deletedInstitution).toBeNull();

    const updatedInstitutionUser = await prisma.user.findUnique({
      where: { id: institutionUser.id },
    });
    expect(updatedInstitutionUser?.institutionId).toBeNull();

    await prisma.user.delete({ where: { id: institutionUser.id } });
  });
});
