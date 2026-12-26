---
type: tasks
title: Pořadí práce a rozsah změn
---

Změna chování začíná testem, který na původní verzi neprojde. Každý úkol
končí spuštěním kontrol z [testovací strategie](test-strategy.md). Přesné
pořadí sloučení a opakovaných kontrol určuje [postup vydání](rollout.md).

## První PR · Bun a obrazy

- [x] T1 Převést pracovní prostor a samostatnou CRM šablonu na Bun. Otestovat úplnost výběru balíčků, běh testů na Node.js, uzamčení verzí, nezávislost CRM a validaci externích projektů. Upravit `package.json`, `bun.lock`, `bunfig.toml`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `connectors/abra-flexi/package.json`, `templates/typescript-crm/`, `scripts/`, `.github/workflows/` a `.gitignore` (AC-1.1 až AC-1.4). – evidence: `scripts/workspace.test.mjs`, `scripts/validate-external-server.test.mjs`, `actionlint`, kontroly podle [strategie](test-strategy.md) s PostgreSQL.
- [x] T2 Otestovat přenositelnost na malé sadě propojených balíčků a skutečném konektoru. Opravit seznamy souborů v `packages/runtime/package.json` a `packages/bundle/package.json`. Vybrat produkční závislosti a použít je při sestavení všech obrazů. Sjednotit verzi Bunu v `scripts/`, `Dockerfile.connector`, `Dockerfile.catalog`, `Dockerfile.bundle`, `templates/typescript-crm/Dockerfile`, `.dockerignore`, `package.json` a případně `bun.lock` (AC-2.1, AC-1.4). – evidence: `scripts/package-production.test.mjs`, spuštění ByzData v Dockeru, přesun sedmi balíčků a zkouška přerušení Togglu, kontroly podle [strategie](test-strategy.md).
- [x] T3 Doplnit kontrolu inventáře a spuštění každého obrazu v CI včetně všech cest OAuth. Přidat místní příkaz pro úplnou sadu včetně oddělených testovacích služeb, úklidu a kontroly chybějící cesty. Soubory `scripts/`, `fixtures/`, `package.json`, `.github/workflows/ci.yml`, `packages/runtime/__tests__/` (AC-2.2, AC-2.3). – evidence: `scripts/image-coverage.test.mjs`, `bun run check:images` v samostatné kopii, zkouška přerušení po spuštění testovacích služeb, `actionlint`, kontroly podle [strategie](test-strategy.md).
- [x] T4 Přepsat pracovní příkazy a popsat testování v `README.md`, `docs/contributing.md`, `docs/runtime.md`, `docs/bundle.md`, `docs/releasing.md`, `connectors/*/README.md`, `connectors/postgres/__tests__/integration/real-database.helpers.ts` (jen komentáře), `templates/`, `skills/` a synchronizovaných `plugin/skills/`. Zachovat historický záznam o vzniku testovacích dat Googlu. Ověřit postup z čisté kopie a v samostatné CRM šabloně (AC-1.3, AC-1.4, AC-2.3). – evidence: kontroly podle [strategie](test-strategy.md), dvě instalace a kontroly v čisté kopii, `bun run plugin:check`, `bun run check:images` a samostatná kontrola CRM včetně `check:file-secret`.

- [x] F1 Doplnit v `LICENSES.md` původ přiložené licence a při chybě v `scripts/test-containers.py` zobrazit i diagnostiku serveru ze stderr. V `scripts/` ověřit odlišení diagnostiky a čistého výstupu stdio na syntetické ukázce (AC-2.1, AC-2.3). – evidence: shoda s licencí autora, čtyři syntetické zkoušky, skutečný kontejner s výstupem do obou proudů, kontroly podle [strategie](test-strategy.md), `bun run check:images`.

Po T4 a F1 samostatně zkontrolovat, ověřit a sloučit první PR podle [kroku 1](rollout.md#1-bun-a-obrazy).
Pokračovat nad jeho výsledkem na hlavní větvi.

## Druhý PR · Konektory

T5 až T7 zahrnují vždy balíček, jednotkové testy, skutečného klienta obou
transportů s náhradou na hranici poskytovatele, registraci a návod.
Pro každý z těchto úkolů jsou společné soubory `tsconfig.json`, `bun.lock`,
`packages/runtime/__tests__/`, `fixtures/`, `scripts/`, `.github/workflows/ci.yml`,
`README.md` a `docs/releasing.md`. Mění se pouze záznamy daného konektoru.

- [x] T5 Otestovat a implementovat `connectors/fio/` včetně přesných částek, bezpečného čtení obou výpisů, omezení frekvence, oddělení účtů a bezpečných chyb. Doplnit uvedené společné soubory, `packages/provider-json/` a `LICENSES.md` podle D21. V `packages/catalog/__tests__/catalog.test.ts` ověřit celý vzor podle D23. Po kontrole S3 opravit měření intervalu podle D24 (S3, S6). – evidence: `connectors/fio/__tests__/`, `packages/provider-json/__tests__/reader.test.ts`, `scripts/catalog-manifest.test.mjs`, deset volání MCP na místní službu přes TLS, zkouška časové hranice po pěti sekundách čekání na odpověď, kontroly podle [strategie](test-strategy.md).
- [x] T6 Otestovat a implementovat `connectors/cnb/` včetně pracovního dne, svátku, víkendu, násobků a desetinného přepočtu. Doplnit uvedené společné soubory (S4, S6). – evidence: `connectors/cnb/__tests__/`. U pěti skutečných odpovědí souhlasilo 1 240 přepočtů s výsledkem `Decimal` v Pythonu. Prošlo 16 volání MCP přes místní TLS, čtyři veřejné dotazy, kontroly podle [strategie](test-strategy.md) a `actionlint`.
- [x] T7 Otestovat a implementovat `connectors/vies/` včetně chyb registru vrácených při úspěšném HTTP. Doplnit uvedené společné soubory (S5, S6). Po kontrole S6 opravit čtení rozporných odpovědí v `packages/provider-json/` a `connectors/{vies,cnb,fio}/` včetně testů (AC-5.2, AC-3.2, AC-4.2). – evidence: `connectors/{vies,cnb,fio}/__tests__/server.test.ts`, 194 testů a samostatná kontrola 3 061 vstupů. Celkem 66 dotazů bez sítě pokrylo všech 28 kódů zemí a 13 odpovědí testovací služby. Prošlo 25 volání VIES přes místní TLS, čtyři veřejné zkoušky na umělých datech, kontroly podle [strategie](test-strategy.md) a `actionlint`.

Před T8 ověřit výchozí větev i revizi Gateway podle [D8](decisions.md#d8--samostatný-pr-nad-větví-s-bunem).

- [x] T8 Přenést chybějící chování i testy do `connectors/toggl/`, `connectors/byzdata/`, `connectors/merk/` a `connectors/fakturoid/`. U změn chování aktualizovat nezávislé verze, `fixtures/`, `bun.lock` a příslušné návody. Zachovat verze parseru podle D19 v `package.json`, `patches/` a `scripts/workspace.test.mjs`. Ověřit rozdíly oproti oběma výchozím verzím (AC-7.1, AC-7.2). – evidence: `connectors/toggl/__tests__/weekly.test.ts`, `connectors/byzdata/__tests__/justice.test.ts`, `connectors/merk/__tests__/mock-dns.ts`, `connectors/fakturoid/__tests__/deadline.test.ts`, shoda 17 požadavků a 13 výsledků po přesunu v Node.js i Bunu, kontroly podle [strategie](test-strategy.md).
- [x] F2 Zachovat pravidla hostitele podle D25. Doplnit volitelné předání funkce v `packages/kit/src/abstractions/McpServer.ts`, `packages/kit/src/utils/call-context.ts` a `packages/kit/src/utils/ssrf.ts`. Ověřit vnořené časové limity, zrušení a souběh s běžným voláním v `packages/kit/__tests__/`. Aktualizovat `packages/kit/package.json` a `bun.lock` (AC-8.2). – evidence: `packages/kit/__tests__/unit/host-fetch.test.ts`, 125 testů kitu, zkouška čtyř přenesených konektorů s funkcí hostitele v Node.js i Bunu, kontroly podle [strategie](test-strategy.md).
- [x] T9 Doplnit balení pro přímý import podle D18 a D29. Prověřit přenesený výstup, načtení podle D15 a rozhraní všech sedmi balíčků přes `scripts/`, `package.json`, `packages/runtime/__tests__/`, `connectors/abra-flexi/__tests__/`, `connectors/gemini-deep-research/__tests__/` a `connectors/postgres/__tests__/`. Zachovat povinné testy PostgreSQL podle D26. Popsat použití a záměrné rozdíly v `docs/architecture.md` a `connectors/*/README.md`. Po kontrole S6 zajistit přerušitelné zpracování odpovědi v `packages/provider-json/` a `connectors/{fio,cnb,vies}/` podle D30 a D31 a otestovat tři sestavené balíčky po přesunu v `scripts/`. Spustit kontrolu všech 15 obrazů konektorů (AC-7.3, S6, AC-8.3). – evidence: `scripts/package-production.test.mjs`, `packages/provider-json/__tests__/worker.test.ts`, zpřístupnění 148 nástrojů po přesunu, 82 testů s PostgreSQL, zkouška časového limitu po dočtení těla, 53 spojení s obrazy, kontroly podle [strategie](test-strategy.md).

## Navazující změna · Gateway

T10 až T12 ověřují převzetí knihoven na straně hostitele. Veřejné vstupy
popisují `docs/architecture.md` a `scripts/connector-contracts.json`.
Testy používají umělé údaje. [Výsledky](log.md) platí pro místní archiv.

- [x] T10 Ověřit původ a úplnost knihoven v obou edicích včetně licencí a seznamu závislostí (AC-8.1). – evidence: dvě shodná sestavení z místního archivu a tři odmítnuté poškozené archivy. Po F6 prošla i kontrola převzatých verzí.
- [x] T11 Porovnat původní i nové knihovny, registraci, oprávnění a životní cyklus připojení. Ověřit zrušení se dvěma kopiemi kitu podle D15 a D25 (AC-8.2, AC-7.3). – evidence: Přes tři rozhraní v Node.js i Bunu prošlo 84 volání. Při přechodu a návratu zůstala zachována práva i vazby na profily.
- [x] T12 Po porovnání odstranit kopie a související závislosti. Ověřit čisté sestavení obou edic, návody, registraci a zákaz návratu kopií (S8). – evidence: [přechod a návrat](log.md) s 20 připojeními, 20 odmítnutých změn a kontrola katalogu. Stejné dva testy prohlížeče selhaly i před změnou.

Po T12 následuje nezávislá kontrola a doručení podle [kroků 2 a 3](rollout.md#2-finanční-konektory).
Do veřejného repozitáře nepatří interní kód ani údaje o neveřejných větvích.

## Opravy po závěrečné kontrole

- [x] F3 Omezit počet rozpracovaných požadavků podle D38 už před odesláním. Ověřit pomalé hlavičky, pomalá těla, plnou frontu, zrušení a opětovné využití uvolněné kapacity. Upravit `packages/provider-json/`, `connectors/{fio,cnb,vies}/src/server.ts`, jejich testy a návody a `scripts/package-production.test.mjs` (AC-3.3, AC-5.2, AC-6.1). – evidence: `connectors/fio/__tests__/server.test.ts` ověřuje pomalé čtení s různými tokeny a přednost ochranné lhůty. `scripts/package-production.test.mjs` ověřuje plnou frontu i její uvolnění po přesunu knihoven. Před změnou i po ní proběhly dvě nezávislé série po 13 voláních. Po opravě prošla zkouška zrušení při plné frontě i kontroly podle [strategie](test-strategy.md).
- [x] F4 Opravit pokyny po změně výpisu a při překročení limitu, vysvětlit použití kurzů a sjednotit schémata VIES se skutečně přijímanými vstupy. Ověřit chování skutečného klienta a nové načtení výpisu podle D39. Soubory `connectors/{fio,cnb,vies}/src/`, `connectors/{fio,cnb,vies}/__tests__/` a `connectors/fio/README.md` (AC-3.2, AC-3.3, AC-4.1, AC-4.2, AC-5.1, AC-6.2). – evidence: `connectors/fio/__tests__/server.test.ts` ověřuje nové načtení 101 pohybů oběma nástroji i pokyny pro příliš velký výpis. Prošly také `connectors/{cnb,vies}/__tests__/transport.test.ts` a kontroly podle [strategie](test-strategy.md).
- [x] F5 Doplnit spustitelný příklad a odlišit způsoby předání tokenu v `connectors/fio/README.md`. Opravit popis týdenního výkazu v `connectors/toggl/`, příslušný otisk v `scripts/connector-contracts.json` a návody `connectors/{abra-flexi,postgres}/README.md`. Před prvním příkazem v `README.md` a `docs/contributing.md` upozornit na výběr testovací databáze. Ověřit oba příklady bez účtu, rozsah změny rozhraní a bezpečný výběr testovací databáze (AC-6.3, AC-7.1, AC-7.3, AC-8.3). – evidence: oba dotazy z návodu Fio bez sítě, obě nabídky katalogu, porovnání 148 definic a sedmi sad metadat po přesunu, čtyři režimy testování PostgreSQL a kontroly podle [strategie](test-strategy.md).
- [x] F6 Ověřit na hostiteli samostatné spuštění testů po čisté instalaci i aktualizaci. Zahrnout `bun.lock` a `package.json` z ověřené revize do kontrol podle D40 a D44. Prověřit návody i databázové testy (AC-7.3, AC-8.1, AC-8.2, AC-8.3). – evidence: [výsledky F6](log.md), dvakrát 495 testů, všech 82 převzatých verzí, pět příkazů z návodu a 309 testů PostgreSQL. Obě edice zachovaly 148 definic nástrojů.
- [~] F7 Oddělit veřejný záznam v `docs/plans/2026-12-26-bun-finance/` od interních podkladů podle D41. Ověřit každý zveřejňovaný commit, shodu zdrojů a platnost schválení. Zopakovat kontroly obou repozitářů na výsledných zdrojích (S1 až S8).
