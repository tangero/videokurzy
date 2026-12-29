# Gotchas — videokurzy

## Identity & multi-email

- **`verifiedAt: new Date(0)` sentinel** in `src/lib/user-emails.ts` represents
  "not yet verified" because `user_emails.verifiedAt` is NOT NULL. Future
  refactor: nullable `verifiedAt` or separate `verified: boolean` column.

- **`addUserEmail` error differentiation** (resolved 2026-04-19): duplicate
  email returns "Tento e-mail už na účtu máte" when it belongs to the same
  user, generic "E-mail nelze přidat" otherwise. Do not change to leak
  cross-account existence even for DX debugging.

- **`promotePrimary` / `removeUserEmail` read-then-write race:** application
  reads rows, then writes. Partial unique index
  `user_emails_one_primary_per_user` (migration 0005) prevents dual-primary
  corruption at DB level. No additional safeguard needed for single-user
  self-service flows.

## Magic link: odkaz vede na mezistránku (skenery pošty)

Odkaz z e-mailu často otevře dřív než člověk automat: Microsoft Defender Safe
Links, antiviry (ESET, Avast, Bitdefender) nebo náhled poštovního klienta.
Better Auth token při otevření verify URL spotřebuje a od 1.6.11 platí jen
jednou, `allowedAttempts` už nic nedělá. Uživatel by skončil na `/login`
(nahlášeno zákazníkem 2026-08-19).

Odkaz proto vede na `/login/potvrdit`. GET jen zobrazí tlačítko, token spotřebuje
až POST. Přímý GET na `/api/auth/magic-link/verify` na mezistránku přesměruje.

- Mezistránka má v adrese token: nesmí na ni htmx, měření ani pixely
  (`noScripts` v `Layout`, výjimka v `src/index.tsx`).
- `Referrer-Policy` je `strict-origin`: `same-origin` by token poslal v `Referer`
  našim dalším stránkám a jejich pixelům, s `no-referrer` by formulář poslal
  `Origin: null` a kontrola původu by ho odmítla.
- POST přijme jen formulář z vlastní adresy (`isOwnForm`), jinak by cizí stránka
  mohla návštěvníka přihlásit do svého účtu.
- `/login/send` posílá `errorCallbackURL: "/login"`, jinak se `?error=` cestou
  přes `/dashboard` ztratí. GET `/login` kódy překládá, syrový kód nevypisuje.

### Testy: přesměrování není chyba

Better Auth přesměrovává výjimkou `APIError` se stavem `FOUND`, i při úspěchu.
Sám ji zachytí, Vitest ji ale hlásí jako neošetřenou. `vitest.config.ts` proto
ignoruje přesně tuto výjimku a napodobený výpadek Resendu, všechny ostatní běh
dál shodí.

## Better Auth 1.7: na co si dát pozor

- **Omezení pokusů** je potřeba zapnout (`rateLimit.enabled`): výchozí stav závisí
  na `NODE_ENV`, které knihovna ve Workeru nevidí. Bez známé IP sdílejí všichni jeden limit. IP se bere
  z `cf-connecting-ip`. Interní volání dělej přes `auth.api.*`, ne přes
  `auth.handler()` s požadavkem bez hlaviček.
- **Limit v KV je přibližný** (jeden zápis za vteřinu na klíč, čtení až minutu staré).
  Přesný by chtěl Durable Object. `/api/auth/get-session` nikdo přes HTTP nevolá:
  kurzy čtou session přes `auth.api`, vibecoding.cz přes `/internal/auth/me`.
- **Token** je v tabulce `verification` pod klíčem `magic-link:<token>`
  (`magicLinkIdentifier`). Používá ho předběžná kontrola v `src/routes/internal.tsx`.
- **Schéma:** knihovna při startu ověří sloupce v `src/db/auth-schema.ts`. Chybějící
  sloupec znamená 500 na každé stránce, i když se funkce nepoužívá.

## OIDC provider prototype (removed 2026-11-04)

The current `better-auth/plugins/oidc-provider` plugin is deprecated and
expects Better Auth OAuth provider tables such as `oauthApplication`,
`oauthAccessToken`, and `oauthConsent`. Our historical `oidc_client` table is
not consumed by that plugin. Discovery metadata works, but external OIDC
client onboarding is not production-ready until the auth module is migrated to
the current Better Auth OAuth provider plugin and matching schema.
