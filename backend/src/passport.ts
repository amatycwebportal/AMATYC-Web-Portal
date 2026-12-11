import type { Request } from 'express';
import passport from 'passport';
import { Strategy as GoogleStrategy } from 'passport-google-oauth20';
import type { Profile, VerifyCallback } from 'passport-google-oauth20';
import { prisma } from '@lib/prisma';
import {
  buildGoogleSignInIdentity,
  isExpiredInvitationSignInError,
  resolveUnrecognizedSignIn,
} from '@lib/resolveUnrecognizedSignIn';
import { env } from './config/env';

function readOAuthStateToken(req: Request): string | undefined {
  const state = req.query.state;
  return typeof state === 'string' && state.length > 0 ? state : undefined;
}

passport.use(
  new GoogleStrategy(
    {
      clientID: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      callbackURL: env.GOOGLE_CALLBACK_URL,
      passReqToCallback: true,
    },
    async (
      req: Request,
      _accessToken: string,
      _refreshToken: string,
      profile: Profile,
      done: VerifyCallback
    ) => {
      try {
        const inviteToken = readOAuthStateToken(req);
        const user = await resolveUnrecognizedSignIn(
          buildGoogleSignInIdentity(profile),
          inviteToken ? { inviteToken } : {}
        );
        return done(null, user);
      } catch (err) {
        if (isExpiredInvitationSignInError(err)) {
          return done(null, false);
        }
        return done(err as Error, undefined);
      }
    }
  )
);

passport.serializeUser((user: Express.User & { id?: string }, done) => done(null, user.id));

passport.deserializeUser(async (id: string, done) => {
  try {
    const user = await prisma.user.findUnique({ where: { id } });
    done(null, user);
  } catch (err) {
    done(err, undefined);
  }
});

export default passport;
