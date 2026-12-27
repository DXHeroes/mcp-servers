---
type: stories
title: Co musí fungovat
---

Zaškrtnutí označuje ověření při vývoji. [Doručení](rollout.md) má vlastní
podmínky. Cesty k souborům vycházejí z kořene mcp-servers.

## S1 · Vývoj a vydávání přes Bun

Jako vývojář chci nainstalovat závislosti a spustit kontroly stejnými příkazy lokálně i v CI.

- [x] AC-1.1 Čistá instalace přes připnutý Bun 1.5.0 s `--frozen-lockfile` nemění Git. Původních 18 pracovních balíčků, čtyři vynucené verze a samostatnost šablony CRM zůstanou zachované. Každý další balíček se dostane do stejných kontrol. – evidence: `scripts/workspace.test.mjs` (Bun selects all projects including OAuth and excludes standalone CRM). Dvě čisté instalace nezměnily stav Gitu.
- [x] AC-1.2 `bun run check` sestaví balíčky před testy, ověří každý projekt včetně jeho testovacích typů a spustí všechny dosavadní kontroly včetně sériových testů ve Vitestu. Node.js 22 zůstane prostředím pro běh. Testy v Node.js zůstanou zachované. – evidence: `scripts/workspace.test.mjs` (Vitest workers actually execute in Node 22; runs scripts serially with Node 22 and stops at first failure). Původních 18 projektů doplnily čtyři nové.
- [x] AC-1.3 Samostatná kopie CRM šablony má vlastní `bun.lock`, projde instalací bez instalačních skriptů, testem, sestavením a kontrolou Dockeru včetně čtení tajného údaje ze souboru. Validátor rozpozná odpovídající uzamčené verze i u stávajících externích projektů s npm a odmítne chybějící nebo rozporné soubory. – evidence: `scripts/check-template.mjs`, `scripts/validate-external-server.test.mjs` a `bun run check:file-secret` v samostatné kopii. Validátor kontroluje volbu souboru, skutečnou instalaci ověřuje test šablony.
- [x] AC-1.4 Aktivní návody, šablony, plugin, CI a vydávací postupy používají Bun. Odpadnou původní soubory pnpm a instalační kroky npm v CRM. Zůstanou připnuté akce, nezávislé verze, kontroly obou architektur a bezpečnostní podmínky vydání. – evidence: `scripts/workspace.test.mjs` (all workflows install pinned Bun and keep Node 22), `bun run plugin:check`, `bun run check:release-assets` a `actionlint`.

## S2 · Přenositelné obrazy

Jako správce chci mít důkaz, že sestavený obraz obslouží skutečného klienta MCP.

- [x] AC-2.1 Sestavení přenese jen nutné produkční závislosti, sestavené soubory, potřebná schémata, data a licence. Odkazy zůstanou uvnitř výstupu i po přesunu. Chybějící povinná závislost zastaví sestavení. Finální obrazy mcp-servers běží bez práv roota na Node.js, bez Bunu, instalace za běhu či připojeného checkoutu. – evidence: `scripts/package-production.test.mjs` (preserves isolated versions, cycles, peers and installed optionals after relocation; all build stages pin Bun and runtime stages stay on Node). Přesun sedmi balíčků a zkouška práv podle D16.
- [x] AC-2.2 CI i místní příkaz spustí každý sestavený obraz konektoru. Na každé cestě HTTP ověří zdraví, autorizaci, navázání MCP, obě podporované verze protokolu, přesný seznam názvů nástrojů a odmítnutí neznámého nástroje. U podporovaných serverů ověří i stdio. Zahrnou i služby s osobním OAuth. – evidence: `.github/workflows/ci.yml`, `scripts/container-smoke.mjs` a `scripts/test-containers.py`. [CI prvního PR](https://github.com/DXHeroes/mcp-servers/actions/runs/51960261530) ověřilo 44 spojení, místní běh druhého PR 53. CI druhého PR zbývá ověřit.
- [x] AC-2.3 Vynechaný obraz, cesta, prázdná sada nástrojů nebo záměna služby způsobí selhání. CI používá syntetické přístupy a zachová testy skutečného dotazu do dočasného PostgreSQL, místní TLS služby pro Toggl, změny manifestu katalogu, společného obrazu a CRM. Po testech odstraní vlastní dočasné prostředky i při chybě. – evidence: `scripts/image-coverage.test.mjs` (matches every exported service and both protocols against built images), šest odmítnutých změn výsledků a přerušení `bun run check:images` po spuštění testovacích služeb.

## S3 · Fio banka

Jako účetní chci jedním dotazem zjistit pohyby a zůstatky za období nebo načíst očíslovaný výpis.

- [x] AC-3.1 Balíček `fio` nabízí jen `fio_get_period` pro platná data `from` a `to` včetně mezí a `fio_get_statement` pro `year` a kladné `id`. Použije pouze HTTPS GET na příslušné JSON rozhraní banky. Neplatný vstup, neznámý nástroj a chybějící či formálně chybný token nevyvolají požadavek. – evidence: `connectors/fio/src/query.ts` a `connectors/fio/__tests__/server.test.ts` (rejects invalid calls before allocating a slot). Kontrola obou cest GET bez živého účtu.
- [x] AC-3.2 Oba nástroje vrátí měnu, období, počáteční a konečný zůstatek, dostupnou identifikaci výpisu a volitelně pohyby. Správně zpracují záporné i nulové částky, časový posun, milisekundy, velká ID, úvodní nuly v symbolech, prázdný výpis i nepovinné sloupce. Poškozené povinné hodnoty nesmí změnit na nulu nebo vynechat. Výsledek přizná každé zkrácení a nabídne další pozici. – evidence: `connectors/fio/__tests__/server.test.ts` (restarts %s after a stale cursor in bank order; validates every movement even beyond the page or in a summary). Po změně výpisu prošlo čtení 101 pohybů po stránkách 100 a 1.
- [x] AC-3.3 Sdílený i osobní 64znakový token přijde výhradně z rozhraní pro přihlašovací údaje. V jednom procesu uplyne mezi požadavky na stejný token aspoň 30 sekund i při souběhu klientů a obou nástrojů. Předčasné volání vrátí dobu do dalšího pokusu. Jiný token není blokován. HTTP 409, 413 a 422 vedou ke třem různým doporučením. – evidence: `connectors/fio/__tests__/server.test.ts` (paces both tools and instances per token, including a failed send; handles HTTP %i without reading the error body or retrying). [Hranice prodlevy](log.md) po zpoždění hlaviček.
- [x] AC-3.4 Token, celá URL s tokenem ani surová chyba banky se neobjeví ve výsledku MCP, schématu, logu ani chybové zprávě, včetně odrazu tokenu bankou a přesměrování. Výpisy se neukládají. Žádné volání neposune zarážku ani nezadá platbu. – evidence: `connectors/fio/src/errors.ts`, `connectors/fio/__tests__/server.test.ts` (omits empty statement numbers but never drops a reflected token in a partial pair) a `connectors/fio/__tests__/transport.test.ts`. Oba výstupní proudy jsme ověřili při HTTP 307 a 422.

## S4 · Kurzy ČNB

Jako účetní chci vědět, ze kterého dne pochází použitý kurz a jak se přepočítala částka.

- [x] AC-4.1 `cnb_get_rates` vrátí denní kurzy, případně jedinou měnu. Rozlišuje požadovaný den a `validFor`, zachová `amount`, `rate` a kód měny. Bez data použije dnešek v časovém pásmu Prahy. Neznámá měna a chybějící kurz mají jasnou chybu. – evidence: `connectors/cnb/__tests__/server.test.ts` (defaults to Prague at %s; distinguishes no published rates from an unlisted currency) a veřejné dotazy na 1. a 5. ledna 2025.
- [x] AC-4.2 `cnb_convert_to_czk` dělí násobkem z odpovědi. Přesně zpracuje násobky 1, 100 a 1 000, desetinné, nulové a záporné částky a zaokrouhlí až výsledek na haléře podle D11. Vrátí použitý kurz a obě data. Nulový násobek ani nesourodá data nepřijme. – evidence: `connectors/cnb/__tests__/convert.test.ts` (converts %s at %s CZK per %i), `connectors/cnb/__tests__/server.test.ts` a [1 240 nezávislých přepočtů](log.md).

## S5 · Ověření DIČ ve VIES

Jako účetní chci odlišit neplatné DIČ od stavu, kdy registr nemohl odpovědět.

- [x] AC-5.1 `vies_check_vat` ověří právě jedno DIČ přes `check-vat-number` s odděleným `countryCode` a `vatNumber`. Zachová úvodní nuly, zkontroluje formát a shodu odpovědi s dotazem. Vrátí platnost, datum, případně skutečně dodané jméno, adresu a identifikátor; vynechá prázdná pole a `---`. – evidence: `connectors/vies/__tests__/server.test.ts` (posts only the normalized VAT number and country and preserves leading zeros) a `connectors/vies/__tests__/transport.test.ts` s kontrolou krajních mezer v obou polích.
- [x] AC-5.2 Pouze jednoznačné `valid: false` v úspěšné odpovědi znamená neplatnost. Chyby v těle při HTTP 200 včetně konfliktu s `valid`, neúplné odpovědi, výpadek členského státu, limit, timeout a HTTP chyba jsou chyby ověření. Volající se dozví, zda má dotaz opakovat. – evidence: `connectors/vies/__tests__/server.test.ts` (gives errors precedence over valid: %s; rejects malformed entries even after a blocking error). Ověřili jsme všech 13 uložených odpovědí i rozporná pole.

## S6 · Stejné rozhraní v klientovi, katalogu a Dockeru

Jako správce chci připojit nový server stejným postupem jako stávající konektory.

- [x] AC-6.1 Všechny tři servery ověřují vstupy, nástroje označí jako čtecí a používají pevné adresy bez přesměrování. Omezí velikost odpovědi poskytovatele i výsledku nástroje. Na celé volání včetně načtení těla mají nejvýše 20 sekund. Zrušení, nesprávný formát a příliš velké odpovědi skončí bezpečnou chybou. – evidence: `packages/provider-json/__tests__/worker.test.ts` (interrupts active work and removes queued work before a slot opens), `connectors/{fio,cnb,vies}/__tests__/server.test.ts` a `scripts/package-production.test.mjs` (relocated finance connectors share capacity across workers and stalled headers).
- [x] AC-6.2 Přes skutečný MCP klient v HTTP i stdio projde úspěšná a chybová cesta každého nového nástroje na umělých datech. HTTP dál vyžaduje token služby. Osobní režim Fio nikdy nepoužije sdílený token jako náhradu. ČNB a VIES nevyžadují přístupový údaj poskytovatele. – evidence: `connectors/{fio,cnb,vies}/__tests__/transport.test.ts` (isolates personal and shared Fio credentials over HTTP (%s); requires only service authorization over HTTP (%s)). [56 volání](log.md) přes obě verze HTTP a stdio.
- [x] AC-6.3 Inventář, sestavení, verze, příklady katalogu, výběr cíle vydání a testy obrazů obsahují `fio`, `cnb`, `vies`. Katalog nabízí pouze výslovně nastavené adresy. Dokumentace obsahuje příklady, omezení, přístupová práva a rozsah testů. Příklady jsou spustitelné lokálně bez publikace obrazů. – evidence: `scripts/catalog-manifest.test.mjs` (an empty deployment does not advertise any connectors), osm výběrů služeb, tři platné a tři neplatné verze pro vydání. Příklady z `connectors/{fio,cnb,vies}/README.md` prošly bez účtu.

## S7 · Jediná sada konektorů

Jako uživatel stávajícího konektoru chci po přesunu dál pracovat se stejnými nástroji a výsledky.

- [x] AC-7.1 Týdenní report Togglu zachová `seconds` a doplní `days` s daty jen při přesné shodě délky a platném rozsahu. Pokryje změnu času a roku, neplatná data a výstup s více řádky. Zůstanou stávající pravidla zkracování výsledků. – evidence: `connectors/toggl/__tests__/weekly.test.ts` (labels only matching rows through the weekly tool after credential and alias cleanup), `connectors/toggl/__tests__/client.payload-compaction.test.ts` a devět výkazů po přesunu.
- [x] AC-7.2 ByzData správně přečte HTML entity i tabulku bez `tbody` a ukončí zpracování příliš hluboké stránky chybou. Zachová tři zdroje. Testy klienta Merk obejdou skutečné DNS. Testy přístupu Fakturoidu zůstanou nezávislé na čase a pořadí. – evidence: `connectors/byzdata/__tests__/justice.test.ts` (reads document rows without an explicit tbody), `connectors/merk/__tests__/mock-dns.ts` a `connectors/fakturoid/__tests__/deadline.test.ts`. Tři pořadí testů bez skutečného DNS.
- [x] AC-7.3 Po přesunu výstupu lze všech sedm balíčků načíst, inicializovat a vypsat jejich nástroje, zdroje a prompty bez kontaktování poskytovatelů. S platně sestavenými testovacími přístupy musí souhlasit všech 148 očekávaných názvů po jednotlivých službách. Kontrola zachytí změny identifikátorů, popisů, vstupních schémat, označení zápisů a výchozích oprávnění. Záměrné rozdíly z podkladů mají test a popis dopadu. – evidence: `scripts/package-production.test.mjs` (library exposes the reviewed contracts after relocation; standalone exposes the reviewed contracts after relocation), `scripts/inspect-connectors.mjs` a `scripts/connector-contracts.json`. Porovnání 148 definic a sedmi sad metadat podle D14 a D40.

## S8 · Převzetí ze strany Gateway

Jako správce Gateway chci aktualizovat konektory změnou jedné ověřené revize a zachovat existující připojení.

- [x] AC-8.1 V samostatné větvi nad dohodnutou verzí s Bunem se čisté sestavení obejde bez sousedního checkoutu. Ověří původ před spuštěním externího kódu. Sestaví a zabalí právě sedm určených poskytovatelů v CE i EE, zachová licence a inventář závislostí. Běh nevyžaduje stažení kódu ani instalaci. Nesprávný součet, chybějící balíček a kolize ID zastaví sestavení nebo spuštění. – evidence: [Místní zkouška T10 a F6](log.md) v obou edicích ověřila původ, licence, úplnost a odmítnutí poškozených archivů. Zkouška se skutečným veřejným archivem zbývá po sloučení.
- [x] AC-8.2 Registrace a volání všech sedmi původních ID fungují se sdílenými, osobními a spravovanými připojeními, kde je daný režim podporován. Zůstanou vazby profilů, omezení nástrojů, oddělení uživatelů, předávání průběhu, rušení, uzavírání instancí, explicitní migrace a návrat. Start nezakládá ani nepřepisuje záznamy. – evidence: [Přechod a návrat](log.md) s 20 připojeními, obě verze MCP, shodná data a oprávnění. Opakování po F6 potvrdilo oddělení uživatelů i dvě původní chyby testů prohlížeče.
- [x] AC-8.3 Gateway už neobsahuje sedm implementací ani lokální balíčky, které je nahrazují. Aktivní návody, příkazy, závislosti, sestavení a testy odpovídají novému zdroji. CI odmítne místní kopii, neočekávané ID i chybějící registraci a zachová skutečný test PostgreSQL. Obecné adaptéry, testovací servery a stávající katalog zůstávají funkční. – evidence: [Zkoušky T12 a F6](log.md) odmítly 20 chybných změn. Prošlo pět příkazů z návodu, kontrola katalogu, 309 testů PostgreSQL i oba samostatné běhy po 495 testech.
