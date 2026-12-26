---
type: log
title: Průběh změny
---

## Závěrečná kontrola

- 2026-12-26 Dva nezávislí hodnotitelé potvrdili [opravy a úplnost](review.md#výsledek-nezávislé-kontroly).
  V dalším čistém běhu po F7 prošlo 1 992 testů ve Vitestu a 125 v Node.js.
  V těchto počtech je i 78 testů se skutečnou dočasnou databází. U prvního
  PR je GitHub bez dostupného PostgreSQL přeskočil jak [před sloučením](https://github.com/DXHeroes/mcp-servers/actions/runs/51959856736),
  tak [po něm](https://github.com/DXHeroes/mcp-servers/actions/runs/51960261530).
  V obou bězích na GitHubu prošlo 1 673 testů ve Vitestu a 107 v Node.js.
- 2026-12-26 F7: Větev vychází přímo z výsledku prvního PR. Ověřili jsme
  rodiče, autora, zprávu i obsah commitu. Všech 507 souborů mimo plán se
  shoduje s otestovanou verzí včetně práv ke spuštění. Platí původní
  schválení 24 kritérií. Kontroly z [testovací strategie](test-strategy.md)
  prošly. Hostitel přečetl všech 522 souborů místního archivu. Výsledky
  [opakované kontroly](review.md) zahrnují i obě edice po F6.

## 26. prosince 2026 · Bun a obrazy

Po T4 jsme ověřili dvě čisté instalace. U původních 18 projektů
jsme porovnali 254 verzí závislostí a u samostatné šablony CRM dalších 51.
Po F1 prošlo 1 751 testů ve Vitestu a 107 v Node.js. Obrazy nabídly
225 názvů nástrojů na 18 cestách HTTP a 149 přes osm vstupů stdio.
Kontrola odmítla všech šest záměrně pozměněných výsledků.

[PR 34](https://github.com/DXHeroes/mcp-servers/pull/34) prošel
[kontrolami před sloučením](https://github.com/DXHeroes/mcp-servers/actions/runs/51959856736)
i [po sloučení](https://github.com/DXHeroes/mcp-servers/actions/runs/51960261530).
Na `c6d627c` prošlo 44 spojení. Před T5 jsme porovnali všech 446 souborů
mimo plán s výsledkem prvního PR. Obsah se shodoval (D17).

## Finanční konektory a knihovny

- T5: Po zpoždění hlaviček o pět sekund druhá instance Fia odmítla dotaz
  po 29 999 ms a přijala ho po 30 000 ms. Stejná hranice platila po chybě
  a zrušení. Ověřili jsme také změnu pozice kurzoru (D22 a D24).
- T6: U 155 kurzů z pěti lístků ČNB souhlasilo 1 240 přepočtů s nezávislým
  výpočtem pomocí `Decimal`. Za 200 PHP vyšlo 84,09 Kč.
  Pro neděli 5. ledna 2025 platil kurz z pátku 3. ledna.
- T7: U VIES jsme ověřili všech 28 kódů zemí a 13 uložených odpovědí.
  Ve čtyřech veřejných zkouškách s umělými údaji měly platné i neplatné
  DIČ, výpadek a překročení limitu stejný stav HTTP 200.
- T8 a F2: Po přesunu souhlasilo devět týdenních výkazů a dvě stránky
  rejstříku. Merk a Fakturoid prošly ve třech pořadích bez skutečného DNS.
  U čtyř konektorů jsme ověřili síťová pravidla hostitele a zrušení volání.
- T9: Oba způsoby balení zachovaly 148 nástrojů sedmi knihoven. V čisté
  kopii prošlo dvakrát 1 987 testů ve Vitestu a 124 v Node.js.
  Na 21 cestách HTTP souhlasilo 230 názvů nástrojů v každé verzi protokolu,
  na 11 vstupech stdio dalších 154. Celkem šlo o 53 spojení s 15 obrazy.
  Na stejných obrazech prošlo proti místním službám přes TLS 12 volání
  Fia, 19 volání ČNB a 25 volání VIES.

Kontrola S6 odhalila dvě chyby. Zpracování výpisu pokračovalo po vypršení
lhůty. Po přesunu výpočtu do vlákna šlo práci přerušit i po dočtení těla
(D30). Druhá chyba dovolovala přepsat údaj opakováním názvu v JSON.
Po opravě T7 obě varianty čtení přijaly 1 561 jednoznačných příkladů
a odmítly všech 1 500 s opakovaným názvem (D32).

## Přechod a návrat

T10 až T12 jsme ověřili s místním archivem. Dvě sestavení se shodovala,
tři poškozené archivy kontrola odmítla. Obě edice zachovaly 148 definic
nástrojů. Při přechodu i návratu se zachovala data, vazby na profily
a oprávnění všech 20 testovacích připojení. Ověřili jsme také náhled
migrace, odmítnutí neslučitelného cíle a návrat. Kontroly odmítly všech
20 chybných změn registrace a závislostí.

## Opravy po kontrole

- F3: Ve dvou sériích po 13 dotazech se zpožděnými hlavičkami odešlo
  pokaždé deset. Po zrušení se uvolnilo všech deset míst. Při plné frontě
  neodešel žádný ze tří dalších požadavků. Odmítnutí nespustilo prodlevu Fia.
- F4: U obou výpisů po změně pořadí pohybů vrátilo Fio `retryable: false`.
  Po 30 sekundách uspělo nové čtení bez kurzoru. Dva výpisy po 115 000
  pohybech prošly, odpověď o bajt nad 16 MiB konektor odmítl. Klient ověřil
  vzory VIES a popis násobku a data platnosti ČNB.
- F5: Oba příklady Fia prošly bez sítě s odstupem 30,07 sekundy. Ověřili
  jsme typy výsledků i obě nabídky katalogu. Z 148 definic se změnil jen
  popis týdenního výkazu Togglu. S dočasnou databází prošlo 309 testů
  PostgreSQL. Bez ní prošlo 231 a 78 se přeskočilo. Při nastaveném
  `POSTGRES_TEST_REQUIRED` nedostupná databáze zastavila testy i při
  hodnotě `false`.
- F6: Po čisté instalaci i se zastaralými podklady prošlo všech 495 testů
  distribuce. Kontroly závislostí zahrnuly všech 82 převzatých verzí.
  Prošlo také pět příkazů z návodu a 309 testů PostgreSQL. V obou edicích
  se při opakování shodly výsledky 162 čtení a 18 odmítnutí. Bez osobního
  tokenu služba žádný dotaz nedostala. Po doplnění přístupů získal každý
  uživatel své údaje.

## Omezení výsledků

Ve výchozí i upravené verzi hostitele selhaly stejné dva testy prohlížeče.
Devět scénářů prošlo a 18 se kvůli chybám nespustilo. Všech 29 prošlo
pouze v oddělené kopii s upraveným výběrem profilu, uživatele a ovládacích
prvků. Původní testy jsme neměnili.

Při F6 občas selhal i test nečinného spojení SSE. V obou verzích mohl
klient ukončit čtení po uvolnění odpovědi z paměti. V oddělené kopii
s uchovanou odpovědí prošlo 12 běhů po 16 případech. Při opakování celé
nezměněné sady bez mezipaměti prošlo 12 964 testů ve Vitestu a 526 v Node.js.

Veřejný archiv druhého PR, CI po jeho sloučení a běžící beta jsou dosud
neověřené. Pořadí dalších kontrol určuje [postup doručení](rollout.md).

## 26. prosince 2026 · Závěrečná zpráva

Ve 21:58:58 UTC prošly po nezávislé kontrole všechny čtyři příkazy
z [testovací strategie](test-strategy.md). [Zpráva](report.md) zachycuje
stav před otevřením druhého PR. Od poslední kontroly kódu se změnily
jen dokumenty plánu.
