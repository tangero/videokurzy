import { Hono } from "hono";
import type { Env, Variables } from "../types";
import { CONFIRM_LOGIN_PATH, createAuth } from "../lib/auth";
import { ConfirmLoginPage, LoginPage, MagicLinkSentPage } from "../views/login";

const auth = new Hono<{ Bindings: Env; Variables: Variables }>();

const VERIFY_PATH = "/api/auth/magic-link/verify";
const VERIFY_FIELDS = ["token", "callbackURL", "errorCallbackURL", "newUserCallbackURL"] as const;

/** Vybere jen parametry, které ověření zná. Bez tokenu null. */
function verifyFields(get: (name: string) => unknown): Record<string, string> | null {
  const fields: Record<string, string> = {};
  for (const name of VERIFY_FIELDS) {
    const value = get(name);
    if (typeof value === "string" && value) fields[name] = value;
  }
  return fields.token ? fields : null;
}

/**
 * Odeslala formulář naše stránka? Cizí (i jiná subdoména) by jinak mohla návštěvníka
 * přihlásit do svého účtu. Bez hlavičky Origin rozhodne Sec-Fetch-Site, bez obou ne.
 */
function isOwnForm(req: Request): boolean {
  const origin = req.headers.get("Origin");
  if (origin !== null) return origin === new URL(req.url).origin;
  return req.headers.get("Sec-Fetch-Site") === "same-origin";
}

// Starší e-maily vedou přímo na ověření, které by token spotřebovalo už otevřením.
auth.get(VERIFY_PATH, (c) => {
  c.header("Cache-Control", "no-store");
  return c.redirect(`${CONFIRM_LOGIN_PATH}${new URL(c.req.url).search}`);
});

auth.get(CONFIRM_LOGIN_PATH, (c) => {
  const fields = verifyFields((name) => c.req.query(name));
  if (!fields) return c.redirect("/login?error=INVALID_TOKEN");
  c.header("Cache-Control", "no-store");
  // Adresa nese token, dál smí jen původ. S `no-referrer` by formulář poslal Origin: null.
  c.header("Referrer-Policy", "strict-origin");
  return c.html(<ConfirmLoginPage action={CONFIRM_LOGIN_PATH} fields={fields} />);
});

auth.post(CONFIRM_LOGIN_PATH, async (c) => {
  c.header("Cache-Control", "no-store");
  if (!isOwnForm(c.req.raw)) return c.redirect("/login?error=FOREIGN_FORM", 303);
  const form = await c.req.formData();
  const fields = verifyFields((name) => form.get(name));
  if (!fields) return c.redirect("/login?error=INVALID_TOKEN", 303);

  const headers = new Headers(c.req.raw.headers);
  headers.delete("Content-Type");
  headers.delete("Content-Length");
  const url = new URL(VERIFY_PATH, c.req.url);
  url.search = new URLSearchParams(fields).toString();
  const res = await createAuth(c.env, c.executionCtx).handler(new Request(url, { headers }));
  if (res.status >= 300 && res.status < 400) return res;
  // Bez přesměrování odpovídá Better Auth jen JSONem: vyčerpaný limit nebo nedovolená návratová adresa.
  console.warn("[login/potvrdit] Better Auth returned", res.status);
  return c.redirect(`/login?error=${res.status === 429 ? "TOO_MANY_REQUESTS" : "FAILED"}`, 303);
});

// Better Auth handler — handles all /api/auth/* routes
auth.all("/api/auth/*", async (c) => {
  const authInstance = createAuth(c.env, c.executionCtx);
  return authInstance.handler(c.req.raw);
});

/**
 * Chybové kódy, se kterými Better Auth redirectuje na errorCallbackURL
 * (viz magicLinkVerify v better-auth/plugins/magic-link). Bez překladu by
 * uživatel viděl jen holý přihlašovací formulář a netušil, proč ho odkaz
 * z mailu nepřihlásil.
 */
const MAGIC_LINK_ERRORS: Record<string, string> = {
  EXPIRED_TOKEN:
    "Platnost odkazu vypršela (odkaz platí 10 minut). Nechte si prosím poslat nový.",
  ATTEMPTS_EXCEEDED:
    "Tento odkaz už byl použit. Nechte si prosím poslat nový.",
  TOO_MANY_REQUESTS:
    "Příliš mnoho pokusů. Počkejte prosím minutu a otevřete odkaz z e-mailu znovu.",
  FOREIGN_FORM:
    "Přihlášení se nepodařilo potvrdit. Otevřete prosím odkaz z e-mailu znovu přímo v prohlížeči.",
  INVALID_TOKEN:
    "Odkaz je neplatný, vypršel nebo už byl použit. Nechte si prosím poslat nový.",
};

const magicLinkErrorMessage = (code: string | undefined): string | undefined => {
  if (!code) return undefined;
  return (
    MAGIC_LINK_ERRORS[code] ??
    "Přihlášení odkazem se nezdařilo. Nechte si prosím poslat nový odkaz."
  );
};

// Login page
auth.get("/login", (c) => {
  const user = c.get("user");
  if (user) {
    return c.redirect("/dashboard");
  }
  const email = c.req.query("email") ?? "";
  const error = magicLinkErrorMessage(c.req.query("error"));
  return c.html(<LoginPage prefillEmail={email} error={error} />);
});

/**
 * Form-encoded proxy pro magic-link odeslání.
 *
 * Proč vlastní route místo přímého postu na /api/auth/sign-in/magic-link:
 * - Better Auth API přijímá pouze JSON, form elementy posílají application/x-www-form-urlencoded
 * - htmx bez extensions také form-encoded; json-enc extension přidává JS závislost a CDN riziko
 * - Vlastní route oddělí UX vrstvu (validace v CZ, brand consistency, htmx partial) od API vrstvy
 *
 * Progressive enhancement: form má jak `method="post" action="/login/send"` (no-JS fallback
 * přes native submit + 303 redirect), tak htmx atributy (partial swap bez reloadu).
 * Handler rozlišuje podle HX-Request hlavičky.
 */
auth.post("/login/send", async (c) => {
  const form = await c.req.formData();
  const email = String(form.get("email") ?? "").toLowerCase().trim();
  const callbackURL = String(form.get("callbackURL") ?? "/dashboard");
  const isHtmx = c.req.header("HX-Request") === "true";

  if (!email || !email.includes("@")) {
    const msg = "Zadejte platný email.";
    if (isHtmx) {
      return c.html(
        <div style="background:var(--error-bg);color:var(--error-text);padding:12px;border-radius:8px;border:1px solid var(--error-border);font-size:0.95rem">
          {msg}
        </div>,
        400
      );
    }
    return c.html(<LoginPage prefillEmail={email} error={msg} />, 400);
  }

  // Per-email throttle (Finding 8): /login/send proxuje na better-auth, ale
  // nepatří do jeho route namespace, takže nedědí jeho per-IP rate limit. Email
  // je už znormalizovaný (lowercase+trim výše), takže klíč nelze obejít změnou
  // velikosti písmen. Povol 3 odeslání, 4. zablokuj (120s okno) — to brání spamu
  // magic-linků (DoS doručitelnosti / obtěžování uživatele).
  const loginKey = `login_send:${email}`;
  const sentCount = Number((await c.env.KV.get(loginKey)) ?? "0");
  if (sentCount >= 3) {
    const msg = "Odkaz už byl odeslán. Zkuste to prosím za chvíli znovu.";
    if (isHtmx) {
      return c.html(
        <div style="background:var(--error-bg);color:var(--error-text);padding:12px;border-radius:8px;border:1px solid var(--error-border);font-size:0.95rem">
          {msg}
        </div>,
        429
      );
    }
    return c.html(<LoginPage prefillEmail={email} error={msg} />, 429);
  }
  await c.env.KV.put(loginKey, String(sentCount + 1), { expirationTtl: 120 });

  const authInstance = createAuth(c.env, c.executionCtx);
  // Volání přes `api` nepočítá limit podle IP, ten by zastavil školení za jednou adresou.
  // Četnost hlídá limit na e-mail výš.
  // Chybu odeslání (Resend) `api` vyhodí, i s asResponse. Zpracuje ji větev níž.
  const res = await authInstance.api.signInMagicLink({
    headers: new Headers(),
    asResponse: true,
    // errorCallbackURL: bez něj Better Auth při neplatném/vypršelém/použitém
    // tokenu redirectuje na callbackURL (/dashboard) s ?error=..., tam
    // requireAuth uvidí prázdnou session a mlčky přesměruje na /login —
    // uživatel skončí na přihlašovacím formuláři bez vysvětlení. Míříme
    // chybu rovnou na /login, kde ji umíme zobrazit.
    body: { email, callbackURL, errorCallbackURL: "/login" },
  }).catch((err: unknown) => {
    console.error("[login/send] odeslání selhalo:", (err as Error)?.message);
    return null;
  });

  if (!res?.ok) {
    if (res) console.error("[login/send] Better Auth returned", res.status, await res.text());
    const msg = "Nepodařilo se odeslat magický odkaz. Zkuste to prosím znovu.";
    if (isHtmx) {
      return c.html(
        <div style="background:var(--error-bg);color:var(--error-text);padding:12px;border-radius:8px;border:1px solid var(--error-border);font-size:0.95rem">
          {msg}
        </div>,
        502
      );
    }
    return c.html(<LoginPage prefillEmail={email} error={msg} />, 502);
  }

  if (isHtmx) {
    return c.html(
      <div style="background:var(--accent-subtle);color:var(--accent-2);padding:16px;border-radius:8px;border:1px solid var(--accent-border);font-size:0.95rem;text-align:center">
        <strong>Magický odkaz odeslán na {email}.</strong>
        <div style="margin-top:6px;color:var(--muted);font-size:0.9rem">
          Zkontrolujte emailovou schránku (včetně spam složky). Odkaz platí 10 minut.
        </div>
      </div>
    );
  }

  return c.redirect(`/login/sent?email=${encodeURIComponent(email)}`, 303);
});

// Magic link sent confirmation
auth.get("/login/sent", (c) => {
  return c.html(<MagicLinkSentPage />);
});

// Logout
auth.post("/logout", async (c) => {
  const authInstance = c.get("auth");
  await authInstance.api.signOut({
    headers: c.req.raw.headers,
  });
  return c.redirect("/");
});

export { auth as authRoutes };
