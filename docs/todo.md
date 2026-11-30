# Todo — videokurzy

## Kde jsme skončili

**2026-11-30** · session `9b23a447-5eca-4385-abf6-7df479a1fad6` · větev `docs/predavka-2026-11-30` @ `f0cc5fb` · prompty 16/16

**Na čem se dělalo:** Od 27. 11. 2026 je provozovatel plátcem DPH 21 %. Fakturace, doklady, ceník a obchodní podmínky na kurzy.vibecoding.cz jsou převedené na ceny včetně DPH (PR #71). Na vibecoding-site jsou opravené faktury za školení, cena školení je bez DPH (PR vibecoding-site #744). Vedle toho: oprava DLQ pádu `tools.week` u týdne bez vydání (PR #69) a podrobnější DLQ alert interních úloh (PR #70).

**Rozdělané:** V kódu nic, všechno je sloučené a nasazené. V pracovní kopii je necommitnutá změna v `src/lib/auth.ts`, kterou udělal uživatel (nikdy necommitovat). Nesledované jsou skilly v `.claude/skills/` a screenshoty `cenik-*.png`, `videa-*.png`. Tahle předávka je na větvi `docs/predavka-2026-11-30`, do `main` sloučená není.

**První krok příště:** Zeptat se Patricka, jestli už změnil cenu na 3 500 Kč v `/admin/settings` a jestli viděl první fakturu s DPH ve Fakturoidu (videokurzy i školení). Podle odpovědi odškrtnout položky v „Čeká na uživatele“.

**Důsledky dnešních rozhodnutí:**
- Ceny videokurzů jsou konečné vč. DPH. Faktura s DPH vzniká podle dne zaplacení (`vatForDate` v `src/config/payment.ts`). Pravidla jsou v CLAUDE.md, oddíl „DPH“.
- Stávající předplatitelé se obnovují za původní cenu, ze které se teď odvádí DPH (čistě asi 2 479 Kč z 3 000 Kč).
- Tržby v adminu, partnerské API a hodnota konverzí pro Metu jsou včetně DPH. Návratnost reklam proto vychází asi o 21 % lépe než čistý příjem (viz Nápady).
- Zahraniční firmy z EU dostávají zatím 21 % a řeší se ručně. Reverse charge se nedělá.

**Čeká na uživatele:**
- Změnit cenu osobního předplatného na 3 500 Kč vč. DPH v `/admin/settings` (30. 11. byla na webu ještě 3 000 Kč). Firemní licence zůstává (30 000 Kč).
- Zkontrolovat první fakturu s DPH ve Fakturoidu: řádek 21 %, základ, DUZP. U školení i DIČ odběratele z ARES (při výpadku ARES chybí).
- Přestavět týden Muse Code: `/admin/tools/muse-code?week=2026-w48` → „Postavit výběr znovu“.
- Schválené, ale nevyfakturované zakázky školení zadané jako konečná cena přepočítat na cenu bez DPH (÷ 1,21).

**Neověřeno:** Skutečnou fakturu s DPH (videokurzy ani školení) po nasazení nikdo neviděl, chování stojí na testech. Na produkci jsem neověřil, že se týden Muse Code w48 po opravě postaví. Myšlení, zkrácené výstupy nástrojů (79,5 kB) a výstup Codexu jsem při předávce četl jen zčásti.

## Úkoly

- **„vč. DPH“ u videí na titulní stránce** (`src/views/landing.tsx`): ceny videí ke koupi ukazují „koupit za 500 Kč“ a „500 Kč (předplatitelé zdarma)“ bez dovětku. Zákonu to nevadí, jde o sjednocení s ceníkem. Rozhodnutí Patricka 30. 11.: doplnit později.

## Otevřené otázky

- **Prodej spotřebitelům v jiných zemích EU (OSS):** po překročení ročního limitu 10 000 € se DPH platí podle země zákazníka. Chybí přehled, kolik se prodává mimo ČR (typicky SK). Zjistí se součtem tržeb podle země fakturační adresy, rozhodne Patrick s účetní.
- **Zahraniční firmy s DIČ (reverse charge):** zatím 21 % a ručně. Otevřené je, jestli a kdy to automatizovat (vies kontrola DIČ, 0 % „daň odvede zákazník“).

## Nápady (nerozhodnuto)

- Tržby v adminu a hodnota konverzí pro Metu počítat bez DPH, aby návratnost reklam odpovídala čistému příjmu. Upozornění padlo 30. 11. a nikdo na něj nereagoval.
