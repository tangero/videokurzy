import { describe, it, expect, vi } from "vitest";
import { env, SELF } from "cloudflare:test";
import { createAuth, kvRateLimit } from "../../src/lib/auth";

// Zachytáváme token z odchozího Resend volání — sendMagicLink v createAuth
// volá api.resend.com přímo přes globální fetch.
let capturedUrl: string | null = null;
const realFetch = globalThis.fetch;
vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input.toString();
  if (url.includes("api.resend.com")) {
    const body = JSON.parse(String(init?.body ?? "{}"));
    const match = /href="([^"]+)"/.exec(body.html ?? "");
    capturedUrl = match ? match[1] : null;
    return new Response(JSON.stringify({ id: "test" }), { status: 200 });
  }
  return realFetch(input as never, init);
});

const uniqueEmail = (prefix: string) =>
  `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;

/** Odešle magic link přes /login/send a vrátí odkaz z e-mailu na adrese testovacího workeru. */
async function requestMagicLink(email: string): Promise<string> {
  capturedUrl = null;
  const res = await SELF.fetch("https://example.com/login/send", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ email, callbackURL: "/dashboard" }).toString(),
  });
  expect(res.status).toBeLessThan(400);
  if (!capturedUrl) throw new Error("sendMagicLink neposlal odkaz");
  const url = new URL(capturedUrl);
  return `https://example.com${url.pathname}${url.search}`;
}

/** Odešle formulář mezistránky, jako když člověk klikne na tlačítko. */
function confirm(link: string, headers: Record<string, string> = {}): Promise<Response> {
  return SELF.fetch("https://example.com/login/potvrdit", {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: new URL(link).searchParams.toString(),
  });
}

const errorOf = (res: Response) =>
  new URL(res.headers.get("location")!, "https://example.com").searchParams.get("error");

describe("POST /login/send — parametry v odeslaném odkazu", () => {
  it("odkaz vede na mezistránku a nese errorCallbackURL=/login", async () => {
    capturedUrl = null;
    const res = await SELF.fetch("https://example.com/login/send", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        email: uniqueEmail("params"),
        callbackURL: "/dashboard",
      }).toString(),
    });
    expect(res.status).toBeLessThan(400);
    const url = capturedUrl;
    if (!url) throw new Error("sendMagicLink neposlal odkaz");

    // Bez errorCallbackURL by Better Auth při chybě redirectoval na
    // callbackURL (/dashboard), tam requireAuth uvidí prázdnou session
    // a mlčky přesměruje na /login — a ?error= se cestou zahodí. Překlad
    // kódů níž by pak byl mrtvý kód. Ověřujeme tedy i tohle propojení,
    // ne jen že /login umí hlášku zobrazit.
    expect(new URL(url).pathname).toBe("/login/potvrdit");
    const params = new URL(url).searchParams;
    expect(params.get("errorCallbackURL")).toBe("/login");
    expect(params.get("callbackURL")).toBe("/dashboard");
    expect(params.get("token")).toBeTruthy();
  });
});

describe("magic link — odolnost proti prefetch skenerům", () => {
  it("otevření odkazu token nespálí, přihlásí až potvrzení a jen jednou", async () => {
    const link = await requestMagicLink(uniqueEmail("scanner"));

    // Microsoft Safe Links, antivirus, náhled poštovního klienta a nakonec člověk.
    for (let i = 0; i < 4; i++) {
      const page = await SELF.fetch(link, { redirect: "manual" });
      expect(page.status).toBe(200);
      expect(page.headers.get("set-cookie")).toBeNull();
    }

    const human = await confirm(link);
    expect(human.status).toBe(302);
    expect(new URL(human.headers.get("location")!).pathname).toBe("/dashboard");
    const cookie = human.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("better-auth.session_token=");
    const dashboard = await SELF.fetch("https://example.com/login", {
      redirect: "manual", headers: { Cookie: cookie.split(";")[0] },
    });
    expect(dashboard.headers.get("location")).toBe("/dashboard");

    const again = await confirm(link);
    expect(new URL(again.headers.get("location")!).pathname).toBe("/login");
    expect(errorOf(again)).toBe("INVALID_TOKEN");
    expect(again.headers.get("set-cookie")).toBeNull();
  });

  it("starší odkaz přímo na ověření jen přesměruje na mezistránku", async () => {
    const link = await requestMagicLink(uniqueEmail("old"));
    const old = link.replace("/login/potvrdit", "/api/auth/magic-link/verify");
    const res = await SELF.fetch(old, { redirect: "manual" });
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get("location")!, old).href).toBe(link);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect((await confirm(link)).headers.get("set-cookie")).toContain("session_token=");
  });

  it("token vydaný před přechodem na Better Auth 1.7 skončí srozumitelnou chybou", async () => {
    const link = await requestMagicLink(uniqueEmail("before"));
    const token = new URL(link).searchParams.get("token")!;
    await env.DB.prepare("UPDATE verification SET identifier = ? WHERE identifier = ?")
      .bind(token, `magic-link:${token}`).run();
    expect(errorOf(await confirm(link))).toBe("INVALID_TOKEN");
  });

  it("prošlý token nepřihlásí", async () => {
    const link = await requestMagicLink(uniqueEmail("expired"));
    const token = new URL(link).searchParams.get("token")!;
    await env.DB.prepare("UPDATE verification SET expiresAt = ? WHERE identifier = ?")
      .bind(Math.floor(Date.now() / 1000) - 60, `magic-link:${token}`).run();
    const res = await confirm(link);
    expect(errorOf(res)).toBe("INVALID_TOKEN");
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});

describe("/login/potvrdit — mezistránka", () => {
  it("escapuje parametry, nenačítá skripty a neukládá se", async () => {
    const params = new URLSearchParams({ token: '"><script>alert(1)</script>', callbackURL: "/dashboard", jine: "zahodit" });
    const res = await SELF.fetch(`https://example.com/login/potvrdit?${params}`);
    const html = await res.text();
    expect(html).toContain("Potvrdit přihlášení");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("zahodit");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("referrer-policy")).toBe("same-origin");
  });

  it("bez tokenu vrátí na přihlášení", async () => {
    const page = await SELF.fetch("https://example.com/login/potvrdit", { redirect: "manual" });
    expect(errorOf(page)).toBe("INVALID_TOKEN");
    expect(errorOf(await confirm("https://example.com/?callbackURL=/"))).toBe("INVALID_TOKEN");
  });

  it("odeslání z cizí stránky token nespotřebuje", async () => {
    const link = await requestMagicLink(uniqueEmail("cross"));
    const res = await confirm(link, { "Sec-Fetch-Site": "cross-site" });
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(new URL(res.headers.get("location")!, link).pathname).toBe("/login");
    expect((await confirm(link)).headers.get("set-cookie")).toContain("session_token=");
  });

  it("nepřesměruje na cizí doménu ani nespotřebuje token", async () => {
    const link = await requestMagicLink(uniqueEmail("open-redirect"));
    const evil = new URL(link);
    evil.searchParams.set("callbackURL", "https://evil.example/x");
    const res = await confirm(evil.href);
    expect(res.headers.get("location")).toBe("/login?error=FAILED");
    expect((await confirm(link)).headers.get("set-cookie")).toContain("session_token=");
  });
});

describe("omezení počtu pokusů v KV", () => {
  it("po vyčerpání limitu odmítne jen daný klíč a řekne, kdy to zkusit znovu", async () => {
    const limit = kvRateLimit(env.KV);
    const rule = { window: 60, max: 2 };
    const seen = [];
    for (let i = 0; i < 3; i++) seen.push((await limit.consume("a|/x", rule)).allowed);
    expect(seen).toEqual([true, true, false]);
    expect((await limit.consume("a|/x", rule)).retryAfter).toBeGreaterThan(0);
    expect((await limit.consume("b|/x", rule)).allowed).toBe(true);
    await env.KV.put("a|/x", JSON.stringify({ count: 2, lastRequest: Date.now() - 61_000 }));
    expect((await limit.consume("a|/x", rule)).allowed).toBe(true);
  });

  it("IP bere z cf-connecting-ip, jinak by všichni sdíleli jeden limit", async () => {
    const auth = createAuth(env as never, { waitUntil: () => {} });
    expect(auth.options.advanced?.ipAddress?.ipAddressHeaders).toEqual(["cf-connecting-ip"]);
  });
});

describe("POST /login/send — víc lidí za jednou adresou", () => {
  it("odešle odkaz i šestému člověku během minuty", async () => {
    for (let i = 0; i < 6; i++) await requestMagicLink(uniqueEmail(`skoleni-${i}`));
  });
});

describe("GET /login — překlad chybových kódů magic linku", () => {
  const cases: [string, string][] = [
    ["EXPIRED_TOKEN", "Platnost odkazu vypršela"],
    ["ATTEMPTS_EXCEEDED", "Tento odkaz už byl použit"],
    ["INVALID_TOKEN", "Odkaz je neplatný"],
  ];

  for (const [code, expected] of cases) {
    it(`zobrazí českou hlášku pro ${code}`, async () => {
      const res = await SELF.fetch(`https://example.com/login?error=${code}`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain(expected);
    });
  }

  it("neznámý kód shodí na obecnou hlášku, nikdy nevypíše syrový kód", async () => {
    const res = await SELF.fetch("https://example.com/login?error=SOMETHING_NEW");
    const html = await res.text();
    expect(html).toContain("Přihlášení odkazem se nezdařilo");
    expect(html).not.toContain("SOMETHING_NEW");
  });

  it("bez parametru error nezobrazí žádnou chybu", async () => {
    const res = await SELF.fetch("https://example.com/login");
    const html = await res.text();
    expect(html).not.toContain("Nechte si prosím poslat nový");
  });
});
