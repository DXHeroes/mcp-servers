---
type: test-strategy
title: Automatické kontroly a důkazy před sloučením
---

## Kontroly po každém úkolu

Příkazy se spouštějí v kořeni mcp-servers s Node.js 22 a Bunem 1.5.0.
Při změně balíčků implementátor aktualizuje uzamčené verze před ověřením.

```sh verify
bun install --frozen-lockfile
bun run check
node "$FLOW_SCRIPTS/text-check.mjs" skills/ plugin/skills/
git diff --check
```

Kontroly obrazů a Gateway níže jsou povinné před doručením příslušné
změny. Veřejný repozitář musí projít vlastními kontrolami i bez přístupu
do Gateway. Výsledek druhého repozitáře vždy doložit zvlášť pro danou
revizi. U testů ve Vitestu zachovat limit 5 sekund na případ a použít
řízený čas. Sestavení, testy se službami a spouštění kontejnerů mají
samostatné konečné časové limity a úklid při selhání.

## S1 · Instalace

Porovnat množinu názvů, pracovních cest, uzamčených verzí včetně čtyř
vynucených závislostí a povolených instalačních skriptů. Kontrola musí
odhalit vynechaný projekt i první neúspěšný dílčí test. Zkontrolovat
skutečný běh Vitestu pod Node.js. V nové kopii bez `node_modules` a `dist`
spustit uvedené příkazy, zopakovat je a porovnat stav Gitu. Kopii CRM
vyjmout mimo pracovní prostor, nainstalovat s `--ignore-scripts` a uzamčenými
verzemi, samostatně sestavit, otestovat a zkontrolovat Docker. Pro validátor
ověřit Bun, dosavadní npm, nesoulad správce, žádný i dvojí soubor.
Ověřit synchronizaci pluginu i kontroly vydávacích postupů bez publikace.

## S2 · Obrazy

V T2 otestovat přesun do prázdného adresáře, různé verze stejné závislosti,
cyklus, peer a volitelné závislosti, nepřítomné povinné soubory, výstup
mimo kořen a chybějící licence. V čistém kontejneru bez zdrojů a bez
hostitelského `node_modules` spustit vstupní soubor přes Node.js.
Ověřit také cesty z inventáře podle D15. Test spustit mimo dosah
`tsconfig.json` původního projektu a jeho zkratek pro import.

V T3 přidat `bun run check:images`. Spustit po T3, T4, T9, při každé
další změně balení a na obou veřejných PR. CI musí spustit stejný obraz,
který předtím sestavilo. Může rozdělit příkaz podle položek matice.
Žádný push obrazu. Každé spojení používá SDK MCP, nikoli náhradu serveru.
Nezávisle porovnat inventář, exportované cesty, očekávané názvy nástrojů
a skutečně dokončené kontroly. Zkusit vynechat jednu cestu a zaměnit názvy.

| Obrazy | Co ověřit |
| --- | --- |
| 8 dosavadních běžných, později i 3 nové | `/health`, `/mcp`, vyjednání protokolu `2025-11-25` i `2026-07-28`, `tools/list`, neznámý nástroj, proces stdio bez diagnostiky ve stdout |
| Google | `/tasks/mcp`, `/contacts/mcp`, `/directory/mcp`, `/gmail/mcp`, `/gmail-read/mcp`, `/search-console/mcp` |
| Outlook | `/mail/mcp`, `/calendar/mcp` |
| Teams a Slack | `/mcp` každého serveru |
| OAuth celkem | Stejné kontroly HTTP jako u běžných; osobní syntetický token, odmítnutí bez něj a bez tokenu služby. Žádné volání poskytovatele. |
| PostgreSQL a Toggl | Navíc skutečné `SELECT 42` proti vlastní dočasné databázi, `toggl_me` proti místní TLS službě, nepřijetí nedůvěryhodného certifikátu |
| Katalog, společný obraz a CRM | Obnovení manifestu i po chybě, `scripts/test-bundle.mjs`, `scripts/check-template-context.mjs` a test `check:file-secret` |

## S3 · Fio

Zachytit volání poskytovatele před sítí včetně DNS. Povolit jen
`https://fioapi.fio.cz/v1/rest/periods/{token}/{from}/{to}/transactions.json`
a `https://fioapi.fio.cz/v1/rest/by-id/{token}/{year}/{id}/transactions.json`.
Ověřit skutečnou cestu v paměti s umělým tokenem, v diagnostice ji nezobrazit.
Testy pokryjí `accountStatement.info`, `transactionList.transaction`,
`column22.value`, `column0.value`, `column1.value`, `column14.value`
a sloupce 4, 5 a 6 včetně `null`. Chybějící povinné `value` je chyba.
Kontrolovat původní znaménko a přesnost bez mezikroku přes nepřesné číslo,
datum v Praze včetně přechodu na letní čas, souhrn, stránkování,
neplatné datum, obrácený interval a neúplné odpovědi. Ověřit navazující
stránky, změnu obsahu i pořadí při stejném počtu řádků, nesprávný kurzor
a neshodu období či čísla výpisu s požadavkem.

S řízenými hodinami poslat souběžné požadavky dvěma instancemi na tentýž
token, jiný token a další pokus v 29 999 a 30 000 ms. Ověřit počty
odeslaných požadavků včetně chyby po odeslání. Pokrýt HTTP 401/403,
409/413/422/429, 5xx, přesměrování, pomalé tělo a zrušení. Vložit kontrolní
řetězec do úspěšné odpovědi, chyby i těla odpovědi s odkazem a ověřit,
že ho nenese text, `structuredContent`, stderr, log ani výsledek CLI.

## S4 · ČNB

Ověřit `GET https://api.cnb.cz/cnbapi/exrates/daily` s datem a `lang=EN`.
Použít příklady z [podkladů](context.md), den bez vyhlášeného kurzu, přechod
půlnoci v Praze, velké i záporné částky, obě poloviny haléře a odpověď
s chybějící měnou, neplatným násobkem nebo různými dny. Vedle výpočtu
vždy zkontrolovat datum platnosti. Výstupní formát popisuje [rozhraní](interfaces.md).

## S5 · VIES

Ověřit přesnou metodu POST, cestu a JSON na syntetických odpovědích
oficiální testovací služby. Pro CZ: 100 platné, 200 neplatné, 201 a 202
chybný vstup, 300 až 302 výpadek, 400 a 401 blokace, 500, 501, 600 a 601
limity. U obou úspěšných odpovědí ověřit, že `actionSucceed` smí chybět.
Zahrnout HTTP 200 s `actionSucceed: false`, `errorWrappers`,
konfliktem příznaků, neznámou chybou nebo chybějícím booleanem, cizí DIČ,
HTTP 400/403/429/500 a přerušenou odpověď. Nikdy nezaměnit selhání za neplatnost.

## S6 · Přístup z MCP

`packages/runtime/__tests__/` a testy každého konektoru vyjednají obě
verze HTTP a spustí stdio přes Node.js. Pro úspěšná volání nahradit jen
poskytovatele v testovacím procesu, například testovacím modulem přes
`node --import`. Žádná konfigurovatelná URL pro produkční klienty.
Prokázat striktní schémata, anotace, izolaci dvou uživatelů, odmítnutí
bez tokenu služby a bez osobního údaje, zavření, časový limit a omezení
velikosti i bez `Content-Length`. Přegenerovat vzor katalogu, porovnat ho
s uloženou verzí, ověřit prázdnou mapu adres i verzi každého balíčku.
Pro limity uvedené v [rozhraní](interfaces.md) ověřit hodnotu na hranici
a těsně za ní.

Ověření přes veřejné API ČNB a testovací VIES zdokumentovat odděleně.
Výsledek CI na dostupnosti těchto služeb nezávisí. Živý přístup k bance
ani poskytovatelům vyžadujícím skutečný účet se tím neprokazuje.

Při deseti obsazených místech ověřit `SERVICE_BUSY` už před odesláním.
Zpozdit hlavičky i tělo, zrušit čtení a znovu využít uvolněné místo.
U Fia prověřit restart bez kurzoru, u ČNB význam násobku a u VIES
shodu vstupních vzorů v `tools/list` s chováním serveru (D38 a D39).

## S7 · Přenositelnost původních balíčků

Syntetické scénáře pro Toggl pokryjí časový posun, rok, prázdný a různě
dlouhý rozsah. ByzData ověří entity, chybějící tělo tabulky a hloubku.
U Merku použít náhradu DNS, u Flexi obě pole faktury. U Gemini ověřit
návazný dotaz, identifikátor, rušení a výsledek. U Fakturoidu ověřit
vypršení času a neurčitý výsledek zápisu. U PostgreSQL ověřit oba nástroje,
TLS a zákaz zápisu při čtení. Spustit z přesunutého
výstupu i bez zdrojů. Porovnat normalizované definice a metadata před
výměnou a po ní, včetně anotací a výchozích práv. Každý rozdíl musí mít
vysvětlení a test. Nově dostupný zápis nebo ztráta nástroje výměnu zastaví.

V S7 i S8 použít pro každý konektor vyžadující přístup umělý údaj v platném
formátu. Pro běžný režim ověřit nezávislý seznam názvů i počty podle
[porovnání](context.md#kompatibilita). Dva shodné prázdné seznamy vždy
znamenají selhání. Ostatní režimy testovat samostatně.

## S8 · Ověření v Gateway

Pro obě edice nejprve použít ověřený místní archiv. Před odesláním PR
zopakovat čisté sestavení ze skutečného veřejného archivu podle
[postupu vydání](rollout.md). Ověřit odmítnutí poškozeného archivu,
nesprávné revize, chybějící či duplicitní registrace, neplatného exportu,
chybějící licence i návratu místní kopie. Po čisté instalaci i po změně
revize ověřit přípravu knihoven a zahrnutí jejich závislostí do kontrol.
Vyzkoušet čtení u všech sedmi služeb bez přístupu k vnější síti.
Pro PostgreSQL použít dočasnou databázi s TLS, pro ostatní služby místní náhrady.

Ověřit, že obě verze protokolu předají kontext, odmítnuté pokračování
nespustí nástroj a žádná instance se nezavře během požadavku. Zrušit
rozpracované čtení Togglu a zachytit přerušení u protistrany. Tento
test zopakovat se dvěma fyzickými kopiemi kitu a Zodu. Musí prokázat,
že adaptér používá kopii z balíčku konektoru i při souběhu dvou volání.

Na dočasné databázi vytvořit sdílená, spravovaná a osobní připojení,
dva uživatele a profil se zakázaným zápisem.

Porovnat identifikátory, počty, vazby a oprávnění
před spuštěním i po něm. Ověřit vlastníka a jiného uživatele, zákaz
náhrady chybějícího osobního tokenu, přenos přes obě verze MCP, práci
se zdroji, zrušení, průběh a uvolnění instancí. V oddělené syntetické
zkoušce ověřit náhled migrace, použití, návrat a odmítnutí neslučitelného
cíle. Spustit existující integrační a koncové testy katalogu a osobních
přístupů. Zachovat kontrolu PostgreSQL na skutečné dočasné databázi.
