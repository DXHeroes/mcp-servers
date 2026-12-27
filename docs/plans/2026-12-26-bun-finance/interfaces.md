---
type: interfaces
title: Rozhraní pěti nástrojů a předání sedmi balíčků
---

## Společná pravidla

Nové balíčky mají ID `fio`, `cnb` a `vies`. Každý exportuje `mcpPackage`
podle `packages/kit/src/types/mcp-package.ts`, používá `runConnectorCli`
a nabízí `/mcp` a `--stdio`. Všechny nástroje mají `readOnlyHint: true`
a `destructiveHint: false`. Texty pro klienty jsou anglicky.

Úspěch obsahuje `structuredContent` a srozumitelný text se stejnými věcnými
údaji pro starší klienty. Chyba nástroje má `isError: true`, stálý kód,
bezpečný popis a informaci, zda a kdy lze volání opakovat. Chyby přístupu
k samotné službě MCP dál řeší `packages/runtime/src/auth.ts`. Neznámá
pole ani neplatné hodnoty nesmí vyvolat požadavek k poskytovateli.

Adresy služeb jsou pevné. Odmítneme přesměrování. Volání má společný
limit 20 sekund včetně čtení těla. Použijeme `withToolCallDeadline`,
`callSignal` a kontrolu po zpracování odpovědi. Každý požadavek smí
oslovit poskytovatele jednou. Při chybě nebo překročení limitu se čtení
ukončí. Limity pro rozbalené tělo jsou 16 MiB u Fia a 1 MiB u ČNB a VIES.
Výsledek nástroje má nejvýše 128 KiB včetně textu a strukturovaných dat.
Jde o limity konektorů. Velká odpověď není důkazem prázdného výsledku.

Jedna instance `provider-json` přijme nejvýše deset souběžných požadavků včetně
stahování. Při dvou běžících výpočtech může na zpracování čekat až osm
odpovědí. Další požadavek odmítneme před odesláním s `SERVICE_BUSY`
a doporučenou prodlevou podle D31 a D38. Do 20 sekund se počítá
stahování, čekání i výpočet.

Kalendářní data mají tvar `YYYY-MM-DD` a odpovídají skutečnému dni.
Při převodu časových údajů na český den platí `Europe/Prague`.
Peněžní částky přicházejí od uživatele jako desetinný řetězec s tečkou,
bez exponentu, oddělovačů tisíců a mezer. Z čísel v odpovědi poskytovatele
se zachová původní přesná hodnota už při načtení JSON. Pro výpočet použijeme
desetinnou aritmetiku nebo celočíselný výpočet se známým měřítkem.
Nepřesný mezivýsledek nelze napravit dodatečným převodem na text.
Opakovaný název pole v jednom objektu odpovědi znamená `INVALID_RESPONSE`
bez výsledku ověření DIČ, kurzu či údajů z výpisu (D32).

## Fio

| Nástroj | Povinné údaje | Rozhraní |
| --- | --- | --- |
| `fio_get_period` | `from`, `to`, oba dny včetně, `from` nejvýše `to` | `GET /v1/rest/periods/{token}/{from}/{to}/transactions.json` |
| `fio_get_statement` | `year` čtyřciferný rok, `id` kladné celé číslo výpisu | `GET /v1/rest/by-id/{token}/{year}/{id}/transactions.json` |

Použije se `https://fioapi.fio.cz`. Token pro čtení se předává jako
`ApiKeyConfig.apiKey`, ve sdíleném režimu například přes
`MCP_UPSTREAM_CREDENTIAL_FILE`. V osobním režimu je povinný údaj konkrétního
uživatele. Token není argument nástroje. Před sestavením URL ověříme délku
64 znaků, odmítneme řídicí znaky, mezery a oddělovače URL a token zakódujeme
jako jedinou část cesty. Chyby poskytovatele nepředáme ani jako vnořenou
výjimku. Uživatelé mají vypnout záznam celých adres v externích HTTP trasách.

Před odesláním jediného požadavku konektor zablokuje další čtení se stejným
otiskem tokenu. Po přijetí hlaviček nebo selhání požadavku poběží ještě
30 000 ms ochranné lhůty podle D24. Souběžné volání dostane ihned
`retryAfterSeconds`, zaokrouhlené nahoru. Dokud čekáme na hlavičky, jde
o dolní mez. Odmítnutí před odesláním čas neposouvá. HTTP 409 vede k doporučení
počkat, 413 ke zkrácení období a 422 k silnému ověření přístupu k historii
v internetovém bankovnictví. U příliš velkého číslovaného výpisu použijte
`fio_get_period` s kratším obdobím.

Z `accountStatement.info` převezmeme `currency`, `dateStart` jako `from`,
`dateEnd` jako `to`, `openingBalance` a `closingBalance`. U číslovaného
výpisu musí `yearList` a `idList` odpovídat zadaným `year` a `id`.
U období ověříme obě meze. Prázdné `yearList` a `idList` zde nevracíme.
`totalCount` určuje délka `accountStatement.transactionList.transaction`.
`summaryOnly: true` vrátí pouze souhrn. Výchozí režim přidá `transactions`:

- Z každého sloupce se čte vnořené `value`. Povinná pole `id`, `date`,
  `amount` a `currency` odpovídají `column22.value`, `column0.value`,
  `column1.value` a `column14.value`.
- Volitelné jsou `constantSymbol`, `variableSymbol`, `specificSymbol` ze
  sloupců 4, 5 a 6. U nepovinného sloupce znamená `null`, že údaj chybí.
  Identifikátory a symboly jsou řetězce. Jména, čísla
  účtů, poznámky, zprávy a surová data banky se nepředávají.
- Přijmeme datum s časovým posunem i čas v milisekundách. Prázdné pole
  pohybů znamená nulový počet. Chybějící povinnou strukturu, neplatný
  pohyb i vrácený token v některém výstupním poli odmítneme.

Stránka má výchozí `limit: 50`, povolený rozsah 1 až 100 a zachovává
pořadí banky. Pokud zbývají pohyby, výsledek má `hasMore: true`
a `nextCursor`. Volající zopakuje původní dotaz s `cursor` po povinné
prodlevě. Konektor znovu načte celý výpis, ověří otisk výběru a pořadí
pohybů a pokračuje od další položky. Kurzor obsahuje jen pozici a otisk
výběru, bez údajů o tokenu. Změněný výpis vyžaduje nový začátek, a to
i při stejném počtu položek. U `STALE_CURSOR` zahodíme dosavadní stránky
a po 30 sekundách začneme bez kurzoru. Stejný požadavek s neplatným
kurzorem nelze opakovat (`retryable: false`). Kurzor nenahrazuje ověření přístupu.
Souhrn se nekombinuje se stránkováním. Výpis se neukládá. Překročení
limitu celé odpovědi od banky vyžaduje menší období, samotné stránkování
takový výpis nezmenší.

## ČNB

`cnb_get_rates` přijímá nepovinné `date` a `currency`. Bez data použije
dnešní pražské datum, bez měny vrátí celý kurzovní lístek. `currency`
je třípísmenný kód, který se porovnává po převodu na velká písmena.
`GET https://api.cnb.cz/cnbapi/exrates/daily` dostane `date` a `lang=EN`.
Výstup obsahuje `requestedDate`, `validFor` a `rates` s poli
`currencyCode`, `amount` (kladný celočíselný násobek) a `rate` (kladný
desetinný řetězec). Duplicitní kódy, různé dny platnosti, pozdější den
platnosti a prázdná odpověď jsou chyby. Kurz se nedohaduje.

`cnb_convert_to_czk` vyžaduje `currency` a `amount` (částka ve zdrojové
měně, nejvýše 24 celých a 12 desetinných míst), `date` je nepovinné.
Pro danou měnu použije stejný postup. Vrátí obě data, měnu, vstupní částku,
`rate`, `rateAmount` (násobek) a `amountCzk` se dvěma desetinnými místy.
Zaokrouhlí jednou podle D11. Například 200 PHP při kurzu 42,045 za 100 PHP
znamená 84,09 Kč. Měnu mimo lístek odmítne.

## VIES

`vies_check_vat` očekává `countryCode` a `vatNumber` jako řetězce.
Konektor odstraní krajní mezery a převede písmena na velká. Kód země musí
podporovat VIES (včetně `EL` a `XI`). Samotné číslo obsahuje 1 až 12 písmen
nebo číslic. Úvodní nuly se zachovají. Platnost čísla posoudí registr.
Požadavek obsahuje pouze tato dvě pole.

`POST https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number`
musí vrátit shodné DIČ, čas `requestDate` a logickou hodnotu `valid`.
Při úspěchu běžně chybí `actionSucceed`. Výslovné `actionSucceed === false`,
neprázdné `errorWrappers`, neplatná struktura nebo rozpor mají přednost
před polem `valid`. V takovém případě výstup
neobsahuje rozhodnutí o platnosti. Opakování doporučíme při dočasné
nedostupnosti, vypršení času a omezení četnosti. U chybného zadání,
blokace nebo neznámé chyby vyžádáme kontrolu příčiny. Při úspěchu
zachováme i skutečně dodané `name`, `address` a `requestIdentifier`.
Identifikátor potvrzení nelze slíbit bez údajů o žadateli.

## Předání balíčků

1. `scripts/` v mcp-servers nabídne jeden příkaz v Node.js pro sestavení
   přenositelného adresáře ze zvoleného pracovního balíčku. Vstupy jsou
   ověřený název a prázdný cílový adresář. Pro více balíčků se stejný
   postup použije na výslovný seznam. Volba katalogu ani společného obrazu
   se neodvozuje od počtu dostupných konektorů.
2. Sestavení vybere z izolované instalace s uzamčenými verzemi produkční
   závislosti každého balíčku. Rozliší různé verze téže knihovny, zachová
   potřebné `peerDependencies` a přítomné volitelné závislosti.
   Relativní odkazy vedou jen dovnitř výsledku. Seznam souborů vlastních
   balíčků vychází z `files` a zahrnuje i `package.json`, `dist`, potřebná
   data, licence a oznámení. Povinné je schéma katalogu a obsah `fixtures`
   společného obrazu. U `runtime` a `bundle` jsme odstranili
   zastaralé odkazy na `schema`. Přiloží se seznam
   názvů, verzí, cest a licencí. U každého konektoru uvede inventář cestu
   k jeho vstupnímu modulu a modulu `@dxheroes/mcp-kit` z jeho závislostí.
   Obě cesty jsou relativní k výstupu a vycházejí z `exports["."].import`.

   Pro import do hostitele použijeme podle D18 `node scripts/package-production.mjs --library OUTPUT WORKSPACE_NAME ...`.
   V tomto režimu nepatří do výstupu `dist/cli.*`, položka `bin` ani
   závislost na `@dxheroes/mcp-runtime` určená výhradně pro CLI. Režim
   musí být rozpoznatelný z inventáře. Samostatné obrazy používají výchozí
   režim s povinným CLI.
3. Hostitel ověří revizi a kontrolní součet veřejného archivu ještě před
   spuštěním kódu. Převezme `abra-flexi`, `byzdata`, `fakturoid`,
   `gemini-deep-research`, `merk`, `postgres` a `toggl`. U všech sedmi
   knihoven ověří licence, úplnost souborů a shodu identifikátorů.
   Chybějící nebo duplicitní položka zabrání spuštění.
4. Kontext volání musí používat stejnou instanci kitu jako konektor (D15).
   Hostitel předá průběh, zrušení i vlastní pravidla pro síťové požadavky.
   Při nepodporovaném pokračování nesmí nástroj spustit znovu.
   Samostatné servery nadále běží na Node.js 22.
