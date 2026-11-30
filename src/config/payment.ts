// Konfigurace plateb — Stripe a FIO Bank
// Zdroj FIO účtu: Patrick Zandl, FIO podnikatelský účet 2403461724/2010

/** IBAN FIO účtu (podnikatelský) */
export const PAYMENT_IBAN = "CZ9720100000002403461724";

/** Číslo účtu pro zobrazení */
export const PAYMENT_ACCOUNT = "2403461724/2010";

/** BIC / SWIFT kód */
export const PAYMENT_BIC = "FIOBCZPP";

/** Název příjemce (zobrazí se na QR platbě a v SPAYD) */
export const PAYMENT_RECIPIENT = "Patrick Zandl";

/** B2C částka v CZK */
export const PRICE_INDIVIDUAL = 2000;

/** B2B částka v CZK */
export const PRICE_ORGANIZATION = 15000;

/** Doba přístupu v dnech (1 rok) */
export const ACCESS_DURATION_DAYS = 365;

/** VS prefix pro videokurzy objednávky (odlišuje od donations `11` a workshops `22`) */
export const FIO_VS_PREFIX = "33";

// ─── Creditas Bank ───────────────────────────────────────────────
// Druhá banka pro příchozí převody. Páruje se stejným způsobem jako FIO
// (VS + přesná částka), liší se jen API a prefixem VS.

/** IBAN Creditas účtu (zobrazuje se na QR platbě a v SPAYD). Odvozeno z 101014591/2250. */
export const CREDITAS_PAYMENT_IBAN = "CZ4322500000000101014591";

/** Číslo Creditas účtu pro zobrazení. */
export const CREDITAS_PAYMENT_ACCOUNT = "101014591/2250";

/** BIC / SWIFT kód Creditas */
export const CREDITAS_PAYMENT_BIC = "CTASCZ22";

/**
 * VS prefix pro Creditas objednávky — odlišuje od FIO (`33`), donations (`11`)
 * a workshops (`22`), ať jdou platby v datech jednoznačně přiřadit k bance.
 */
export const CREDITAS_VS_PREFIX = "34";

/**
 * VS prefix pro nákup přístupu k jednomu videu (lesson_purchase). Platí se jen
 * kartou, VS tedy neslouží k párování, ale k rozpoznání tržby z videa na faktuře
 * a ve výpisu Stripe (odlišuje od `33`/`34` předplatného, `11` darů a `22` workshopů).
 */
export const LESSON_VS_PREFIX = "35";

/** Výchozí doba přístupu k jednomu zakoupenému videu ve dnech. */
export const LESSON_ACCESS_DAYS = 120;

/** Kolik dní před koncem přístupu k videu poslat připomínku s nabídkou předplatného. */
export const LESSON_EXPIRY_REMINDER_DAYS = 7;

/** Base URL Creditas API (OAM v1). */
export const CREDITAS_API_BASE_URL = "https://api.creditas.cz/oam/v1";

/** Kolik transakcí načíst na stránku při dotazu na Creditas (jedna stránka stačí). */
export const CREDITAS_PAGE_ITEM_COUNT = 200;

/**
 * Která banka přijímá NOVÉ převodové objednávky. Přepíná se přes site_config
 * klíč `active_bank` (hodnoty `fio` | `creditas`), s fallbackem sem.
 * Cron skenuje obě banky bez ohledu na toto nastavení, aby dosbíral staré pending.
 */
export const DEFAULT_ACTIVE_BANK: "fio" | "creditas" = "fio";

/** Banka pro převodové platby (`fio` | `creditas`). Stripe sem nepatří. */
export type TransferBank = "fio" | "creditas";

export interface BankDetails {
  iban: string;
  account: string;
  bic: string;
  bankName: string;
}

/** Bankovní údaje pro daný účet — pro zobrazení na platební stránce a ZD. */
export function bankDetails(bank: TransferBank): BankDetails {
  if (bank === "creditas") {
    return {
      iban: CREDITAS_PAYMENT_IBAN,
      account: CREDITAS_PAYMENT_ACCOUNT,
      bic: CREDITAS_PAYMENT_BIC,
      bankName: "Banka CREDITAS a.s.",
    };
  }
  return {
    iban: PAYMENT_IBAN,
    account: PAYMENT_ACCOUNT,
    bic: PAYMENT_BIC,
    bankName: "Fio banka, a.s.",
  };
}

/** Výchozí splatnost FIO objednávky ve dnech */
export const FIO_DEFAULT_DUE_DAYS = 7;

/** Prodloužená splatnost FIO objednávky (pro firemní zpracování) ve dnech */
export const FIO_EXTENDED_DUE_DAYS = 21;

/** FIO API rate limit v ms (30s limit + 5s buffer) */
export const FIO_RATE_LIMIT_MS = 35000;

/** Kolik dní zpět hledat transakce ve FIO API (pokrývá prodlouženou splatnost + margin) */
export const FIO_LOOKBACK_DAYS = 28;

/** Renewal reminder offsets ve dnech před expirací (3 týdny, 2 týdny, 1 týden, 1 den) */
export const FIO_RENEWAL_REMINDER_DAYS = [21, 14, 7, 1] as const;

/**
 * Payment reminder offsets ve dnech OD vytvoření pending FIO objednávky.
 * Den 2 = jemné připomenutí, den 5 = poslední urgence před auto-stornem v den 7.
 */
export const FIO_PAYMENT_REMINDER_DAYS = [2, 5] as const;

/** Prefix pro číslo zálohového dokladu (ZD-YYYY-NNN). */
export const PROFORMA_PREFIX = "ZD";

/**
 * Plátce DPH od 27. 11. 2026 (rozhodnutí Patricka 30. 11. 2026). Ceny v ceníku jsou
 * KONEČNÉ, včetně DPH. Rozhoduje den uskutečnění zdanitelného plnění (u nás den
 * zaplacení): platba před tímto dnem se fakturuje bez DPH, od něj s 21 %.
 */
export const VAT_PAYER_SINCE = "2026-11-27";
export const VAT_RATE = 21;

/** Režim DPH faktury podle DUZP (`YYYY-MM-DD`). Částka je vždy konečná cena (s DPH). */
export function vatForDate(taxableOn: string): { vatPriceMode: "with_vat" | "without_vat"; vatRate: number } {
  return taxableOn >= VAT_PAYER_SINCE
    ? { vatPriceMode: "with_vat", vatRate: VAT_RATE }
    : { vatPriceMode: "without_vat", vatRate: 0 };
}

/** Rozpad konečné ceny s DPH na základ a daň (zaokrouhleno na haléře). */
export function splitVat(gross: number, rate = VAT_RATE): { base: number; vat: number } {
  const base = Math.round((gross / (1 + rate / 100)) * 100) / 100;
  return { base, vat: Math.round((gross - base) * 100) / 100 };
}

/** Dodavatel — pro zálohový doklad. (Fakturoid si svého dodavatele drží sám.) */
export const SUPPLIER = {
  name: "Patrick Zandl",
  ico: "43943420",
  dic: "CZ7408269913",
  email: "patrick@zandl.cz",
  address: "U Přelízky 1126/6",
  city: "Brandýs nad Labem-Stará Boleslav",
  zip: "250 01",
  country: "Česká republika",
  bankAccount: PAYMENT_ACCOUNT,
  bankName: "Fio banka, a.s.",
} as const;
