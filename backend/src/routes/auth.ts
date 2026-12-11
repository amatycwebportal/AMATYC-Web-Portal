import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import passport from 'passport';
import type { Profile } from 'passport';
import type { User } from '@shared/types';
import { hasAcceptedPrivacyConsent } from '@shared/privacyPolicy';
import { CURRENT_PRIVACY_POLICY_VERSION } from '@shared/privacyPolicy';
import { env } from '../config/env';
import { prisma } from '@lib/prisma';
import { serializeSessionUser } from '@lib/serializeSessionUser';
import {
  buildConsentDataFromPending,
  clearPendingPrivacyConsent,
  getPendingPrivacyConsent,
  setPendingPrivacyConsent,
} from '@lib/pendingPrivacyConsent';
import { buildGoogleCallbackPath } from '@lib/resolveUnrecognizedSignIn';

const router = Router();

function buildPrivacyConsentRedirect(returnTo: string): string {
  return `${env.FRONTEND_URL}/privacy-consent?returnTo=${encodeURIComponent(returnTo)}`;
}

router.get('/google', (req: Request, res: Response, next) => {
  const token = req.query.token as string | undefined;
  const returnTo = token ? `/sign-in?token=${encodeURIComponent(token)}` : '/sign-in';

  if (!getPendingPrivacyConsent(req.session)) {
    return res.redirect(buildPrivacyConsentRedirect(returnTo));
  }

  passport.authenticate('google', {
    scope: ['profile', 'email'],
    state: token,
  })(req, res, next);
});

function buildGoogleFailureRedirect(token: string | undefined): string {
  if (!token) {
    return '/api/auth/google/failure';
  }
  return `${env.FRONTEND_URL}/accept-invite?token=${encodeURIComponent(token)}`;
}

router.get(
  '/google/callback',
  (req: Request, res: Response, next: NextFunction) => {
    const token = typeof req.query.state === 'string' ? req.query.state : undefined;
    // Login regenerates the session. Keep the pre-login privacy consent so it can be saved on the user.
    passport.authenticate('google', {
      failureRedirect: buildGoogleFailureRedirect(token),
      session: true,
      keepSessionInfo: true,
    })(req, res, next);
  },
  async (req: Request, res: Response) => {
    try {
      const request = req as Request & {
        user?: User;
        logIn: (user: unknown, done: (err: unknown) => void) => void;
      };

      const token = typeof req.query.state === 'string' ? req.query.state : undefined;
      let user = request.user;

      const pending = getPendingPrivacyConsent(req.session);
      if (user && pending) {
        const updatedUser = await prisma.user.update({
          where: { id: user.id },
          data: buildConsentDataFromPending(pending),
        });
        clearPendingPrivacyConsent(req.session);
        user = updatedUser as unknown as typeof user;

        await new Promise<void>((resolve, reject) => {
          request.logIn(updatedUser as unknown as Express.User, (err: unknown) => {
            if (err) {
              reject(err);
              return;
            }
            resolve();
          });
        });
      }

      const destinationPath = await buildGoogleCallbackPath({
        token,
        email: user?.email,
      });

      if (user && !hasAcceptedPrivacyConsent(user)) {
        return res.redirect(buildPrivacyConsentRedirect(destinationPath));
      }

      return res.redirect(`${env.FRONTEND_URL}${destinationPath}`);
    } catch {
      return res.redirect(`${env.FRONTEND_URL}/sign-in?auth=error`);
    }
  }
);

router.get('/google/failure', (_req, res) => {
  res.redirect(`${env.FRONTEND_URL}/sign-in?auth=error`);
});

router.get('/privacy-consent/pending', (req: Request, res: Response) => {
  res.json({ hasPendingConsent: Boolean(getPendingPrivacyConsent(req.session)) });
});

router.post('/privacy-consent/pending', (req: Request, res: Response) => {
  setPendingPrivacyConsent(req.session);
  req.session.save((err) => {
    if (err) {
      res.status(500).json({ error: 'Failed to save privacy consent' });
      return;
    }
    res.json({ hasPendingConsent: true });
  });
});

/** Test-only session bootstrap for Vitest integration tests (see ALLOW_TEST_LOGIN in backend __tests__/setup). */
router.get('/test-login/:userId', async (req: Request, res: Response): Promise<void> => {
  if (process.env.ALLOW_TEST_LOGIN !== '1') {
    res.status(404).end();
    return;
  }
  const rawUserId = req.params.userId;
  const userId = Array.isArray(rawUserId) ? rawUserId[0] : rawUserId;
  if (!userId) {
    res.status(400).json({ error: 'User ID is required' });
    return;
  }
  const user = await prisma.user.findUnique({
    where: { id: userId },
  });
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  const request = req as Request & {
    logIn: (u: unknown, done: (err: unknown) => void) => void;
  };
  request.logIn(user, (err: unknown) => {
    if (err) {
      res.status(500).json({ error: 'Failed to start session' });
      return;
    }
    res.json({ status: 'ok' });
  });
});

router.get('/user', (req: Request, res: Response) => {
  const request = req as Request & { user?: User };
  if (!request.user) {
    res.status(401).json({ authenticated: false });
    return;
  }
  res.json({
    authenticated: true,
    user: serializeSessionUser(request.user),
  });
});

router.post('/privacy-consent', async (req: Request, res: Response) => {
  const request = req as Request & {
    user?: User;
    logIn: (user: unknown, done: (err: unknown) => void) => void;
  };

  if (!request.user) {
    res.status(401).json({ error: 'Not authenticated' });
    return;
  }

  try {
    const updated = await prisma.user.update({
      where: { id: request.user.id },
      data: {
        privacyConsentAcceptedAt: new Date(),
        privacyPolicyVersion: CURRENT_PRIVACY_POLICY_VERSION,
      },
    });

    clearPendingPrivacyConsent(req.session);

    request.logIn(updated, (err: unknown) => {
      if (err) {
        res.status(500).json({ error: 'Failed to refresh session' });
        return;
      }
      res.json({
        user: serializeSessionUser(updated),
      });
    });
  } catch {
    res.status(500).json({ error: 'Failed to record privacy consent' });
  }
});

router.post('/logout', (req: Request, res: Response) => {
  const request = req as Request & {
    logout: (done: (err: unknown) => void) => void;
    user?: Profile;
  };
  if (!request.user) {
    res.status(204).end();
    return;
  }
  request.logout((err) => {
    if (err) {
      res.status(500).json({ message: 'Failed to log out.' });
      return;
    }
    res.status(204).end();
  });
});

export default router;
