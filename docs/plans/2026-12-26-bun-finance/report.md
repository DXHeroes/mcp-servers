---
type: report
title: Bun a finanční konektory MCP – výsledky před sloučením druhého PR
---

# Bun, finanční konektory MCP a přechod Gateway na sdílené knihovny

Stav k 26. prosinci 2026 před otevřením druhého PR. Tato zpráva zachycuje místní ověření kódu z [revize 59a68ed](https://github.com/DXHeroes/mcp-servers/commit/59a68ed960db14340f7c02528fbe7ba8b6228a4a). Následující commit přidává zprávu a mění jen dokumentaci plánu. Má proto jiné SHA.

Podle [návodu níže](#jak-ověření-zopakovat) lze v čisté kopii zopakovat kontroly a vyzkoušet všech pět nástrojů bez účtu. Pro rozhodnutí o sloučení je potřeba ověřit poslední commit druhého PR. Opakované místní testy s jeho SHA patří do popisu PR a výsledky GitHub Actions na kartu Checks. Bez obou výsledků se změna nesmí sloučit.

## Co se mění

[První PR](https://github.com/DXHeroes/mcp-servers/pull/34) převedl instalaci a spouštění příkazů na Bun 1.5.0. Samostatné servery a testy dál běží na Node.js 22. [Druhý PR](https://github.com/DXHeroes/mcp-servers/pulls?q=is%3Apr+head%3Afeat%2Ffinance-connectors) přidává pět nástrojů pouze pro čtení. Umožní načíst pohyby, zůstatky a číslované výpisy Fia, zjistit kurz ČNB, přepočítat částku na koruny a ověřit DIČ ve VIES.

**Přechod v betě Gateway zatím ověřený není.** Do `main` v Gateway musí správci sloučit nejdřív větev s Bunem a potom náhradu sedmi místních kopií knihovnami z ověřeného veřejného archivu. Po nasazení bety zkontrolujeme běžící revizi, registraci sedmi konektorů a seznam nástrojů ve stávajícím připojení.

Ukázky v návodech používají místní náhrady služeb. U Fia oba dotazy čtou stejný umělý výpis v korunách. Pro skutečný účet je třeba token s právem čtení.

| Služba a návod | Co lze vyzkoušet bez účtu |
| --- | --- |
| [Fio banka](../../../connectors/fio/README.md) | `fio_get_period` vrátí pohyby a zůstatky za období. `fio_get_statement` načte výpis podle roku a čísla. Ani jeden dotaz neposune bankovní zarážku. |
| [Česká národní banka](../../../connectors/cnb/README.md) | `cnb_get_rates` vrátí denní kurzy a datum platnosti. `cnb_convert_to_czk` zohlední počet jednotek měny a zaokrouhlí až výsledek na haléře. |
| [VIES](../../../connectors/vies/README.md) | `vies_check_vat` ověří jedno DIČ. Při výpadku registru vrátí chybu ověření. Neplatnost oznámí jen při jednoznačné odpovědi. |

## Jak jsme nástroje ověřili

Při místních zkouškách se klient MCP připojil k 15 obrazům celkem 53krát. Na stejných obrazech tří nových služeb prošlo i 56 volání s místní náhradou poskytovatele přes TLS. U Fia jsme použili umělé výpisy. U ČNB souhlasilo všech 1 240 nezávislých přepočtů. U VIES jsme vedle místních zkoušek ověřili i odpovědi testovací služby Evropské komise.

U Fia počká klient po převzetí stránky 30 sekund a potom předá `nextCursor` jako `cursor`. Každé volání má vlastní limit 20 sekund. Čekání klienta mezi voláními se do něj nepočítá. Při `STALE_CURSOR` musí klient zahodit dosavadní stránky a po 30 sekundách začít bez kurzoru.

Po přijetí chyby `RATE_LIMITED` počká klient alespoň tolik sekund, kolik uvádí `retryAfterSeconds`. Při dalším odmítnutí se řídí novou odpovědí. Když předchozí dotaz ještě čeká na hlavičky od banky, vrací konektor 30 sekund. Vlastní prodlevu začne měřit až při přijetí hlaviček, chybě nebo zrušení odeslaného dotazu.

## Jak se změna dostane do bety Gateway

Druhý PR umožňuje sestavit sedm stávajících konektorů jako knihovny. Navazující změna v Gateway jimi nahradí místní kopie. Jde o [Abra Flexi, ByzData, Fakturoid, Gemini Deep Research, Merk, PostgreSQL a Toggl](context.md#kompatibilita). Fio, ČNB a VIES zůstanou samostatnými servery.

V obou edicích Gateway zůstala při výměně knihoven a návratu stejná data i práva všech 20 testovacích připojení. Zkouška používala místní archiv.

Po sloučení druhého PR v mcp-servers musíme ověřit veřejný archiv, sestavit z něj obě edice Gateway a zopakovat zkoušky. [Postup převzetí](rollout.md#3-převzetí-v-gateway) určuje, kdy lze sloučit navazující PR a jak ověřit betu.

### Co zkontrolovat u stávajících klientů

| Služba | Co se při převzetí změní v Gateway |
| --- | --- |
| Abra Flexi | Starší popis označoval `cisObj` jako číslo dodavatelské faktury. Jde o číslo objednávky. Pro číslo dodavatelské faktury slouží `cisDosle`. Hodnoty se automaticky nepřepisují. |
| Gemini Deep Research | Výzkum přejde z `deep-research-pro-preview-12-2025` na `deep-research-preview-04-2026`, návazné dotazy z `gemini-2.5-pro` na `gemini-flash-latest`. Text zprávy bude i v `structuredContent.text`. Před použitím je třeba ověřit přístup k oběma modelům. |
| PostgreSQL | V `application_name` nahradí dosavadní označení Gateway hodnota `dxheroes-mcp-postgres`. Filtry v monitoringu, které vybírají spojení podle tohoto pole, potřebují nový název. |

Toggl v týdenním výkazu zachová pole `seconds`. Pokud na každý kalendářní den platného období připadá jedna hodnota, přidá pole `days` s datem a počtem sekund. U ByzData, Fakturoidu a Merku jsme ověřili [stávající chování a testy](stories.md#s7--jediná-sada-konektorů). Všech 148 názvů nástrojů i výchozí oprávnění zůstávají stejná.

## Výsledky podle kritérií

Tabulka uvádí stav při kontrole před druhým PR. [Úplná kritéria](stories.md) obsahují i názvy testů. [Průběh zkoušek](log.md) rozlišuje původní běhy a výsledky po opravách.

| Kritérium | Výsledek | Doklad |
| --- | --- | --- |
| AC-1.1 Instalace | Splněno | Dvě instalace s `--frozen-lockfile` nezměnily Git. Kontrola zahrnula všech 22 projektů. |
| AC-1.2 Běh testů | Splněno | V čisté kopii dvakrát prošlo 1 992 testů ve Vitestu a 125 v Node.js. Žádný se nepřeskočil. |
| AC-1.3 Samostatná šablona | Splněno | [CRM](../../../templates/typescript-crm/README.md) prošla instalací, 18 testy, sestavením i čtením údaje ze souboru v Dockeru. |
| AC-1.4 Vydávání | Splněno | `actionlint`, `plugin:check` a `check:release-assets` ověřily postupy, synchronizaci a podmínky vydání pro obě architektury. |
| AC-2.1 Přenositelnost | Splněno | [Test balení](../../../scripts/package-production.test.mjs) ověřil závislosti a odkazy po přesunu. Obrazy běžely bez práv roota. |
| AC-2.2 Připojení | Místně splněno | Obě verze protokolu prošly na 21 cestách HTTP. Dalších 11 spojení použilo stdio. Zbývá CI druhého PR. |
| AC-2.3 Úplnost zkoušky | Splněno | Kontrola odmítla šest pozměněných výsledků. Prošel dotaz do PostgreSQL i test spojení s místní službou přes TLS. |
| AC-3.1 Dotazy Fio | Splněno | [Testy serveru](../../../connectors/fio/__tests__/server.test.ts) ověřily obě cesty GET. Při chybném vstupu žádný požadavek neodešel. |
| AC-3.2 Úplnost výpisu | Splněno | Oba nástroje vrátily po novém načtení 100 pohybů na první stránce a poslední pohyb na druhé. |
| AC-3.3 Prodleva | Splněno | Konektor dotaz se stejným tokenem po 29 999 ms odmítl a po 30 000 ms přijal. |
| AC-3.4 Soukromí | Splněno | Při simulaci chyby banky a přesměrování se umělý token neobjevil ve výstupech. [Testy přenosu](../../../connectors/fio/__tests__/transport.test.ts) kontrolují i diagnostiku. |
| AC-4.1 Platnost kurzu | Splněno | U 155 kurzů z pěti lístků souhlasila data. Pro neděli 5. ledna 2025 platil páteční kurz. |
| AC-4.2 Přepočet | Splněno | Výsledky potvrdil nezávislý výpočet přes `Decimal`. Podle kurzu z 3. ledna 2025 vyšlo 200 PHP na 84,09 Kč. |
| AC-5.1 Vstupy VIES | Splněno | [Testy VIES](../../../connectors/vies/__tests__/server.test.ts) pokryly 28 kódů zemí, úvodní nuly i neshodu odpovědi s dotazem. |
| AC-5.2 Výpadky VIES | Splněno | Ze 13 uložených odpovědí rozpoznal konektor i chyby při HTTP 200. Při rozporu platnost neurčil. |
| AC-6.1 Meze volání | Splněno | Lhůta 20 sekund zahrnuje stažení odpovědi, čekání ve frontě na volné vlákno i samotný výpočet. Při 13 souběžných pokusech odešlo nejvýše deset požadavků. |
| AC-6.2 Klient MCP | Splněno | Přes HTTP a stdio prošlo 12 volání Fia, 19 volání ČNB a 25 volání VIES včetně chybových případů. |
| AC-6.3 Katalog a návody | Splněno | Prošlo osm výběrů služeb. Příklady všech tří konektorů fungovaly bez účtu. |
| AC-7.1 Toggl | Splněno | Devět výkazů zachovalo `seconds`. Pole `days` přibylo jen při shodě počtu hodnot a dnů platného období. |
| AC-7.2 ByzData, Merk a Fakturoid | Splněno | ByzData přečetla i tabulku bez `tbody`. U Merku a Fakturoidu prošly testy ve třech pořadích bez skutečného DNS. |
| AC-7.3 Rozhraní knihoven | Splněno | Oba způsoby balení zachovaly 148 názvů. [Porovnání definic a metadat](../../../scripts/connector-contracts.json) zahrnuje i popisy, schémata a oprávnění. |
| AC-8.1 Původ | Místně splněno | Obě edice načetly sedm ověřených knihoven. Kontrola odmítla tři poškozené archivy. Zbývá veřejný archiv. |
| AC-8.2 Připojení | Splněno s omezením | V každé edici prošlo 162 čtení a 18 očekávaných odmítnutí. V [původní sadě prohlížeče](#co-ověřené-není) prošlo 9 scénářů, 2 selhaly a 18 se nespustilo. Všech 29 prošlo jen v upravené kopii. |
| AC-8.3 Odstranění kopií | Splněno | Prošlo všech 13 dílčích kontrol. Gateway odmítla 20 chybných změn. Prošlo i 309 testů PostgreSQL a pět příkazů z návodu. |

## Rozhodnutí při implementaci

[Rozhodnutí D1 až D8](decisions.md) vycházejí ze zadání a určují rozsah i pořadí změn. Další volby udělal agent podle kódu a měření. Tabulka uvádí i rizika pro další údržbu.

| Volba | Důvod a důsledek |
| --- | --- |
| D9 Oddělit sestavení a běh | Node.js načítá pouze produkční soubory. Chybějící závislost se může projevit až po přesunu. |
| D10 Sdílet prodlevu Fia | Oba dotazy sdílejí prodlevu pro stejný token jen uvnitř procesu. Správce musí zajistit, aby stejný token nepoužívalo více procesů. Konektor další procesy nezjistí. |
| D11 Zachovat přesná čísla | Desetinné řetězce chrání částky a dlouhá ID před ztrátou číslic. Klient musí tento typ zachovat. |
| D12 Připnout zdroj | Ověřená revize umožní oddělené sestavení hostitele. Při nedostupnosti archivu se čisté sestavení zastaví. |
| D13 Neukládat výpis | Každá stránka vyžaduje nové čtení a další prodlevu. Při změně výpisu je nutné začít znovu. |
| D14 Sjednotit chování | Modely Gemini, význam polí Flexi a označení klienta PostgreSQL odpovídají samostatným serverům. Změny mohou ovlivnit sledování provozu. |
| D15 Načíst stejnou instanci kitu | Při záměně instance by se ke konektoru nemuselo dostat zrušení volání. |
| D16 Nastavit práva distribuovaných souborů | Soukromá práva zdrojových souborů by mohla zabránit spuštění pod jiným účtem. |
| D17 Oddělit historii po prvním PR | Starší zápisy zůstávají místně. Přenos vyžaduje porovnat zdrojové soubory s výsledkem sloučení. |
| D18 Přidat `--library` | Transport zajišťuje hostitel. Režim bez CLI vyžaduje vlastní zkoušku po přesunu. |
| D19 Připnout parser HTML | Zvolená verze potřebuje opravu exportu `isTag`. Při aktualizaci je nutné znovu ověřit výběr řádků. |
| D20 Doplnit licence a výpis chyb | Bez původních oznámení by byl přehled neúplný. Smíchání obou proudů při čtení by narušilo stdio. |
| D21 Sdílet čtení JSON | Tři služby používají stejný časový limit. Chyba společného balíčku by zasáhla všechny tři. |
| D22 Zahrnout do otisku i pozici | Změněná pozice by mohla přeskočit pohyby. Kurzor sám neopravňuje ke čtení. |
| D23 Ověřit seznam ID zvlášť | Při stejné chybě v mapě i příkladu by test přehlédl chybějící službu. |
| D24 Měřit prodlevu od odezvy | Zpoždění mezi rezervací a odesláním dříve zkrátilo interval. Pomalá odpověď nyní čekání prodlouží. |
| D25 Předat `safeFetch` s voláním | Každý hostitel řídí vlastní požadavky. Ztráta kontextu by mohla změnit pravidla pro přesměrování. |
| D26 Zachovat povinné testy PostgreSQL | Při neprázdném `POSTGRES_TEST_REQUIRED` zastaví nedostupný server testy. Platí to i pro hodnotu `false`. |
| D27 Zkontrolovat také výstup | Součet archivu neodhalí pozdější změnu souboru. Hostitel ověří výsledek před načtením. |
| D28 Upravit seznam souborů pro měření výkonu | Odkaz na odebranou kopii by znemožnil přípravu archivu. |
| D29 Odmítnout neúplnou knihovnu | Odkaz na vynechanou závislost by narušil import. Kontrola může zachytit i zmínku v komentáři. |
| D30 Přesunout výpočet do vlákna | Velký výpis dříve zdržel zrušení volání. Každé vlákno vyžaduje čas a paměť. |
| D31 Rozlišit obsazenou frontu | `SERVICE_BUSY` dovolí klientovi pokus zopakovat. Záměna za chybná data by ho mohla zastavit. |
| D32 Odmítnout duplicitní pole | Druhý údaj by mohl přepsat kurz, zůstatek či rozhodnutí registru. Odmítneme i duplicitu v nepoužitém poli. |
| D33 Oddělit prostředí sestavení | Knihovny nesmějí převzít přístupy hostitele. Kontrola licencí musí zahrnout i nepřímé závislosti. |
| D34 Zakázat přepis knihoven | Zápis by znehodnotil doklad o ověření. Příliš přísná práva by zabránila startu. |
| D35 Sledovat dokončení po zrušení | Předčasné uzavření instance by přerušilo další práci. Zrušení samo nevrátí zápis u poskytovatele. |
| D36 Ověřit samostatné sestavení | Při měření výkonu by bez ověřovacího modulu selhala registrace konektorů. |
| D37 Odstranit druhou opravu parseru | Dvě kopie by se mohly rozejít. Po aktualizaci je potřeba ověřit HTML v obou edicích. |
| D38 Rezervovat místo před odesláním | Fio, ČNB a VIES sdílejí deset míst na jednu instanci `provider-json`. Samostatné procesy mají každý vlastní limit. Pomalé stahování může dočasně obsadit všechna místa. |
| D39 Upřesnit pokyny a schémata | Stejný zastaralý kurzor znovu selže. U ČNB záleží na násobku a u VIES na shodě vzorů se vstupy. |
| D40 Ověřovat i metadata | Kontrola názvů by přehlédla změny verzí a popisů. Při aktualizaci je třeba posoudit obojí. |
| D41 Oddělit původní posudky | Staré znění by zůstalo v historii. Před odesláním proto kontrolujeme každý nový commit. |
| D42 Ověřit správný otisk | Seznam názvů nástrojů by nezachytil změnu popisu týdenního výkazu. |
| D43 Upozornit na výběr databáze | Testy vytvářejí a mažou dočasné databáze. Před spuštěním je nutné zvolit vhodný server. |
| D44 Převzít zámek i manifest | Se samotným zámkem Bun vybral nadřazený projekt a část verzí vynechal. |

## Nezávislá kontrola a opravy

Ze [207 dílčích kontrol](review.md#opakované-ověření-po-opravách) po opravách prošlo 204. Zbývá spustit 15 obrazů na GitHubu (AC-2.2) a ověřit veřejný archiv po sloučení (AC-8.1). Třetí výjimkou jsou dvě původní chyby v testech prohlížeče (AC-8.2).

Odstranění kopií v Gateway jsme ověřili přímo ve zdrojích a při sestavení z místního archivu. Kontrola veřejného archivu patří k AC-8.1. Po jeho převzetí správci zopakují celou sadu pro Gateway včetně již splněného AC-8.3.

V žádném ze 14 posudků nebyla kritická připomínka. Nezávislé ověření potvrdilo opravu všech 11 důležitých a deseti ze 16 drobných připomínek.

| Oblast a důvod kontroly | Důležité | Drobné | Výsledek |
| --- | ---: | ---: | --- |
| Srozumitelnost návodů | 2 | 4 | Opravy vysvětlují původ Flexi, data Togglu, prodlevu Fia, postup po HTTP 413 a zaokrouhlování ČNB. |
| Ochrana přístupů při přesměrování | 0 | 0 | Zkoušky potvrdily oddělení údajů. |
| Použití nástrojů po chybě | 1 | 2 | Klient zná postup po změně výpisu, překročení limitu i význam násobku ČNB. |
| Souběh při velkých výpisech | 1 | 1 | Rezervace místa předchází požadavku. |
| Shoda katalogu a knihoven | 1 | 2 | Návod Fia rozlišuje oba zdroje tokenu a ukazuje typy roku i čísla výpisu. |
| Připojení a vazby profilů | 0 | 0 | Přechod i návrat zachovaly oprávnění. |
| Příkazy z návodů | 2 | 1 | Přibyly příklady Fia, vysvětlení původu Flexi a podmínky pro dočasnou databázi. |
| Údržba po přesunu knihoven | 1 | 2 | Obě kontroly závislostí zahrnují převzaté verze. |
| Přesnost částek a dat | 0 | 0 | Kurzy i kalendářní hranice souhlasily. |
| Shoda schémat s voláním | 0 | 1 | VIES přijme krajní mezery i podle zveřejněného vzoru. |
| Účinnost testů | 0 | 2 | Obě čtení Fia mají test s plnou stránkou 100 pohybů. |
| Veřejná historie a licence | 2 | 0 | Původní posudky i provozní údaje zůstaly mimo veřejnou historii. |
| Sestavení obou edic | 1 | 1 | Samostatné testy připraví knihovny. Návod pokrývá také změnu otisků metadat. |
| Splnění zadání v obou repozitářích | 0 | 0 | Závěrečná kontrola potvrdila úplnost dokladů pro tuto fázi. |

### Šest odložených drobností

- [Návod Gemini](../../../connectors/gemini-deep-research/README.md) zmiňuje také `deep-research-latest`. Podle záznamu z 28. listopadu 2026 pro něj Google vrátil HTTP 404. Konektor tento název nepoužívá.
- Orientační ceny výzkumu Gemini se mezi návody liší. Před placeným použitím musí správce ověřit ceny a přístup k oběma modelům pro svůj účet u Googlu.
- U sestavení zbývá změřit, zda překlad jen vybraných projektů a jejich závislostí ušetří čas.
- Požadavky na verze Bunu a Node.js se zatím shodují. Při změně je potřeba je porovnat ručně.
- Při `test:watch` mohou testy použít starý `dist/worker.js`. V čisté kopii soubor chybí. Příkaz `bun run test` z kořene nejprve sestaví projekty.
- U Merku všech pět sad nahrazuje DNS, ale jen jedna náhradu výslovně kontroluje.

### Konzultace

Poradci pro integraci a finance pomohli upřesnit měření prodlevy Fia, rušení výpočtu a rezervaci kapacity. Po ověření jsme přijali 41 podnětů a 16 odmítli. Například kontrola názvů až v načteném objektu by nezachytila duplicitní pole JSON. Žádný podnět nezůstal bez rozhodnutí.

## Jak ověření zopakovat

Z veřejného repozitáře lze spustit obě kontroly CI a vyzkoušet všech pět nástrojů bez účtu. Níže jsou i samostatné příklady pro kontrolu výpočtů ČNB, odpovědí VIES a 56 volání přes TLS. Za ověření v Gateway odpovídají její správci.

Testy PostgreSQL mohou vytvářet a mazat databáze. Před spuštěním je potřeba zvolit [jednorázový server](../../../connectors/postgres/README.md). U prvního PR přeskočilo CI bez dostupné databáze 78 testů. Při místním ověření s PostgreSQL proběhly všechny.

Ani u druhého PR úloha `check` nespouští PostgreSQL a nevyžaduje jeho dostupnost. Počet provedených a přeskočených testů ukáže výstup Vitestu v této úloze. Pro úplnou místní kontrolu je potřeba nastavit `POSTGRES_TEST_REQUIRED=true` a připojení k jednorázovému serveru podle návodu výše. Jeden [test zpracování hesla](../../../connectors/postgres/__tests__/integration/real-database.safety.test.ts) vyžaduje výchozí testovací heslo `postgres`. Takový server smí být dostupný jen místně.

Pokud CI kvůli nedostupné databázi přeskočí stejných 78 testů, musí místně na totožném commitu projít všech 309 testů PostgreSQL. V tom případě musí záznam úlohy `check` obsahovat [hlášení o nedostupné databázi](../../../connectors/postgres/__tests__/integration/real-database.helpers.ts) `the real-database integration suite is SKIPPED`. Kontrolujeme i rozdělení vynechaných testů mezi čtyři soubory.

| Soubor v `connectors/postgres/__tests__/integration/` | Vynecháno bez serveru | Celkem |
| --- | ---: | ---: |
| [real-database.test.ts](../../../connectors/postgres/__tests__/integration/real-database.test.ts) | 36 | 40 |
| [real-database.budgets.test.ts](../../../connectors/postgres/__tests__/integration/real-database.budgets.test.ts) | 15 | 15 |
| [real-database.protocol.test.ts](../../../connectors/postgres/__tests__/integration/real-database.protocol.test.ts) | 14 | 14 |
| [real-database.safety.test.ts](../../../connectors/postgres/__tests__/integration/real-database.safety.test.ts) | 13 | 13 |

Ve všech čtyřech souborech jde o celou skupinu `PostgresClient against a real PostgreSQL`. Čtyři testy `classifyForSweep` v prvním souboru proběhnou i bez serveru. CI uvádí počty za soubory. Jednotlivé názvy lze získat v samostatném shellu podle [návodu pro běh bez databáze](../../../connectors/postgres/README.md#integration-tests). Po sestavení stačí v `connectors/postgres` spustit `bun run test --reporter=verbose`. Jakékoli jiné vynechání nebo změnu těchto testů je třeba před sloučením prověřit.

Dne 26. prosince 2026 ve 21:58:58 UTC prošly kontroly z [testovací strategie](test-strategy.md) na [revizi 59a68ed](https://github.com/DXHeroes/mcp-servers/commit/59a68ed960db14340f7c02528fbe7ba8b6228a4a). Tato revize obsahuje veškerý kód druhého PR včetně oprav F3 až F5. F6 změnila pouze Gateway. Později přibyla tato zpráva a upravily se související záznamy v plánu.

Při porovnání se zdroji pro zkoušku obrazů jsme vynechali jen `docs/plans/2026-12-26-bun-finance/`. Shodoval se obsah i příznak spustitelnosti všech ostatních 507 souborů. GitHub po odeslání větve zobrazí [porovnání ověřené revize s výchozím stavem `main`](https://github.com/DXHeroes/mcp-servers/compare/c6d627c60ea5fabb90d827a0b92788e4c12ee7f3...59a68ed960db14340f7c02528fbe7ba8b6228a4a). Celý rozdíl včetně zprávy pak ukáže karta Files changed v PR.

V místní kopii větve `feat/finance-connectors` vypíše `git rev-parse HEAD` SHA posledního commitu. K opakování zkoušek stačí čistá kopie s odpovídajícím kódem. Pro porovnání s ověřenou revizí je potřeba stáhnout i historii PR. Následující příkaz z kořene repozitáře porovná vše kromě dokumentace plánu. Má skončit bez výstupu s kódem 0.

```sh
git diff --exit-code 59a68ed HEAD -- . ':(exclude)docs/plans/2026-12-26-bun-finance'
```

Při kontrole PR je třeba rozlišit dvě revize. Na větvi se zprávou ukáže `git rev-parse HEAD^` rodiče, tedy kód ověřený pro tuto zprávu. Příkaz `git rev-parse HEAD` ukáže commit se zprávou. Jen jeho SHA se porovnává s `headRefOid` a s SHA u opakovaných místních testů v popisu PR.

GitHub CLI vypíše `headRefOid`, popis (`body`), odkaz na PR (`url`) a stav CI (`statusCheckRollup`). Před sloučením musí být u téže revize úspěšné obě úlohy, `check` a `image-build`. Při změně kódu je potřeba zopakovat i nezávislou kontrolu.

```sh
gh pr list -R DXHeroes/mcp-servers --head feat/finance-connectors --base main --state all --json headRefOid,body,url,statusCheckRollup
```

### Kontroly v repozitáři

V čisté kopii stačí ke kontrole kódu následující příkazy s Bunem 1.5.0 a Node.js 22. Při připojení k jednorázovému PostgreSQL má projít 1 992 testů ve Vitestu a 125 v Node.js.

```sh
bun install --frozen-lockfile
bun run check
git diff --check
```

Obrazy ověřuje `bun run check:images`. [Zkouška](../../contributing.md) vyžaduje Docker s Buildx, Python 3 a OpenSSL. Po úspěchu vypíše tento souhrn:

```text
Verified 15 connectors, 21 HTTP routes, 53 sessions
```

Těchto 53 spojení zahrnuje 21 cest HTTP ve dvou verzích protokolu MCP a 11 spojení přes stdio. Zvlášť jsme na stejných obrazech ověřili 56 volání s místními náhradami poskytovatelů přes TLS (Fio 12, ČNB 19, VIES 25). Výstup `check:images` těchto 56 volání nezahrnuje. Pro vlastní zkoušku slouží [spustitelný příklad s klientem a náhradami služeb](#samostatná-zkouška-obrazů-s-tls).

Pro samostatnou kontrolu všech pěti nástrojů bez účtu slouží [testy Fia](../../../connectors/fio/__tests__/transport.test.ts), [ČNB](../../../connectors/cnb/__tests__/transport.test.ts) a [VIES](../../../connectors/vies/__tests__/transport.test.ts). Po `bun run check` je lze z kořene repozitáře spustit i jednotlivě. Následující příkaz spustí všechny tři sady najednou. Má projít 12 testů s místním klientem přes HTTP a stdio. Tyto testy nahrazují odpovědi poskytovatelů přímo v Node.js.

```sh
bun run vitest run connectors/fio/__tests__/transport.test.ts connectors/cnb/__tests__/transport.test.ts connectors/vies/__tests__/transport.test.ts
```

Obě úlohy popisuje [nastavení CI](../../../.github/workflows/ci.yml). Při místní kontrole navíc prošel příkaz `node "$FLOW_SCRIPTS/text-check.mjs" skills/ plugin/skills/`. Tuto interní kontrolu textů musí před otevřením PR zopakovat jeho autor. Veřejní přispěvatelé ji ke kontrole kódu nepotřebují. Skript není součástí repozitáře ani veřejného CI.

### Samostatné zkoušky ČNB a VIES

Příkazy `bun run check` a `bun run check:images` nestahují kurzy z ČNB ani nevolají testovací službu VIES. Tyto dvě zkoušky jsou samostatné. Spouštějí se s přístupem k síti z kořene repozitáře po `bun run build` nebo `bun run check`. Při výpadku služby je třeba zkoušku zopakovat.

Python 3 načte pomocí `curl` pět kurzovních lístků ČNB. Pro každou z 31 měn porovná osm částek s výsledkem funkce `readRates` z konektoru. Na konci vypíše `1240 conversions passed`. Každý lístek stáhne jen jednou.

```sh
python3 - <<'PY'
import json
import subprocess
from decimal import Decimal, ROUND_HALF_UP, getcontext

getcontext().prec = 80
amounts = ['0', '1', '-1', '200', '0.005', '-0.005',
           '999999999999999999999999.999999999999', '-0.000000000001']

check = """
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readRates } from './connectors/cnb/dist/rates.js';

const { text, date, cases } = JSON.parse(readFileSync(0, 'utf8'));

for (const [currency, amount, validFor, expected] of cases) {
  const { structuredContent: result } = readRates(text, date, { currency, amount });
  assert.equal(result.validFor, validFor);
  assert.equal(result.amountCzk, expected, `${date} ${amount} ${currency}`);
}
"""

count = 0
for day in ['01', '03', '04', '05', '06']:
    date = '2025-01-' + day
    url = f'https://api.cnb.cz/cnbapi/exrates/daily?date={date}&lang=EN'
    text = subprocess.check_output(['curl', '-q', '-fsS', '--max-time', '20', url]).decode()

    rates = json.loads(text, parse_float=Decimal)['rates']
    if len({r['currencyCode'] for r in rates}) != 31 or len(rates) != 31:
        raise ValueError(date)

    cases = []
    for r in rates:
        for amount in amounts:
            czk = Decimal(amount) * r['rate'] / r['amount']
            value = czk.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
            cases.append([r['currencyCode'], amount, r['validFor'], str(value) if value else '0.00'])

    data = json.dumps(dict(text=text, date=date, cases=cases)).encode()
    subprocess.run(['node', '--input-type=module', '-e', check], input=data, check=True)
    count += len(cases)

print(count, 'conversions passed')
PY
```

Druhý příklad pošle čtyři umělá čísla do testovací služby VIES. Funkce `readDecision` má i při stejném stavu HTTP 200 rozlišit platnost, neplatnost, výpadek a překročení limitu. Při úspěchu vypíše skript pro každé číslo odpovídající hodnotu z `cases`.

```sh
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { readDecision } from './connectors/vies/dist/response.js';

const url = 'https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-test-service';
const cases = { 100: true, 200: false, 301: 'MS_UNAVAILABLE', 600: 'MS_MAX_CONCURRENT_REQ' };

for (const [vatNumber, expected] of Object.entries(cases)) {
  const query = { countryCode: 'CZ', vatNumber };

  const res = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(query), signal: AbortSignal.timeout(20000), redirect: 'error'
  });
  assert.equal(res.status, 200);

  const { structuredContent: result } = readDecision(await res.text(), query);
  assert.equal(result.valid ?? result.code, expected);
  console.log(vatNumber, expected);
}
JS
```

### Samostatná zkouška obrazů s TLS

K zopakování 56 volání slouží [spustitelný příklad](examples/tls.md). Skript využívá [sestavení obrazů](../../../scripts/test-containers.py) a stejnou knihovnu jako [klient MCP](../../../scripts/container-smoke.mjs). Obsahuje klienta, místní server HTTPS i všechna testovací data, takže předchozí síťové příklady lze vynechat.

Z kořene čisté kopie po `bun run check` stačí spustit celý blok z příkladu v shellu. Potřebuje stejné vybavení jako `check:images`. Docker musí mít přístup k dočasnému adresáři. Python nesmí mít vypnuté kontroly `assert`. Po třech zkouškách časového limitu a úklidu má skript vypsat `56 calls passed`.

Příklad znovu sestaví tři obrazy. Ke stažení závislostí může Docker potřebovat internet. Samotné konektory běží v oddělené vnitřní síti Dockeru. Náhrada vrací stejné odpovědi jako při původní zkoušce. Ve skriptu jsou celé uložené lístky ČNB i čtyři odpovědi testovací služby VIES. Jméno a adresa u čísla `100` jsou fiktivní.

U Fia jsou všechny údaje umělé. Skript vkládá kontrolní řetězce do čísla účtu, poznámky, doprovodné zprávy i chybových odpovědí. Kontroluje, že se tyto řetězce ani tokeny neobjeví ve výsledcích, diagnostice klienta ani výstupech kontejnerů.

Testovací klient volá `tools/call` přes stdio a přes HTTP na `/mcp` s verzemi protokolu MCP `2025-11-25` a `2026-07-28`. Počet volání nezahrnuje vyjednání protokolu, `tools/list` ani kontrolu přístupu k HTTP.

Běžné odpovědi posílá místní server jako JSON s kompresí gzip. Limity velikosti platí pro rozbalená data v UTF‑8. Přesměrování HTTP 307 musí klient odmítnout. U duplicit se liší zápis téhož názvu v JSON, například `rate` a `\u0072ate`. Nástroj musí vrátit `INVALID_RESPONSE`. Při zkoušce časového limitu zůstane tělo odpovědi otevřené. Po 20 sekundách musí nástroj ohlásit překročení limitu a server zaznamenat konec spojení.

**Fio, 12 volání.** Písmena A až I označují umělé tokeny, vždy jedno písmeno 64krát. Oba kontejnery čtou A ze souboru určeného proměnnou `MCP_UPSTREAM_CREDENTIAL_FILE`. Pro osobní přístup použít [hlavičky podle návodu](../../../connectors/fio/README.md#connect-an-account). Období pro `fio_get_period` je od `2025-03-29` do `2025-03-31`. Pro `fio_get_statement` použít `{"year":2025,"id":3}`. Náhrada odpovídá na GET podle [obou cest](../../../connectors/fio/src/query.ts).

Ve [vzoru výpisu](../../../connectors/fio/__tests__/statement.json.txt) jsou částky a ID číselné. Příklad pro TLS používá stejný formát s jinými hodnotami. Počáteční zůstatek je `9007199254740995.43`, částka `-9007199254740993.01` a konečný zůstatek `2.42`. Klient ověří přesné hodnoty v řetězcích i úvodní nuly u symbolů.

| Rozhraní | Volání a výsledek |
| --- | --- |
| `2026-07-28` a `2025-11-25` | Souběžně načíst období pro A ze souboru přes `2026-07-28` a číslovaný výpis pro osobní token B přes `2025-11-25`. Obě čtení uspějí. Hned poté musí konektor přes `2025-11-25` odmítnout výpis pro osobní token A. |
| `2026-07-28` | Pro období použít postupně osobní tokeny C, D, F a G. U C odmítnout přesměrování, u D vrátit po HTTP 422 chybu `STRONG_AUTH_REQUIRED`. U F projde 16 MiB, u G o bajt víc skončí chybou. |
| stdio | Načíst výpis pro A. Okamžitý dotaz na období se stejným tokenem musí selhat. |
| `2026-07-28` a `2025-11-25` | Pro období s H přes `2026-07-28` a výpis s I přes `2025-11-25` uvést dvakrát `closingBalance`. Obě volání selžou. |
| `2025-11-25` | Pro období s E ověřit časový limit. |

Oba předčasné pokusy s A musí skončit na konektoru chybou `RATE_LIMITED`. Na náhradu Fia proto přijde jen deset požadavků. HTTP a stdio tu záměrně běží v různých procesech se stejným umělým tokenem. Pro skutečný token platí pravidlo jediného procesu z D10.

**ČNB, 19 volání.** Na každém ze tří rozhraní zopakovat šest dotazů na leden 2025. Pro 3. až 5. ledna platí stejné kurzy z pátku 3. ledna. Navíc jednou přes `2026-07-28` ověřit časový limit při čtení lístku za 2. ledna.

- `cnb_get_rates`: 3. ledna přijmout 31 kurzů v odpovědi o velikosti 1 MiB. Pro 4. ledna odmítnout o bajt víc, pro 7. ledna přesměrování.
- `cnb_convert_to_czk`: 5. ledna pro částku `"200"` v `php` vrátit `84.09` při násobku 100 a platnosti od 3. ledna. Pro stejný den a částku v `BAD` vrátit chybu. Pro 8. ledna a částku `"2"` v `EUR` odmítnout řádek s duplicitním `rate`. Stačí jediný kurz EUR platný pro tento den s násobkem 1 a hodnotami `25.160` a `4.05`.

**VIES, 25 volání.** Na každém rozhraní zopakovat osm dotazů `vies_check_vat`. Náhrada přijímá POST na [cestě konektoru](../../../connectors/vies/src/server.ts). Pro čísla `100`, `200`, `301` a `600` zadat zemi `cz`, pro ostatní `CZ`. Čísla předat jako řetězce. Náhrada musí vždy dostat `CZ`. Pro první čtyři čísla platí stejné výsledky jako v síťovém příkladu. Při výpadku a překročení limitu nesmí být ve výsledku `valid`.

Pro `00111` převzít platnou odpověď pro `100` a změnit v ní číslo. Do `name`, `address` a `requestIdentifier` vložit `Žluťoučký kůň`, `Ulice 42\nNové Město` a `abc-123`. Doplnit odpověď na 1 MiB. Výsledek musí zachovat všechny tři hodnoty i úvodní nuly čísla. Pro `00112` obdobně vrátit o bajt víc a očekávat chybu. Pro `998` vrátit přesměrování a pro `00113` odpověď s hodnotami `true` a `false` ve dvou polích `valid`. Navíc jednou přes `2026-07-28` ověřit časový limit pro `999`.

### Ověření v Gateway

V Gateway po F6 prošlo při opakování celé sady bez mezipaměti 12 964 testů ve Vitestu a 526 v Node.js. Při prvním běhu selhal test nečinného spojení SSE. Z původního záznamu nelze zjistit, zda první spojení v okamžiku druhého pokusu ještě trvalo. V odděleném pokusu na obou verzích klient po uvolnění nečtené odpovědi někdy spojení uzavřel. S otevřeným prvním spojením server druhý pokus vždy odmítl.

Při dalším selhání je třeba ponechat první odpověď otevřenou a během druhého pokusu ji číst. Dokud první spojení trvá, očekáváme HTTP 409. Pokud server přijme obě spojení současně, převzetí zastavíme. Po uzavření prvního spojení je HTTP 200 v pořádku.

## Co zbývá před převzetím

Kód druhého PR prošel místními zkouškami i nezávislou kontrolou. Před otevřením PR musí autor na commitu se zprávou znovu zkontrolovat historii a shodu zdrojů. V čisté kopii musí projít celá sada testů i zkoušky všech 15 obrazů. Při neshodě se odeslání zastaví.

Odkaz v úvodu vyhledá PR podle větve `feat/finance-connectors`. Ke sloučení do `main` musí na ověřeném commitu projít úlohy `check` a `image-build` i případná povinná schválení. Po sloučení následuje [kontrola CI a veřejného archivu](rollout.md). Sloučení v mcp-servers samo o sobě žádný obraz nevydá. [Vydání](../../../.github/workflows/release.yml) spouští až odeslání tagu s názvem služby a verzí balíčku, například `fio-v0.1.0`. Vytvoření tagu je mimo zadání.

Druhý PR v mcp-servers otevřeme ke kontrole proti `main`. Po jeho sloučení a ověření veřejného archivu otevřeme v Gateway jeden navazující PR proti větvi s Bunem. Do této větve ho nesloučíme. Až se základ s Bunem dostane do `main` v Gateway, přeneseme nad něj jen změny konektorů a zopakujeme kontroly.

Samostatnou kontrolu Gateway mohou zopakovat jen její správci s přístupem do neveřejného repozitáře. Tam v navazujícím PR doložíme obě porovnávané revize i výsledky zkoušek z veřejného archivu. Podle [D41](decisions.md#d41--veřejná-historie-druhého-pr) do veřejné zprávy interní odkazy ani revize nepatří.

Ke schválení PR v Gateway je nutná nová [zkouška obou edic](test-strategy.md#s8--ověření-v-gateway) z veřejného archivu. Zahrnuje původ a licence knihoven, sestavení, spuštění, registraci, čtení, oprávnění, rušení, přechod a návrat. Dále musí projít celá sada kontrol kódu a databáze, nezávislá kontrola změn a všechny předepsané úlohy na GitHubu.

## Co ověřené není

V původní sadě prohlížeče prošlo devět scénářů, dva selhaly a 18 se nespustilo. Test přidání Togglu s osobním přístupem nenašel pole pro klíč. Test přísnějších osobních oprávnění nenašel označení u `search_company`. Stejný výsledek měla výchozí verze. Všech 29 scénářů prošlo jen v oddělené kopii s upraveným výběrem profilu, uživatele a ovládacích prvků.

Tyto dvě původní chyby ani ojedinělé selhání testu SSE nebrání převzetí zdrojů. Při opakování porovnáme původní sadu s výchozí verzí. Všech 18 vynechaných scénářů musí projít v oddělené kopii se stejnými požadavky na chování. Při novém selhání nebo změně oprávnění se převzetí zastaví. Původní testy vyžadují samostatnou opravu. Úspěch upravené kopie nezapočítáváme do výsledku původní sady.

Skutečný účet u Fio banky, placený výzkum a zátěžová zkouška zůstaly mimo zadání. Po nasazení bety Gateway je potřeba ověřit běžící revizi, registraci sedmi konektorů a seznam nástrojů ve stávajícím připojení.
