---
type: rollout
title: Pořadí tří PR a návrat k předchozí verzi
---

## Podmínky každého sloučení

Zkontrolovat změny proti skutečné cílové větvi. Doložit pro konkrétní
commit čistou instalaci, úplnou sadu kontrol, nezávislou kontrolu změn,
úspěšné GitHub Actions a požadovaná schválení. Při změně výsledku po
aktualizaci základu vše zopakovat. Sloučit jen zkontrolovanou revizi,
ověřit cílovou větev a úspěšný běh po sloučení. Do veřejných změn nepatří
neveřejný kód, údaje relací, interní odkazy ani provozní údaje.

V mcp-servers při každém PR spustit i `bun run check:images`. Nevytvářet
tagy, nepublikovat obrazy, neměnit běžící služby. Vydání obrazů se spouští
samostatným tagem podle `.github/workflows/release.yml`.

## 1. Bun a obrazy

[PR 34](https://github.com/DXHeroes/mcp-servers/pull/34) zahrnul T1 až T4
a F1. Po sloučení do `main` prošlo všech 44 spojení s 12 obrazy
([běh CI](https://github.com/DXHeroes/mcp-servers/actions/runs/51960261530)).
Základem druhého PR je `c6d627c`. Před T5 se větev lišila pouze plánem.

## 2. Finanční konektory

Po F3 až F6 porovnat zdroje s ověřenou verzí. Podle D17 a D41 projít
obsah, zprávy a rodiče všech nových commitů i platnost schválení.
Při neshodě zastavit zveřejnění. Zopakovat kontroly včetně 15 obrazů,
pěti nových nástrojů a kompatibility sedmi knihoven. Pro místní zkoušky
hostitele jsme použili archiv z pracovní větve.

Druhý PR `feat/finance-connectors` → `main` zahrne finanční konektory,
úpravy sdílených knihoven a veřejný plán. Převod na Bun už je v `main`.
Po nezávislé kontrole dopadů na Gateway a splnění podmínek sloučení
porovnat zdroje na `origin/main` s otestovanou verzí.

## 3. Převzetí v Gateway

1. Po sloučení druhého PR ověřit CI a stáhnout veřejný archiv výsledné
   revize `main`. Před přijetím kontrolního součtu porovnat zdroje
   s ověřeným obsahem. Při rozdílu zastavit převzetí a prověřit změnu.
2. Z veřejného archivu zopakovat čisté sestavení obou edic bez místní kopie
   zdrojů, všechny kontroly S8 a nezávislou kontrolu změn. Dvě původní chyby
   prohlížeče vykázat zvlášť. Upravená zkušební kopie nenahrazuje původní testy.
3. Otevřít navazující PR proti větvi s Bunem podle D8. Do rozpracované
   větve ho neslučovat. Po začlenění základu přenést jen vlastní změny
   na aktuální `main` hostitele a upravit cíl PR. Při nejasném původu
   změn nebo zrušení základu integraci zastavit.
4. Porovnat mezitím přidané změny konektorů a zachovat jejich chování
   i testy. Zopakovat kontroly proti novému základu. Pokud by přechod
   vyžadoval přepis uložených dat, změnu neslučovat.
5. Po sloučení ověřit revizi běžící bety, registraci všech sedmi konektorů
   a výpis nástrojů ve stávajícím připojení. Nespouštět placené
   operace ani zápisy. Případná chybějící oprávnění uvést u výsledku.

## Návrat

- Před sloučením zastavit dotčený PR. Při neshodě rozhraní ponechat starou
  cestu dostupnou v původní větvi. V nové verzi nesmí vzniknout tichý
  přechod na jiný transport nebo na přístupové údaje někoho jiného.
- U mcp-servers lze vrátit druhý PR samostatně. Před návratem prvního
  odstranit závislé změny druhého PR nebo doložit funkční kombinaci.
  Návrat v `main` sám nezmění verzi připnutou v Gateway.
- Při potížích v betě zastavit další vydávání. Před dalším zásahem
  vyžádat potvrzení. Při první výměně vrátit celý PR hostitele včetně
  původních balíčků. Při pozdější aktualizaci stačí obnovit předchozí
  ověřenou revizi knihoven. Zopakovat kontroly z bodu 5. Obnova databáze
  není součástí tohoto postupu.
