---
type: review
title: Kontrola finančních nástrojů a převzetí knihoven
verdict: pass
---

## Rozsah

Změnu instalace a kontrol obrazů jsme samostatně posoudili před sloučením
[prvního PR](https://github.com/DXHeroes/mcp-servers/pull/34). Její výsledek
`c6d627c` je základem druhého PR. Kontrola hostitele podle D8
vycházela z místního archivu. [Výsledky po opravách](log.md) uvádíme
odděleně od původní matice.

## Co kontrolujeme a proč

| Oblast | Důvod |
| --- | --- |
| Splnění zadání | Osm scénářů vyžaduje doklady pro každý z obou repozitářů. |
| Správnost kódu | Čtení výpisů, rozhodnutí registru a souběžné požadavky mají víc chybových stavů. |
| Kvalita testů | Konektory dosud měly dvě různé sady testů. |
| Ochrana přístupových údajů | Banka používá token v cestě. Hostitel předává pravidla přístupu a ověřuje původ knihoven. |
| Údržba | Přibývá sdílený balíček pro odpovědi a obecný adaptér. |
| Výkon | Čtení, čekání ve frontě a výpočet mají společnou časovou mez. |
| Použití nástrojů | Klient podle popisu a chyb volí vstupy, další stránku i dobu do dalšího dotazu. |
| Uložená data | Přechod i návrat musejí zachovat identitu uživatele, připojení a omezení profilu. |
| Provoz | Mění se příprava závislostí, CI a sestavení obou edic. |
| Přesnost návodů | Vývojář musí být schopen sestavit a spustit příklady v čisté kopii. |
| Čísla a výpočty | Výsledek závisí na přesnosti částky, datu a násobku kurzu. |
| Jazyk a srozumitelnost | Uživatelé mají rozumět omezením a pokynům v návodech. |
| Shoda mezi výstupy | Katalog, obraz a hostitel mají zachovat dohodnutá rozhraní a verze. |
| Veřejná distribuce | Zkontrolujeme oddělení obou historií, licence a obsah předávaných souborů. |

## Původní posudky

Ve 14 posudcích nebyla žádná kritická připomínka. Níže je všech 11
důležitých a 16 drobných připomínek včetně překryvů. Úplná znění,
protokoly a podrobná matice zůstávají v [místním záznamu podle D41](decisions.md#d41--veřejná-historie-druhého-pr).
Tento záznam se s veřejnou historií nepřenáší.

### Důležité připomínky

| Posudek | Zjištění | Jak jsme s ním naložili |
| --- | --- | --- |
| Jazyk 1 | Návod Flexi uváděl jinou implementaci. | F5 vysvětluje převzetí stejné knihovny a samostatné ověření hostitele. |
| Jazyk 2 | Toggl sliboval datum i při nesouladu délky řádku s obdobím. | F5 upřesnila podmínku pro `days` i náhradní postup přes podrobný výkaz. |
| Použití 1 | Klient mohl stále opakovat dotaz se zastaralým kurzorem. | F4 vrací `retryable: false`. Klient zahodí stránky a po 30 sekundách začne bez kurzoru. |
| Souběh 1 | Fronta omezovala jen výpočty. Stahování dalších výpisů po 16 MiB mohlo pokračovat bez omezení. | F3 rezervuje místo před odesláním. Deset míst zahrnuje i čekání na hlavičky a tělo. |
| Katalog 1 | Návod Fia kombinoval token v souboru s nabídkou vyžadující `api_key`. Předaný token má přednost. | F5 rozlišuje předání přes katalog a pevný účet v režimu `none/shared`. |
| Návody 1 | Bez účtu nešlo podle návodu spustit oba dotazy Fia. | F5 přidala ukázku s umělými údaji a prodlevou. Ověřili jsme i výsledky. |
| Návody 2 | Až za příkazem se čtenář dozvěděl, že testy mohou vybrat dostupný PostgreSQL a vytvářet i mazat databáze. | F5 a F6 přesunuly pokyny k výběru dočasné databáze a oprávněním před příkazy. |
| Údržba 1 | Po přesunu chyběly závislosti konektorů v kontrolách při PR i v pravidelných kontrolách. | F6 zahrnula ověřený zámek do obou kontrol. D44 vysvětluje, kdy je nutný také manifest. |
| Historie 1 | Starší verze plánu popisovaly složení distribucí hostitele. | F7 ponechala původní historii jen v místní záloze. Veřejná větev začíná výsledkem prvního PR. |
| Historie 2 | V plánu zůstaly provozní údaje, původní práva a postup ověření nasazení hostitele. | F7 oddělila provozní podklady od veřejného popisu požadavků a výsledků. Zkontrolovali jsme i obsah historie. |
| Provoz 1 | Samostatné testy verzí a licencí selhávaly po čisté instalaci i po změně revize. | F6 doplnila přípravu knihoven. V obou případech prošlo všech 495 testů. |

### Drobné připomínky

| Posudek | Zjištění | Jak jsme s ním naložili |
| --- | --- | --- |
| Jazyk 1 | Návod Fia zaměňoval odmítnutí předčasného dotazu s čekáním na výpočet a opakoval upozornění na prodlevu. | F3 oddělila obě situace v popisu limitů. |
| Jazyk 2 | U číslovaného výpisu nelze po HTTP 413 přímo zkrátit období. | F4 doporučuje `fio_get_period`. |
| Jazyk 3 | Popis ČNB zaměňoval platnost a zveřejnění kurzu a používal centy. | F4 vysvětluje `validFor` a zaokrouhlení na dvě desetinná místa. |
| Jazyk 4 | Návod Gemini uvádí tři identifikátory včetně nedostupného modelu. | Odloženo. Dva používané modely uvádí [porovnání](context.md#kompatibilita). |
| Použití 1 | Menší `limit` nezmenší odpověď banky ani při překročení limitu velikosti. | F4 vysvětluje rozdíl v obou chybových hlášeních. |
| Použití 2 | V `tools/list` chyběl význam násobku ČNB. | F4 uvádí jednotkový kurz `rate / amount`. |
| Souběh 1 | Místo všech 22 projektů by šlo překládat jen vybrané knihovny a jejich závislosti. | Odloženo. Časovou úsporu jsme neměřili. |
| Katalog 1 | Orientační odhady ceny výzkumu Gemini se liší. | Odloženo. Cenu ani placené volání jsme neověřovali. |
| Katalog 2 | Nebyl zřejmý rozdíl mezi typy roku a čísla výpisu na vstupu a výstupu. | Příklad ve F5 ukazuje čísla na vstupu a řetězce na výstupu. |
| Návody 1 | Návod Flexi nesprávně popisoval původ knihovny. | Vyřešeno ve F5 společně s první jazykovou připomínkou. |
| Údržba 1 | Při budoucí změně požadavků na Bun nebo Node.js by mohlo sestavení použít starší verzi. | Automatické porovnání verzí odloženo. Při kontrole se požadavky shodovaly. |
| Údržba 2 | `test:watch` může použít starý `dist/worker.js`, v čisté kopii soubor chybí. | Průběžný překlad odložen. `bun run test` v kořeni nejprve sestaví projekty. |
| Správnost 1 | Vzory obou polí VIES odmítaly krajní mezery, které server přijímal. | F4 sjednotila vzory a doplnila kontrolu zveřejněného schématu. |
| Testy 1 | Všech pět sad Merku nahrazuje DNS, ale jen jedna přítomnost náhrady kontroluje. | Společná kontrola odložena. Ve třech pořadích žádná sada skutečné DNS nepoužila. |
| Testy 2 | Chyběl úspěšný případ s maximální stránkou 100 pohybů. | Po samostatné zkoušce pokrývá obě stránky také test `restarts %s after a stale cursor in bank order` ve F4. |
| Provoz 2 | Návod na aktualizaci opomíjel vliv verze na otisk metadat. | F6 doplnila kontrolu rozdílů při změně revize. |

### Ostatní výsledky a odložené kontroly

- Ochrana dat a připojení: kontrola nenašla další závadu. Výběr polí,
  odmítnutí odraženého tokenu, pravidla přesměrování a oddělení uživatelů
  odpovídají S3, S6 a D25. Při přechodu i návratu se zachovaly vazby
  profilů a výchozí zákaz destruktivních operací PostgreSQL. Ověřili jsme
  náhled migrace, odmítnutí cíle i návrat po změně přístupových údajů.
- Použití a správnost: obě čtení Fia podporují pokračování. U pěti nástrojů
  souhlasily anotace a obě podoby výsledku. VIES rozlišuje chybné DIČ
  a výpadek. Flexi zachovává význam obou polí a Gemini návaznost dotazů.
  Kontrola hostitele potvrdila předání kontextu, odmítnutí nepodporovaného
  pokračování a bezpečné uzavření instancí.
- Přesnost a souběh: výsledky ČNB, data a symboly Fia, odpovědi VIES
  i kalendářní hranice Togglu souhlasily. Opakované načtení výpisu bez
  ukládání a dvojí čtení kurzů kvůli typům a přesnosti zůstávají záměrné.
  Společná lhůta zahrnuje čekání i výpočet. Vlákno drží místo až do ukončení.
  Ověření připojení má vlastní lhůtu podle D35.
- Katalog, návody a údržba: všech 11 nabídek odpovídalo verzím a adresám.
  Pět nových nástrojů patří do samostatných serverů. Ukázková vzdálená
  služba neurčuje verzi vestavěné knihovny. Oddělené kontroly definic
  a vlastní instance kitu zůstávají podle D15. Příklady ČNB a VIES prošly.
- Testy, historie a provoz: podklady potvrdily licence včetně ISC a oznámení
  kitu, původ souborů i kontrolu databázových dotazů. Při běžném sestavení
  se knihovny připraví automaticky. Přímé spuštění dílčích testů může
  vyžadovat přípravu zvlášť. Kontrola historie před F7 nezjistila další
  únik přístupových údajů. Původní chyby prohlížeče uvádí [záznam](log.md).
- Splnění zadání: dílčí posudky vycházely i ze zdrojů a uložených výsledků.
  Živý účet Fio, placený výzkum, zátěžová zkouška a publikace obrazů jsou
  mimo rozsah. Veřejný archiv druhého PR, nové čisté sestavení, CI po
  sloučení a beta čekají na [doručení](rollout.md).

## Nezávislé ověření před opravami

Z 207 kontrol pro 24 kritérií jich 189 uspělo. Patnáct vedlo k opravám,
dvě vyžadují doručení a jedna potvrdila původní chyby testů prohlížeče.
Tabulka zachycuje stav před F3 až F7. [Průběh oprav](log.md) uvádí
výsledky opakovaných zkoušek.

| Kritérium | Kontrol | Rozhodující výsledek | Závěr |
| --- | ---: | --- | --- |
| AC-1.1 | 5 | Dvě čisté instalace, 18 původních a čtyři nové projekty. | Splněno |
| AC-1.2 | 6 | Stejná množina projektů při překladu i testech, 1 987 testů ve Vitestu a 124 v Node.js bez vynechání. | Splněno |
| AC-1.3 | 9 | Samostatná CRM, dva správci balíčků, odmítnutí chybějících i rozporných souborů. | Splněno |
| AC-1.4 | 6 | Oba postupy vydání odmítly chybějící architekturu, podpis i kontrolu původu. | Splněno |
| AC-2.1 | 6 | Přesun, licence, závislosti a běh bez práv správce. | Splněno |
| AC-2.2 | 9 | Lokálně 21 cest v každé verzi HTTP a 11 spojení stdio. | Zopakovat v CI |
| AC-2.3 | 11 | Odmítnutí záměn, skutečný dotaz do databáze, místní TLS a úklid při chybě. | Splněno |
| AC-3.1 | 9 | Dvě cesty GET, žádné odeslání při chybném vstupu. | Splněno |
| AC-3.2 | 14 | Sto a jeden pohyb po stránkách 100 a 1. Starý kurzor dvakrát vrátil stejnou chybu. | F4 |
| AC-3.3 | 10 | Rozlišení 29 999 a 30 000 ms. U číslovaného výpisu nelze přímo zkrátit období. | F4 |
| AC-3.4 | 5 | Přesměrování ani odražené hodnoty neodhalily umělý token. | Splněno |
| AC-4.1 | 7 | Platnost všech 155 kurzů souhlasí. Klient potřebuje znát násobek. | F4 |
| AC-4.2 | 8 | Všech 1 240 nezávislých přepočtů a 11 hraničních výpočtů souhlasí. | Splněno |
| AC-5.1 | 7 | Ověřeno 28 kódů. Vzory obou polí odmítají krajní mezery, které nástroj přijímá. | F4 |
| AC-5.2 | 10 | Třináct odpovědí registru. Při rozporu nedojde k rozhodnutí o DIČ. | Splněno |
| AC-6.1 | 15 | Limity jednotlivých těl a výsledků fungují. Všech 12 pomalých čtení začalo současně. | F3 |
| AC-6.2 | 6 | Na stejných obrazech 12 volání Fio, 19 ČNB a 25 VIES. | Splněno |
| AC-6.3 | 8 | Všech osm výběrů služeb. Chybí spustitelné dotazy Fio a odlišení dvou nastavení přístupu. | F5 |
| AC-7.1 | 5 | Nesouhlasící řádky zůstaly beze změny. Popis přitom sliboval datum u každého řádku. | F5 |
| AC-7.2 | 6 | Tři zdroje, tři pořadí testů, žádný dotaz na skutečné DNS. | Splněno |
| AC-7.3 | 7 | Porovnáno 148 definic. Návod Flexi uvádí jiný původ knihovny. | F5 |
| AC-8.1 | 12 | Místní archiv ověřen. Chybí kontrola převzatého zámku a oddělení interních záznamů. | F6, F7 a doručení |
| AC-8.2 | 13 | Přechod i návrat zachovaly data všech testovacích připojení. Dvě původní chyby testů prohlížeče. | Výchozí stav |
| AC-8.3 | 13 | Dvacet změn odmítnuto. Při samostatném spuštění selhaly kontroly verzí a licencí. | F5 a F6 |

## Opakované ověření po opravách

Z 207 kontrol jich po F3 až F7 prošlo 204. U všech 15 bodů, které vedly
k opravám, jsme porovnali původní a nový výsledek. Zbývají tři případy:

- AC-2.2: 53 místních spojení prošlo. Běh pro 15 obrazů na GitHubu vyžaduje nový PR.
- AC-8.1: Shodu zdrojů jsme ověřili na místním archivu. Skutečný archiv
  výsledku poskytne GitHub až po sloučení.
- AC-8.2: Původní sada v prohlížeči dál vykazuje [dvě stejné chyby](log.md#omezení-výsledků).
  V oddělené kopii prošlo všech 29 scénářů.

## Výsledek nezávislé kontroly

První hodnotitel porovnal všech 27 připomínek s opravami F3 až F7.
Ověřil opravu všech 11 důležitých a deseti drobných připomínek.
Šest drobných bodů zůstává odložených z důvodů v tabulce výše.
Další závadu v opravách nenašel.

Dne 26. prosince 2026 druhý hodnotitel potvrdil úplnost. U všech 24 kritérií porovnal
jednotlivá tvrzení s výsledky, kódem a původními posudky. Znovu
přepočítal 1 240 částek podle 155 kurzů ČNB. Nenašel chybějící důkaz
pro tuto fázi, opomenutou oblast ani připomínku bez rozhodnutí.
Potvrdil i tři výjimky uvedené výše. Změny mohou pokračovat
podle [postupu doručení](rollout.md).
