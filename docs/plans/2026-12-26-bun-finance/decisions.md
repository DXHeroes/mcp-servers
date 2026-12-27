---
type: decisions
title: Rozhodnutí o změnách
---

## D1 · Dva samostatné PR do main

Přechod na Bun a testy obrazů půjdou do prvního PR. Druhý přidá konektory.
Pro oba platí testy, nezávislá kontrola a úspěšné CI před sloučením.
Oddělení umožní vrátit jednu část samostatně. Vydání obrazů a nasazení
konektorů má vlastní postup.

Zdroj: Q1, zadavatel.

## D2 · Spuštění každého obrazu konektoru v CI

Samotné sestavení neověří, že Node.js načte všechny produkční závislosti.
Proto CI ověří i spuštění a získání seznamu nástrojů. Omezení na nové
servery by vynechalo všechny současné uživatele.

Zdroj: Q2, zadavatel.

## D3 · Jediný zdroj se zachováním připojení

Gateway převezme při sestavení konkrétní ověřenou revizi sedmi konektorů.
Zůstanou dostupné pod stejnými identifikátory. Přechod všech připojení na
samostatné vzdálené služby by vyžadoval jejich nasazení i úpravy nastavení.

Zdroj: Q4, zadavatel; [porovnání verzí](context.md).

## D4 · Fio, ČNB a VIES

Fio umožní číst pohyby a zůstatky za období a výpis podle roku a čísla.
ČNB nabídne kurzy a přepočet na Kč. VIES ověří jedno DIČ. Vše ověříme
na umělých datech bez plateb, změn zarážky nebo skutečného bankovního účtu.
Samotné období by nepokrylo vyhledání konkrétního výpisu.

Zdroj: Q5, zadavatel.

## D5 · Převod Gateway má vlastní větev

Úklid vyjde z větve Gateway s Bunem, která už obsahuje změnu balíčkovače.
Před sloučením ověříme překryv změn v pracovních prostorech, Dockeru a CI.

Zdroj: Q6, následný pokyn zadavatele a kontrola manifestů otevřených PR.

## D6 · Trvalá kontrola původu

CI Gateway ověří, že se při sestavení načítá očekávaná sada identifikátorů
a v repozitáři nepřibyla lokální implementace. Jednorázová kontrola by
pozdější návrat kopií nezachytila.

Zdroj: Q7, zadavatel.

## D7 · Ověřit automatickou betu Gateway

Po testech, nezávislé kontrole a zeleném CI má úklid směřovat až do bety.
Samotný návrh PR by neprokázal funkčnost v běžící instanci. Stabilní verze
a ostatní rozpracované změny mají samostatný postup vydávání.

Zdroj: Q3, zadavatel a ověřený postup vydání Gateway.

## D8 · Samostatný PR nad větví s Bunem

Před porovnáním sedmi knihoven ověříme výchozí revizi hostitele proti
větvi s Bunem. Při posunu větve zopakujeme dotčené kontroly. Bez doloženého
základu se přesun zastaví. Navazující PR počká na začlenění základu.
Teprve potom přeneseme vlastní změny na `main` a ověříme je znovu.

Zdroj: Q8 a [postup doručení](rollout.md).

## D9 · Oddělit sestavení a běh

Pro mcp-servers připneme Bun 1.5.0 a ponecháme Node.js 22. Příkaz
`bun run test` spustí Vitest v Node.js. Šablona CRM si ponechá vlastní
testy v Node.js. Gateway si ponechá verze ze své větve s Bunem.
Samostatný příkaz v Node.js připraví ze sestavených balíčků a instalace
s uzamčenými verzemi pouze přenositelné produkční soubory. Kopie celého
pracovního prostoru by do obrazů vnesla nástroje pro vývoj i nesouvisející
konektory. Stejný příkaz obslouží jednotlivé obrazy i výběr pro Gateway.

Zdroj: návrh podle `package.json`, `Dockerfile.connector` a `Dockerfile.bundle`.

## D10 · Dvě čtení Fio, společná prodleva

Oba dotazy vracejí pohyby i počáteční a konečný zůstatek, takže není potřeba
druhý dotaz na zůstatek. Volající může požádat jen o souhrn. Na další volání
v ochranné lhůtě odpovíme hned s dobou do dalšího pokusu. Čekání 30 sekund
by překročilo dvacetisekundový limit. Záznam o posledním dotazu se sdílí
v procesu podle otisku tokenu. Každý token má používat jediná instance;
při souběhu instancí řešíme také odmítnutí bankou.

Zdroj: návrh podle [dokumentace Fio](context.md), `packages/runtime/src/http.ts`
a dvacetisekundového limitu použitého v `connectors/abra-flexi/src/server.ts`.

## D11 · Přesnost a soukromí

Částky i identifikátory zachováme jako přesné desetinné řetězce. Přepočet
na Kč zaokrouhlíme na haléře jednou na konci, poloviny směrem od nuly.
U Fia vrátíme pro párování plateb jen vybraná pole. Celou odpověď banky
by doprovázely údaje, které uživatel ke spárování nepotřebuje. Neuložíme
výpis do mezipaměti. Chybnou odpověď odmítneme, aby se neztratily pohyby.

Zdroj: návrh podle polí Fio a násobků měn ČNB, příklady v [podkladech](context.md).

## D12 · Přenos do Gateway

Sestavení stáhne veřejný zdroj z pevné adresy podle plného SHA a ověří jeho
obsah před spuštěním. Oddělená instalace zachová verze knihoven obou projektů.
Do distribuce přejde jen vybraných sedm sestavených balíčků, jejich produkční
závislosti, licence a doklad původu. Obecný adaptér propojí životní cyklus
hostitele s rozhraním balíčků. Vyhneme se závislosti na sousedním checkoutu,
publikaci nových balíčků do registru a instalaci za běhu.

Zdroj: návrh podle `connectors/*/package.json`, `packages/kit/src/abstractions/McpServer.ts`
a ověření rozhraní hostitele na dohodnuté větvi.

## D13 · Stránky bez ukládání výpisů

Zůstatky a počet pohybů se vztahují k celému výpisu. Velké výpisy rozdělíme
po 50 pohybech, nejvýše po 100. Další stránka vyžaduje nové načtení.
Kontrola otisku pohybů zabrání tomu, aby po změně výpisu volající některé
pohyby přeskočil. Surový výpis by v mezipaměti vyžadoval vlastní řízení
přístupu a mazání. Zvolené [limity a pole](interfaces.md) lze ověřit
bez živého účtu.

Zdroj: návrh podle dokumentace Fio a životního cyklu HTTP v `packages/runtime/src/http.ts`.

## D14 · Rozdíly mezi službami

Zachováme modely a výsledky současné samostatné verze Gemini, přesnější
význam polí ve Flexi a označení klienta PostgreSQL z mcp-servers.
Zachováme i starší vstupy, dosavadní výstupní údaje a pravidla oprávnění.
Druhá sada modelů a odlišné mapování polí jen pro Gateway by znovu
rozdělily chování konektorů. Nepředpokládáme shodu, dokud ji nepotvrdí
porovnání v T9 a T11.

Zdroj: návrh podle [porovnání obou sad](context.md#kompatibilita).

## D15 · Načíst knihovnu, kterou používá konektor

Z inventáře při sestavení převezmeme i vstupní modul kitu použitého
každým konektorem. Načteme ho přímo z ověřené cesty. Vyhledání přes
`createRequire` v izolované zkoušce selhalo. Exporty kitu tak mohou
zůstat beze změny. Jiná kopie knihovny by měla vlastní `AsyncLocalStorage`.
Například Toggl čte signál k přerušení přes `callSignal` a při záměně
knihoven by se o zrušení nedozvěděl.

Zdroj: návrh, [zkouška načítání](context.md#kompatibilita),
`packages/kit/src/utils/call-context.ts` a `connectors/toggl/src/client.http.ts`.

## D16 · Čitelnost distribuovaných souborů

Obraz musí fungovat i při sestavení ze zdrojů, které na počítači vývojáře
smí číst jen jejich vlastník. Uvnitř obrazu patří soubory uživateli `root`,
zatímco server běží pod jiným účtem. Při zkoušce se zdrojovým `package.json`
s právy `0600` proto Node.js nenašel kit. Se stejným obsahem a právy `0644`
se načetlo všech devět nástrojů ByzData.

Zpřístupníme ke čtení pouze soubory určené k distribuci. Zápis aplikaci
nepovolíme. Bez této úpravy by výsledek závisel na nastavení počítače,
který obraz sestavil. Zdrojové soubory v pracovním adresáři se nezmění.

Zdroj: T2. Porovnání dvou místních sestavení pro `linux/amd64`.

## D17 · Veřejná historie po prvním PR

Po sloučení prvního PR jsme na jeho výsledek přenesli veřejnou verzi
plánu. Všech 446 souborů mimo plán se shodovalo s `main`. Dřívější
záznamy zůstaly místně. Samotná úprava posledního commitu by původní
obsah z historie neodstranila. Pro druhý PR platí také D41.

Zdroj: [výsledek prvního PR](log.md).

## D18 · Samostatný server a import do hostitele

Při přímém importu zajišťuje transport hostitel. Sedm knihoven používá
`@dxheroes/mcp-runtime` pouze v `cli.ts`. Režim `--library` proto vynechá
CLI a jeho závislosti a upraví jen výstupní manifesty. Výchozí režim
zachová CLI. Oba výstupy musí projít zkouškou po přesunu mimo původní
adresář. D29 vymezuje, kdy balení knihovny odmítnout.

Zdroj: `scripts/package-production.mjs` a `scripts/package-production.test.mjs`.

## D19 · Zpracování HTML při převzetí ByzData

Pro čtení HTML v ByzData potřebujeme novější verze
`css-what`, `domutils` a `parse5`. Při zkoušce s `cheerio@1.2.0` bez
úpravy nešlo vybrat řádky tabulky. V `domutils@4.1.2` chybí export
`isTag`, který čte `cheerio-select`. S doplněným exportem z `domhandler`
se správně načetla i tabulka bez `tbody` a s HTML entitou.

V T8 proto doplníme tři pevné verze pro parser a malou úpravu exportu
z veřejného balíčku. Čtyři původní vynucené verze zůstanou beze změny.
Bez této úpravy by se při přesunu vrátil starší parser, nebo by nová verze
selhala až při čtení rejstříku. Kontrola musí obsahovat skutečný výběr
údajů z HTML i po přesunu distribuce.

Zdroj: T3. Porovnání podle D8, zkouška v Node.js a Bunu po čisté
instalaci i po instalaci s uzamčenými verzemi.

## D20 · Dvě upřesnění po kontrole prvního PR

Přehled `LICENSES.md` uváděl tři licence. Po přiložení původního oznámení
pro `boolbase@1.0.0` je třeba rozlišit tento text a licence vlastní tvorby.
Práva k balíčkům se nemění.

Při chybě testovacího serveru zachytíme poslední zprávy i ze stderr.
V pokusu s jednou zprávou v každém proudu se do diagnostiky dosud dostala
jen první. Spojení obou proudů pro kontrolu protokolu by považovalo běžné
zprávy ze stderr za poškozené odpovědi. Proto je spojíme pouze při hlášení
chyby, při kontrole stdio zůstanou oddělené.

Zdroj: T4. Nezávislá kontrola prvního PR, `LICENSES.md` a ověření
výstupu z `docker logs` na dočasném kontejneru bez sítě.

## D21 · Čtení odpovědí tří nových služeb

V T5 přidáme soukromý balíček `packages/provider-json` pod licencí MIT
po vzoru `packages/graph`. Při čtení odpovědi bude počítat rozbalené bajty,
kontrolovat UTF-8 a přeruší čtení i v případě, že další část nedorazí.
Oddělená funkce zachová původní zápis čísel pomocí `context.source` při
zpracování JSON v Node.js 22. Budou ji používat Fio a ČNB. VIES zachová
typy hodnot podle D32. Kontroly polí, výpočty a rady při chybách zůstanou
u jednotlivých služeb.

V pěti odpovědích ČNB je všech 155 kurzů v JSON zapsáno jako číslo.
Na desetinný řetězec se kurz převádí až pro výstup. Převod přes `Number`
by mohl změnit poslední číslice. Opakování kódu pro čtení ve třech
konektorech by vyžadovalo udržovat tři stejné sady kontrol při přerušení.
Při sestavení přibyl jeden projekt. Původní konektory ho nepoužívají.

Zdroj: T5. [Skutečné odpovědi ČNB](context.md#pravidla-služeb),
`packages/kit/NOTICE`, `packages/graph/src/index.ts`, `scripts/package-production.mjs`.

## D22 · Poloha další stránky výpisu

Součástí otisku v kurzoru bude také pozice další položky. V první verzi
šlo změnit pozici z 1 na 3 a se stejným otiskem dostat čtvrtý pohyb.
Při chybě přenosu by pak ve výsledku chyběly dvě platby. Do otisku vstoupí
dotaz na období nebo číslo výpisu, souhrn, všechna vracená pole pohybů
v pořadí banky a pozice. Soukromé poznámky, jména a token vynecháme.
Kontrola slouží k odhalení nekonzistence. Při každém čtení musí uživatel
znovu prokázat přístup k účtu.

Zdroj: T5. Zkouška s výpisem o čtyřech pohybech a změnou pozice
v `connectors/fio/src/statement.ts`.

## D23 · Kontrola vzorového katalogu

Po přidání Fia se vzor rozrostl na devět služeb. V seznamu souborů pro T5
chyběla dvě místa v testu katalogu, která dál vyžadovala osm služeb.
Obě kontroly porovnají celý obsah vzoru s tím, co načte parser a co vrátí
HTTP server. Test generátoru navíc porovná ID s výslovným seznamem.
Bez něj by po souběžném vynechání služby ve vzoru i v mapě adres mohly
obě kontroly projít. Schéma, aplikace katalogu i výběr pro společný
obraz zůstávají beze změny.

Zdroj: T5. AC-6.3, `packages/catalog/__tests__/catalog.test.ts`
a `scripts/catalog-manifest.test.mjs`.

## D24 · Prodleva mezi dotazy na Fio

Při zpoždění mezi rezervací času a voláním `fetch` dovolil `RateLimitPacer`
odeslat dva dotazy s odstupem 29 500 ms. U Fia proto další dotaz se stejným
otiskem tokenu zablokujeme přímo při odeslání. Třicet sekund odměříme
monotónními hodinami od přijetí hlaviček, případně od chyby či zrušení
po odeslání. Dotaz odmítnutý před odesláním čas neposune. Cenou je delší
odstup při pomalé odezvě. Dokud banka neodpoví, může být nutné po uplynutí
ohlášené doby pokus opakovat.

Jiné konektory už mohou mít ve frontě požadavky s přiděleným časem.
Dodatečná změna ve sdíleném kódu by je neposunula. Úprava se proto týká
jen Fia. Ověříme i chybu po odeslání, změnu systémového času a přesnou
hranici po zpožděné odpovědi. Datum bez času ponecháme jako kalendářní
den. Okamžiky s časovým posunem a milisekundy převádíme na den v Praze.
Živý účet zůstává mimo rozsah zkoušek. Původní služby ověřují S7 a S8.

Zdroj: T5. Nezávislá kontrola S3,
`packages/kit/src/utils/rate-limit.ts` a dvě volání s řízenými hodinami.

## D25 · Pravidla hostitele pro odchozí požadavky

Při přímém načtení by čtyři konektory používaly jiná pravidla pro ověření
adres a přesměrování. Hostitel proto může v `ToolCallContext` předat svou
funkci `safeFetch`. Kit jí svěří celý požadavek včetně přesměrování, předá
volby a společný signál pro zrušení. Po chybě požadavek sám nezopakuje.
Funkce se dědí i při vnoření časového limitu. Seznam exportů se nemění.
Samostatné servery nadále používají vlastní postup.

Adaptér nastaví kontext i při inicializaci, ověřování připojení a čtení
zdrojů. Při souběhu se každé volání řídí pravidly svého hostitele.
Změna globální funkce `fetch` by zasáhla i nesouvisející služby. Ztráta
kontextu by mohla změnit příjemce důvěrných údajů nebo způsobit opakování
zápisu. Zvlášť proto ověříme odmítnutí přechodu z HTTPS na HTTP, čtení
z jiné adresy bez přístupových údajů a odmítnutí přesměrovaného zápisu
na jiný server. Všechny zkoušky používají místní náhrady služeb.

Zdroj: T8. `packages/kit/src/utils/call-context.ts`,
`packages/kit/src/utils/ssrf.ts`, `connectors/fakturoid/src/server.ts`
a `connectors/byzdata/src/server.ts` (AC-8.2).

## D26 · Povinné testy PostgreSQL

Při nedostupné databázi se v místním vývoji může přeskočit 78 testů.
V sestavení, které databázi výslovně vyžaduje, by tím ale zmizela kontrola
skutečných dotazů. Ověřili jsme, že na uzavřeném portu před opravou prošly pouze
čtyři testy a příkaz skončil úspěšně i s `POSTGRES_TEST_REQUIRED=true`.
S dostupnou databází prošlo všech 82 testů.

Od T9 kontrola při neprázdné hodnotě `POSTGRES_TEST_REQUIRED` selže,
pokud služba neodpovídá. Jinak zůstane místní běh beze změny.
Testy z ověřeného zdroje zachovají časové pásmo `Europe/Prague`.

Zdroj: T8. `connectors/postgres/vitest.config.ts`,
`connectors/postgres/__tests__/integration/real-database.helpers.ts`,
zkouška v čisté kopii s vypnutou a zapnutou službou (AC-8.3).

## D27 · Doklad o sestavení sedmi knihoven

Kontrola revize a součtu archivu před sestavením prokazuje původ zdrojů.
Před načtením knihoven je třeba zvlášť ověřit úplnost výstupu, licence
a shodu se zvolenou revizí. Chybějící nebo změněný soubor zastaví načtení.

Zdroj: `scripts/package-production.mjs` a místní zkouška T10.

## D28 · Seznam vstupů zátěžových testů

Po odebrání kopií nesmí ani podklady pro zátěžové testy vyžadovat
místní balíčky. Ověříme výběr vstupů. Samotná zátěžová zkouška je mimo
rozsah změny.

Zdroj: kontrola závislostí v T12, AC-8.3.

## D29 · Odmítnutí neúplné knihovny

Google, Outlook, Microsoft Teams a Slack používají `@dxheroes/mcp-runtime`
i mimo CLI. Zkušební balení v režimu `--library` u všech čtyř uspělo, ale
po přesunu se vstupní soubor nenačetl. Při přípravě knihovny proto ověříme,
že v dalších souborech JavaScriptu není odkaz na vynechanou závislost.
Tyto čtyři servery dál používají výchozí režim s CLI.

Kontrola doslovného výskytu může odmítnout i odkaz v komentáři. Případný
omyl opravíme ve zdroji. Kontrola importu všech sedmi přesunutých balíčků
zůstává nutná, protože samotné hledání názvu neověří dostupnost závislostí.

Zdroj: T9. Zkouška `dist/index.js` mimo pracovní prostor,
`connectors/slack/src/client.ts` a kontrola sestaveného kódu všech 15 služeb.

## D30 · Čas na zpracování odpovědi

Když poslední bajt výpisu se 100 000 pohyby dorazil po 19 956 ms, Fio
vrátilo chybu až po 20 476 ms. Při další zkoušce se žádost o zrušení
dostala na řadu až po úspěšné odpovědi. Samotné načtení JSON trvalo
387 ms. Přestávky mezi jednotlivými kroky tuto dobu nezkrátí. Omezení
období by nepomohlo u číslovaného výpisu.

U všech tří služeb proto po načtení odpovědi přesuneme zpracování JSON,
kontrolu hodnot, výpočet a sestavení výsledku včetně kontroly velikosti
do samostatného vlákna. Síť, časový limit a prodleva u Fia zůstanou
v hlavním vlákně. Při zrušení se výpočet ukončí a volající nemusí čekat
na úklid. Přes hranici vlákna se vrátí pouze omezený výsledek nebo
bezpečná chyba. Vlákno nepřevezme prostředí ani spouštěcí volby procesu.

Spuštění vlákna stojí čas a paměť. Omezíme souběh a zachováme jednu
společnou lhůtu. Chybějící modul by se mohl projevit až při prvním
dotazu. Proto vyzkoušíme úspěšná volání všech tří sestavených konektorů
po přesunu i v obrazech. Původních sedm služeb `provider-json` nepoužívá.
Živá banka a publikace obrazů nadále zůstávají mimo rozsah zkoušek.

Zdroj: T9. Nezávislá kontrola S6,
`connectors/fio/src/server.ts` a měření na umělém výpisu v Node.js 22.

## D31 · Zaplněná fronta

Při dvou běžících výpočtech a osmi čekajících odpovědích vrátily všechny
tři konektory pro platná data chybu `INVALID_RESPONSE`. U VIES zároveň
chybělo doporučení zkusit dotaz později. Klient by tak mohl přestat
ověřovat DIČ kvůli dočasnému vytížení serveru.

Při zaplnění fronty vrátíme `SERVICE_BUSY` s `retryable: true`. U Fia
doporučíme počkat 30 sekund, u ČNB a VIES 60 sekund. Požadavek se sám
nezopakuje. U Fia zůstává v platnosti prodleva pro použitý token.
Samostatný kód chyby vyžaduje, aby s ním počítali klienti, kteří rozlišují
jednotlivé příčiny selhání.

Zdroj: T9. `packages/provider-json/src/worker.ts`, zkouška plné
fronty se třemi platnými odpověďmi a jedním zrušeným čtením (AC-5.2, AC-6.1).

## D32 · Dvě hodnoty pod stejným názvem

V odpovědi s `valid: true` a dalším `valid: false` v témže objektu
zachová `JSON.parse` pouze poslední hodnotu. Zkouška s dvojím kurzem
ukázala dva možné výsledky za 2 EUR: 50,32 Kč a 8,10 Kč. Záleželo jen
na pořadí polí. Stejná chyba může změnit i zůstatek na účtu.

V T7 proto u všech tří služeb odmítneme opakovaný název v jednom objektu
s chybou `INVALID_RESPONSE`. Platí to i pro shodné hodnoty a pole, která
nevracíme. Cenou je odmítnutí celé odpovědi i při chybě v takovém poli.
Stejná jména v různých objektech zůstanou přípustná. VIES zachová typy,
aby se například z čísla `100` nestal řetězec `"100"`.

V platném JSON připadá na každý člen objektu jedna dvojtečka mimo řetězce.
Ve vlákně, které odpověď zpracovává, proto porovnáme jejich počet s počtem
členů po načtení. Rozdíl odhalí i přepsání celého vnořeného objektu nebo
zápis téhož názvu pomocí různých únikových sekvencí. Výčet názvů při
zpracování už načteného objektu dřívější hodnotu nevidí.

Zdroj: T7. Kontrola S6,
`connectors/vies/src/response.ts`, zkoušky všech tří služeb
a porovnání s dekodérem v Pythonu, který zachová všechny dvojice.

## D33 · Izolace sestavení a seznam licencí

Sestavení knihoven nesmí převzít přístupové údaje hostitele. Převzaté
závislosti musí být dohledatelné včetně verzí a původních licencí.
Nestačí ověřit jen balíčky přímo uvedené v seznamu konektorů.

Zdroj: T10 a `LICENSES.md` (AC-8.1).

## D34 · Práva k ověřeným souborům v obrazu

Běžící aplikace musí mít právo číst ověřené knihovny, ale nesmí měnit
jejich obsah ani doklad původu. Po omezení práv ověříme také spuštění
obou edic.

Zdroj: místní zkouška T10 podle D27.

## D35 · Zrušení volání a ověření připojení

Po zrušení volání musí hostitel zachovat původní důvod přerušení,
i když knihovna vrátí běžnou chybu služby. Při selhání přenosu průběhu
má přerušit jen příslušné volání. Zrušení nezaručuje vrácení zápisu
u poskytovatele.

Lhůta pro ověření připojení se nevztahuje na dlouhá volání nástrojů.
Pokud poskytovatel na zrušení nereaguje, instance musí zůstat dostupná
až do ukončení rozpracovaného požadavku.

Zdroj: T11, zkoušky přerušení Togglu a předávání průběhu u Gemini.

## D36 · Samostatný překlad pro měření výkonu

Při samostatném překladu pro měření výkonu musí fungovat registrace
stejných sedmi knihoven. V první zkoušce chybělo ověření knihoven
a aplikace se nespustila. Zopakujeme kontrolu registrace bez zátěže.

Zdroj: T11 a T12 (AC-8.3).

## D37 · Úklid závislostí po přesunu

Opravu parseru pro ByzData udržujeme jen zde. Spolu s kopiemi konektorů
odstraníme i nepotřebná oprávnění k instalačním skriptům na straně
hostitele. Po přesunu znovu ověříme čtení HTML v obou edicích.

Zdroj: `patches/domutils@4.1.2.patch`, D19 a T12.

## D38 · Omezení souběhu před odesláním dotazu

V testu s dvanácti účty jsme začali číst všech dvanáct odpovědí současně.
Při plné frontě by další požadavek vyčerpal i interval Fia. Omezíme proto
počet požadavků od odeslání až po ukončení výpočtu na deset pro společnou
instanci `provider-json`. Při dvou běžících výpočtech může zbývajících osm
míst sloužit ke stahování nebo čekání. Jeden pomalý poskytovatel tak může
na dobu do vypršení společné lhůty obsadit celou kapacitu.

Nejdřív se ověří vstup a u Fia stávající prodleva. Při obsazení všech míst
vrátíme chybu podle D31 ještě před odesláním. Takový dotaz nezahájí
prodlevu u banky. Při chybě nebo zrušení před výpočtem se místo uvolní
i tehdy, když služba neodpoví. Spuštěné vlákno drží místo až do ukončení.

Zdroj: F3. Zkouška pomalého čtení v `connectors/fio/__tests__/server.test.ts`.

## D39 · Pokyny pro opakování a výklad výsledku

U obou dotazů Fio se stejný starý kurzor po 30 sekundách opět odmítl.
`STALE_CURSOR` proto vrátí `retryable: false`. Prodleva 30 sekund platí
pro nový dotaz bez kurzoru. Předchozí stránky je nutné zahodit. Při příliš
velkém číslovaném výpisu lze zkrátit období pomocí `fio_get_period`.

U VIES budou vzory zveřejněné v `tools/list` přijímat stejné krajní mezery
jako samotná služba. Kód země a číslo ověří server i po odstranění mezer.
U ČNB popis vysvětlí násobek a den platnosti. Bez násobku by například
uživatel mohl považovat cenu za 100 PHP za cenu jediného pesa.

Zdroj: F4. Zkouška obou kurzorů a schémat přes stdio
a přepočet 200 PHP podle AC-4.2.

## D40 · Ověření při změně knihovny

Při změně revize porovnáme všechna pole nástrojů i metadata knihoven
včetně verzí. F5 mění mezi 148 definicemi pouze popis týdenního výkazu
Togglu. Samostatné testy hostitele musí fungovat po čisté instalaci
i při aktualizaci knihoven. Kontroly závislostí musí zahrnout také
`bun.lock` ověřené revize.

Zdroj: `scripts/connector-contracts.json` a zkoušky F5 a F6.

## D41 · Veřejná historie druhého PR

Samotná úprava poslední verze plánu by ponechala starý text v historii.
Původní záznam včetně úplných posudků jsme proto uchovali pouze místně.
Od výsledku prvního PR sestavíme
historii s týmž výsledným kódem a veřejnou verzí plánu. Zkontrolujeme
rodiče, zprávy i obsah všech nových commitů, otisk zdrojů mimo plán,
schválené zadání a testy. Při jakékoli neshodě zveřejnění zastavíme.

Zdroj: D17 a [podmínky doručení](rollout.md).

## D42 · Umístění otisků

V zadání F5 opravujeme cestu. Soubor `fixtures/image-tools.json` obsahuje
jen názvy. Změnu popisu proto ověříme proti `scripts/connector-contracts.json`,
který čte test obou variant balení. Změna pouhého seznamu názvů by rozdíl
v popisu nezachytila. Nezávisle jsme porovnali všech 148 definic
a sedm sad metadat.

Zdroj: F5. `scripts/package-production.test.mjs`
a nezávislé porovnání definic nástrojů podle D40.

## D43 · Výběr testovací databáze

Stejnou sadu pro PostgreSQL spouštějí i `bun run check` a `bun run test`
z kořene repozitáře. Upozornění umístíme před první příkaz v hlavním
návodu i v pokynech pro přispěvatele. Jinak by čtenář mohl bez vědomého
výběru serveru spustit vytváření a mazání zkušebních databází. Samotné
ověřování spojení ani pravidla pro vynechání testu se nemění.

Zdroj: F5. `package.json`, `scripts/workspace.mjs`,
`connectors/postgres/__tests__/integration/real-database.helpers.ts`.

## D44 · Zámek a odpovídající manifest

Při kontrole přes Bun musí být u `bun.lock` i kořenový `package.json`
ze stejné revize. Bez manifestu vybral Bun nadřazený projekt a část verzí
nekontroloval. Nástroji, který čte zámek přímo, stačí předat jeho cestu.
Obě kontroly musí pokrýt všechny převzaté verze.

Zdroj: F6, porovnání seznamu závislostí s výstupem `bun pm ls --all`.
