---
type: context
title: Rozhraní služeb a rozdíly mezi verzemi
---

## Výchozí stav

Na revizi `5555d77` je 12 konektorů. CI je sestaví, ale nespustí
(`.github/workflows/ci.yml`). `scripts/container-smoke.mjs` uvádí osm
konektorů. Zbývající čtyři používají jen HTTP, Google a Outlook navíc
provozují více služeb v jednom obrazu. Každá má vlastní cestu a nástroje.

`package.json` spouští testy postupně po sestavení, `pnpm-workspace.yaml`
určuje tři cesty a čtyři vynucené verze závislostí. `Dockerfile.connector`,
`Dockerfile.catalog` a `Dockerfile.bundle` používají `pnpm deploy` pro
oddělení produkčních souborů. `templates/typescript-crm` má vlastní
instalaci. `scripts/validate-external-server.mjs` kontroluje i název
souboru s uzamčenými verzemi.

## Pravidla služeb

- [Fio, API Bankovnictví, verze 1.9](https://www.fio.cz/docs/cz/API_Bankovnictvi.pdf):
  token má 64 znaků a je v cestě URL. Mezi požadavky na jeden token
  musí uplynout 30 sekund. Stav 409 znamená příliš časté volání, 413
  překročení 50 000 pohybů a 422 chybějící silnou autorizaci pro data
  starší 90 dnů. Popis JSON uvádí data s časovým posunem a příklady
  obsahují milisekundy od počátku unixové epochy (str. 26 až 28).
  `/last/` posouvá zarážku. Pro čtení připadají v úvahu `/periods/`
  a `/by-id/`. Příklad pohybu používá `column22.value` a `column4.value`
  s řetězcem `0558`. Nepoužitý `column5` je `null`. Živý účet jsme nepoužili.
- [ČNB, denní kurz](https://api.cnb.cz/cnbapi/api-docs): `GET /cnbapi/exrates/daily`
  vrací poslední platné kurzy. Dne [5. 1. 2025](https://api.cnb.cz/cnbapi/exrates/daily?date=2025-01-05&lang=EN)
  platily kurzy z 3. 1. 2025: 1 EUR za 25,155 Kč, 100 PHP za 42,045 Kč
  a 1 000 IDR za 1,509 Kč. Hodnota v korunách = částka × `rate` / `amount`.
  Pro [1. 1. 2025](https://api.cnb.cz/cnbapi/exrates/daily?date=2025-01-01&lang=EN)
  vrátila banka datum 31. 12. 2024.
- [VIES, REST](https://ec.europa.eu/assets/taxud/vow-information/swagger_publicVAT.yaml)
  a [testovací případy](https://ec.europa.eu/taxation_customs/vies/checkVatTestService.wsdl):
  `POST /check-vat-number` ověřuje jedno DIČ. Na `/check-vat-test-service`
  vrátila služba pro CZ a čísla `100`, `200`, `301` postupně `valid: true`,
  `valid: false` a chybu `MS_UNAVAILABLE` v `errorWrappers`. Všechny tři
  odpovědi měly HTTP 200. První dvě neobsahovaly `actionSucceed`, třetí
  měla `actionSucceed: false`. Při výpadku není platnost DIČ známá.

## Kompatibilita

Před výměnou jsme porovnali obě sady zdrojů. Pouhá změna katalogu
by existující připojení nepřevedla. Proto hostitel přebírá sedm knihoven
z ověřené revize. [Místní zkouška](log.md) zahrnula přechod i návrat.
Připojení v nasazené betě jsme dosud neověřili.

| Balíček | Co ověřit před výměnou |
| --- | --- |
| Toggl | Týdenní výkaz ve starší verzi doplňuje k hodnotám `seconds` také `days` s daty. Ověřit i změnu času, přelom roku a nesouhlas počtu dnů. |
| ByzData | Čtení HTML s entitami i bez `tbody`, omezení hloubky vnoření a zachování tří zdrojů. |
| Merk | Izolovat překlad DNS v testech klienta, ověřit omezení doby čekání. |
| Abra Flexi | `cisObj` je číslo objednávky, `cisDosle` číslo dodavatelské faktury. Ověřit zpracování obou polí a rozsah dostupných nástrojů. |
| Gemini Deep Research | Ověřit návazné dotazy, identifikátory interakcí, podobu výsledku a rušení operací bez placených volání. |
| Fakturoid | Ověřit přihlašovací údaje a neznámý výsledek zápisu při vypršení času. |
| PostgreSQL | Zachovat oba nástroje, omezení zápisů a TLS. Upozornit na změnu identifikace klienta v monitoringu. |

Statické porovnání definic nástrojů v `src/` ukazuje 30 názvů u Flexi,
9 u ByzData, 45 u Fakturoidu, 2 u Gemini, 23 u Merku, 2 u PostgreSQL
a 37 u Togglu. V obou sadách se shodují. Seznamy za běhu, schémata
a oprávnění ověřuje `scripts/package-production.test.mjs`. Zdroj `connectors/abra-flexi/src/schemas.ts`
rozlišuje `cisObj` a `cisDosle`. Původní popis `cisObj` mohl uživatele
vést k záměně. Při přenosu nesmíme hodnoty automaticky přepisovat.

`connectors/gemini-deep-research/src/gemini-client.ts` používá
`deep-research-preview-04-2026` a `gemini-flash-latest`. Samostatný konektor
navíc poskytuje text ve `structuredContent`. U PostgreSQL používá
`connectors/postgres/src/connection.ts` název klienta `dxheroes-mcp-postgres`.
Při převzetí balíčků je třeba popsat vliv na obě služby.

`packages/runtime/src/http.ts` vytváří instanci serveru pro každý
požadavek. Čas posledního dotazu Fio uložený jen v objektu klienta by
proto neomezil druhé volání. `packages/kit/src/utils/rate-limit.ts`
umí sdílet interval mezi klienty v jednom procesu.

`packages/kit/src/abstractions/McpServer.ts` a hostitel mají rozdílné
rozhraní pro sledování aktivních volání a předávání kontextu.
`packages/runtime/src/adapter.ts` nastavuje kontext pro samostatné servery.
Vestavěný režim tento kód nevolá. Při testech je potřeba ověřit zrušení
požadavku i předávání průběhu přímou cestou přes hostitele. Převod schémat
musí proběhnout i se samostatnou instalací Zodu.

`packages/kit/package.json` nabízí pro běh jen podmínku `import`.
V izolovaném příkladu se stejným manifestem a relativním odkazem skončilo
`createRequire(...).resolve()` v Node.js 22.24.0 chybou `ERR_PACKAGE_PATH_NOT_EXPORTED`.
Bun ohlásil `MODULE_NOT_FOUND`. Přímý import skutečné cesty
získal ve všech případech totožnou instanci jako import podle názvu.
Při zkoušce uvnitř repozitáře bez oddělené konfigurace načetl Bun přes
`tsconfig.json` místní `packages/kit/src/index.ts`. Proto musí test běžet
i po přesunu mimo původní strom a ověřit, odkud se kód skutečně načetl.

Při převzetí je nutné zachovat licence podle `LICENSES.md` a kontrolovat
i změny doplněné od vzniku pracovní větve, například testy ByzData.

Z veřejného archivu výchozí revize mcp-servers jsme ověřili společný
kořen `mcp-servers-{sha}`, údaj o commitu a nepřítomnost odkazů. Součet
archivu i revizi je nutné znovu určit pro skutečný výsledek druhého PR.
