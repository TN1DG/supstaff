import NextAuth, { CredentialsSignin, type DefaultSession } from "next-auth";
import type { JWT } from "next-auth/jwt";
import Credentials from "next-auth/providers/credentials";
import MicrosoftEntraID from "next-auth/providers/microsoft-entra-id";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { staff } from "@/db/schema";
import type { StaffRole } from "@/db/schema";
import { hashSecret, verifySecret } from "@/lib/password";
import { rateLimitHit, rateLimitClear, rateLimitStatus } from "@/lib/rate-limit";
import { writeAudit } from "@/lib/audit";
import { londonClock } from "@/lib/shifts";
import {
  chooseStaffForMicrosoft,
  isStaffUsable,
  needsRevalidation,
  passwordSignInAllowed,
  tenantFromIssuer,
  type AuthMethod,
} from "@/lib/sso-policy";

/*
 * Microsoft sign-in is on only when all three env vars are set AND the issuer
 * names one tenant (never /common/), so only Riverside's accounts can get in.
 */
const ENTRA_TENANT = tenantFromIssuer(process.env.AUTH_MICROSOFT_ENTRA_ID_ISSUER);
export const MICROSOFT_ENABLED =
  !!process.env.AUTH_MICROSOFT_ENTRA_ID_ID &&
  !!process.env.AUTH_MICROSOFT_ENTRA_ID_SECRET &&
  !!ENTRA_TENANT;
const ENTRA_PROVIDER_ID = "microsoft-entra-id";

/** Right password, but this role must use Microsoft. Shown on the login form. */
export class MicrosoftRequiredError extends CredentialsSignin {
  code = "microsoft_required";
}

type EntraProfile = {
  oid?: string;
  tid?: string;
  email?: string;
  preferred_username?: string;
  name?: string;
  sub?: string;
};

// Brute-force + argon2-DoS guard: a few tries per email per window, then a
// lockout. Checked before we spend CPU on a hash.
const LOGIN_LIMIT = { limit: 8, windowSec: 15 * 60, lockoutSec: 15 * 60 };

// Burned when the email is unknown so a failed login costs the same whether or
// not the account exists (defeats user enumeration by response time).
const DUMMY_PASSWORD = "not-a-real-password-000";

const IDLE_TIMEOUT_SECONDS = 45 * 60; // sign out after 45 min of inactivity
const ABSOLUTE_TIMEOUT_SECONDS = 12 * 60 * 60; // and after 12h regardless

const credentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      role: StaffRole;
      siteId: string;
      isAdmin: boolean;
      mustChangePassword: boolean;
      authMethod: AuthMethod;
      /** Unix seconds of the sign-in itself (for PIN step-up). */
      authAt: number;
    } & DefaultSession["user"];
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    staffId: string;
    role: StaffRole;
    siteId: string;
    isAdmin: boolean;
    mustChangePassword: boolean;
    loginAt: number;
    lastSeen: number;
    authMethod: AuthMethod;
    /** Last time the staff row was re-read (see REVALIDATE_SECONDS). */
    checkedAt: number;
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: {
    strategy: "jwt",
    maxAge: IDLE_TIMEOUT_SECONDS,
    updateAge: 5 * 60,
  },
  pages: { signIn: "/login" },
  providers: [
    Credentials({
      credentials: { email: {}, password: {} },
      authorize: async (raw) => {
        const parsed = credentialsSchema.safeParse(raw);
        if (!parsed.success) return null;
        const email = parsed.data.email.toLowerCase().trim();
        const { password } = parsed.data;
        const limitKey = `login:${email}`;

        // Locked out — reject without touching the DB or a hash.
        if (!(await rateLimitStatus(limitKey)).ok) return null;

        const db = getDb();
        const person = await db.query.staff.findFirst({
          where: eq(staff.email, email),
        });

        const engagementEnded =
          !!person?.engagedUntil &&
          new Date(person.engagedUntil) < new Date(new Date().toDateString());

        // Always run one argon2 op so timing doesn't reveal whether the
        // account exists or is active.
        const ok =
          person && person.active && !engagementEnded
            ? await verifySecret(person.passwordHash, password)
            : (await hashSecret(DUMMY_PASSWORD), false);

        if (!ok || !person) {
          await rateLimitHit(limitKey, LOGIN_LIMIT);
          return null;
        }

        await rateLimitClear(limitKey);

        // Checked only after the password is right, so this message never
        // reveals anything to someone guessing.
        if (!passwordSignInAllowed(person.role, MICROSOFT_ENABLED)) {
          throw new MicrosoftRequiredError();
        }

        await db
          .update(staff)
          .set({ lastLoginAt: new Date() })
          .where(eq(staff.id, person.id));

        return {
          id: person.id,
          email: person.email,
          name: person.name,
          role: person.role,
          siteId: person.siteId,
          isAdmin: person.isAdmin,
          mustChangePassword: person.mustChangePassword,
        };
      },
    }),
    ...(MICROSOFT_ENABLED
      ? [
          MicrosoftEntraID({
            issuer: process.env.AUTH_MICROSOFT_ENTRA_ID_ISSUER,
            // No User.Read: we don't call Graph. The default profile() fetches
            // the user's photo into the session cookie; we don't want that.
            authorization: { params: { scope: "openid profile email" } },
            profile: (p: EntraProfile) => ({
              id: p.oid ?? p.sub,
              name: p.name,
              email: (p.email ?? p.preferred_username ?? "").toLowerCase(),
            }),
          }),
        ]
      : []),
  ],
  callbacks: {
    /**
     * Microsoft sign-in: decide which staff row this is (oid first, email
     * once to link), and refuse anything we can't map safely.
     */
    signIn: async ({ account, profile }) => {
      if (account?.provider !== ENTRA_PROVIDER_ID) return true;
      const p = (profile ?? {}) as EntraProfile;
      if (!p.oid || p.tid?.toLowerCase() !== ENTRA_TENANT) {
        return "/login?error=wrong_tenant";
      }
      const email = (p.email ?? p.preferred_username ?? "").toLowerCase().trim();

      const db = getDb();
      const [byOid, byEmail] = await Promise.all([
        db.query.staff.findFirst({ where: eq(staff.entraOid, p.oid) }),
        email
          ? db.query.staff.findFirst({ where: eq(staff.email, email) })
          : Promise.resolve(undefined),
      ]);

      const decision = chooseStaffForMicrosoft({ oid: p.oid, byOid, byEmail });
      if (decision.action === "deny") return `/login?error=${decision.reason}`;

      const person = decision.person;
      if (!isStaffUsable(person, londonClock(new Date()).date)) {
        return "/login?error=inactive";
      }

      await db.transaction(async (tx) => {
        await tx
          .update(staff)
          .set({
            lastLoginAt: new Date(),
            ...(decision.action === "link"
              ? { entraOid: p.oid, mustChangePassword: false, updatedAt: new Date() }
              : {}),
          })
          .where(eq(staff.id, person.id));
        if (decision.action === "link") {
          await writeAudit(tx, {
            siteId: person.siteId,
            actorStaffId: person.id,
            actorName: person.name,
            action: "staff.microsoft_linked",
            entityType: "staff",
            entityId: person.id,
            after: { email },
          });
        }
      });
      return true;
    },
    jwt: async ({ token, user, account, profile, trigger, session }) => {
      const now = Math.floor(Date.now() / 1000);

      // Microsoft: signIn() has already linked the row, so find it by oid.
      if (user && account?.provider === ENTRA_PROVIDER_ID) {
        const oid = (profile as EntraProfile | undefined)?.oid;
        const person = oid
          ? await getDb().query.staff.findFirst({ where: eq(staff.entraOid, oid) })
          : undefined;
        if (!person) return null as unknown as JWT;
        token.staffId = person.id;
        token.name = person.name;
        token.email = person.email;
        token.role = person.role;
        token.siteId = person.siteId;
        token.isAdmin = person.isAdmin;
        token.mustChangePassword = false; // no Supstaff password to change
        token.authMethod = "microsoft";
        token.loginAt = now;
        token.lastSeen = now;
        token.checkedAt = now;
        return token;
      }

      if (user) {
        const u = user as unknown as {
          id: string;
          role: StaffRole;
          siteId: string;
          isAdmin: boolean;
          mustChangePassword: boolean;
        };
        token.staffId = u.id;
        token.role = u.role;
        token.siteId = u.siteId;
        token.isAdmin = u.isAdmin;
        token.mustChangePassword = u.mustChangePassword;
        token.authMethod = "password";
        token.loginAt = now;
        token.lastSeen = now;
        token.checkedAt = now;
        return token;
      }

      // Client called update() e.g. after changing password.
      if (
        trigger === "update" &&
        session &&
        (session as { mustChangePassword?: boolean }).mustChangePassword === false
      ) {
        token.mustChangePassword = false;
      }

      const lastSeen = token.lastSeen ?? now;
      const loginAt = token.loginAt ?? now;
      if (
        now - lastSeen > IDLE_TIMEOUT_SECONDS ||
        now - loginAt > ABSOLUTE_TIMEOUT_SECONDS
      ) {
        return null as unknown as JWT;
      }
      token.lastSeen = now;

      // A session is a signed cookie we can't recall, so re-read the staff row
      // every few minutes: deactivation, an ended agency engagement or a role
      // change then takes effect within REVALIDATE_SECONDS.
      if (needsRevalidation(token.checkedAt, now)) {
        try {
          const person = await getDb().query.staff.findFirst({
            where: eq(staff.id, token.staffId),
          });
          if (!person || !isStaffUsable(person, londonClock(new Date()).date)) {
            return null as unknown as JWT;
          }
          const method = token.authMethod ?? "password";
          if (method === "password" && !passwordSignInAllowed(person.role, MICROSOFT_ENABLED)) {
            return null as unknown as JWT; // e.g. agency worker made permanent
          }
          token.role = person.role;
          token.siteId = person.siteId;
          token.isAdmin = person.isAdmin;
          token.name = person.name;
          if (method === "password") token.mustChangePassword = person.mustChangePassword;
          token.checkedAt = now;
        } catch {
          // Database blip: keep the last known state and retry next request,
          // rather than logging out a whole night shift.
        }
      }
      return token;
    },
    session: ({ session, token }) => {
      if (token && session.user) {
        session.user.id = token.staffId;
        session.user.role = token.role;
        session.user.siteId = token.siteId;
        session.user.isAdmin = token.isAdmin;
        session.user.mustChangePassword = token.mustChangePassword;
        session.user.authMethod = token.authMethod ?? "password";
        session.user.authAt = token.loginAt;
      }
      return session;
    },
  },
});
