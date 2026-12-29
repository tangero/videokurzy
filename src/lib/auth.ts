import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { magicLink } from "better-auth/plugins";
import { drizzle } from "drizzle-orm/d1";
import * as authSchema from "../db/auth-schema";
import type { Env } from "../types";
import { ensureUserEmailRecord } from "./user-emails";
import { sendResendEvent } from "./resend";

/** Origins, kam smí magic link po ověření přesměrovat (kromě BETTER_AUTH_URL). */
export const COMMENTS_TRUSTED_ORIGINS = ["https://www.vibecoding.cz", "https://vibecoding.cz"];

/** Mezistránka, na kterou vede odkaz z e-mailu. */
export const CONFIRM_LOGIN_PATH = "/login/potvrdit";

/** Odkaz Better Auth token při otevření rovnou spotřebuje, do e-mailu proto patří mezistránka. */
function confirmUrl(verifyUrl: string): string {
  const url = new URL(verifyUrl);
  url.pathname = CONFIRM_LOGIN_PATH;
  return url.toString();
}

/** Pod tímto klíčem drží Better Auth 1.7 token magic linku v tabulce `verification`. */
export const magicLinkIdentifier = (token: string) => `magic-link:${token}`;

/**
 * Omezení počtu pokusů v KV, pevné okno od prvního pokusu. Limit je jen přibližný: KV
 * neumí přičíst atomicky a na stejný klíč přijme jeden zápis za vteřinu, souběžné pokusy
 * se tedy nemusí započítat. Chyba KV přihlášení nezastaví.
 */
export const kvRateLimit = (kv: KVNamespace) => ({
  consume: async (key: string, rule: { window: number; max: number }) => {
    const allowed = { allowed: true, retryAfter: null };
    const now = Date.now();
    const windowMs = rule.window * 1000;
    try {
      const data = JSON.parse((await kv.get(key)) ?? "{}") as { count?: number; start?: number };
      // Záznamy starší verze `start` nemají, začne se od nuly.
      const active = data.start !== undefined && now - data.start < windowMs;
      const count = active ? (data.count ?? 0) : 0;
      const start = active ? data.start! : now;
      if (count >= rule.max) {
        return { allowed: false, retryAfter: Math.ceil((start + windowMs - now) / 1000) };
      }
      await kv.put(key, JSON.stringify({ count: count + 1, start }), { expirationTtl: Math.max(120, rule.window) });
    } catch (err) {
      console.warn("[auth] rate limit KV:", (err as Error)?.message);
    }
    return allowed;
  },
});

function courseMagicLinkEmail(url: string) {
  return {
    from: "Videokurzy <andrea@vibecoding.cz>",
    subject: "Přihlášení do kurzu",
    html: `
                <h2>Přihlášení do videokurzu</h2>
                <p>Klikněte na tlačítko níže pro přihlášení:</p>
                <a href="${url}" style="display:inline-block;padding:12px 24px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px;">
                  Přihlásit se
                </a>
                <p style="margin-top:16px;color:#666;font-size:14px;">
                  Odkaz je platný 10 minut. Pokud jste o přihlášení nežádali, tento email ignorujte.
                </p>
              `,
  };
}

function commentsMagicLinkEmail(url: string) {
  return {
    from: "Vibecoding.cz <andrea@vibecoding.cz>",
    subject: "Přihlášení do diskuse na Vibecoding.cz",
    html: `
                <h2>Přihlášení do diskuse</h2>
                <p>Klikněte na tlačítko níže. Vrátíte se k článku a můžete komentovat pod svým jménem.</p>
                <a href="${url}" style="display:inline-block;padding:12px 24px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px;">
                  Přihlásit se do diskuse
                </a>
                <p style="margin-top:16px;color:#666;font-size:14px;">
                  Účet je společný s videokurzy Vibecoding.cz. Odkaz je platný 10 minut. Pokud jste o přihlášení nežádali, tento email ignorujte.
                </p>
              `,
  };
}

export function createAuth(env: Env, ctx: Pick<ExecutionContext, "waitUntil">) {
  const db = drizzle(env.DB, { schema: authSchema });

  return betterAuth({
    appName: "Videokurzy",
    baseURL: env.BETTER_AUTH_URL,
    basePath: "/api/auth",
    secret: env.BETTER_AUTH_SECRET,
    // Weby, na které se smí po ověření magic linku vracet (callbackURL).
    // Better Auth na /magic-link/verify kontroluje callbackURL proti tomuto
    // seznamu; bez něj projde jen vlastní origin BETTER_AUTH_URL. Diskuse
    // pod články na www.vibecoding.cz vrací čtenáře zpět na článek.
    trustedOrigins: COMMENTS_TRUSTED_ORIGINS,
    database: drizzleAdapter(db, { provider: "sqlite" }),

    emailAndPassword: {
      enabled: false,
    },

    session: {
      expiresIn: 30 * 24 * 60 * 60, // 30 days
      updateAge: 24 * 60 * 60, // refresh every 24h
    },

    user: {
      additionalFields: {
        role: {
          type: "string",
          defaultValue: "user",
        },
      },
    },

    databaseHooks: {
      user: {
        create: {
          after: async (createdUser) => {
            // ensureUserEmailRecord only touches user_emails (typed inserts via
            // drizzle with imported userEmails symbol), so no schema passing needed.
            const hookDb = drizzle(env.DB);
            await ensureUserEmailRecord(hookDb, {
              userId: createdUser.id,
              email: createdUser.email,
            });
            // U magic-link auth vzniká účet právě při prvním přihlášení →
            // tohle je čistý "first login" signál pro onboarding automation.
            await sendResendEvent(
              env.RESEND_API_KEY,
              "account.created",
              createdUser.email.toLowerCase()
            );
          },
        },
      },
    },

    plugins: [
      magicLink({
        sendMagicLink: async ({ email, url: verifyUrl, metadata }) => {
          const url = confirmUrl(verifyUrl);
          const mail = metadata?.purpose === "comments"
            ? commentsMagicLinkEmail(url)
            : courseMagicLinkEmail(url);
          const res = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${env.RESEND_API_KEY}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              from: mail.from,
              to: email,
              subject: mail.subject,
              html: mail.html,
            }),
          });
          if (!res.ok) {
            throw new Error(`Failed to send magic link: ${res.status} ${res.statusText}`);
          }
        },
        expiresIn: 600, // 10 minutes
        // Token platí na jedno použití. Skenery pošty (Safe Links, antiviry) odkaz
        // otevřou dřív než člověk, proto vede na CONFIRM_LOGIN_PATH a token spotřebuje
        // až POST. Hlídá to tests/routes/magic-link-verify.test.ts.
      }),
      // oidcProvider odebrán 2026-11-04: nevyužitý prototyp (žádní klienti),
      // zdroj bezpečnostních advisories v better-auth 1.6.x. Viz docs/auth-master.md.
    ],

    rateLimit: {
      // Výchozí zapnutí závisí na NODE_ENV, které Better Auth 1.7 ve Workeru nevidí.
      enabled: true,
      window: 60,
      max: 10,
      // Celá třída za jednou IP potvrzuje přihlášení najednou. Token se uhodnout nedá.
      customRules: { "/magic-link/verify": { window: 60, max: 60 } },
      customStorage: kvRateLimit(env.KV),
    },

    advanced: {
      // Bez známé IP sdílí v Better Auth 1.7 všichni návštěvníci jeden limit.
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      backgroundTasks: {
        handler: (p) =>
          ctx.waitUntil(
            p.catch((err) => console.warn("[auth] Background task failed:", err))
          ),
      },
      defaultCookieAttributes: {
        secure: true,
        sameSite: "lax",
        httpOnly: true,
        // COOKIE_DOMAIN is set in production (".vibecoding.cz") so the session
        // cookie is visible across subdomains. In dev/test it's unset, which
        // falls back to host-only (no Domain attribute emitted by better-call).
        ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
