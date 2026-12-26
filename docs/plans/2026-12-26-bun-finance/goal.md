---
type: goal
title: Jedno místo pro vývoj a ověření serverů MCP
---

## Zadání a problém

Převést celý repozitář mcp-servers na Bun a přidat Fio banku a další
služby, které se dají automaticky otestovat. Odstranit staré kopie
konektorů z Gateway a vyjít přitom z její větve s Bunem. Při souběžné
údržbě už se obě sady rozešly. Například u týdenního výkazu Togglu by
uživatel při prosté výměně přišel o data jednotlivých dnů.

Doslovné zadání a údaje k rozpracovaným větvím zůstávají v místním
záznamu. Tato verze shrnuje dohodnutý rozsah pro veřejný repozitář.

## Cíl

Vývojář nainstaluje závislosti a spustí kontroly přes Bun. Uživatelé MCP
získají přístup k údajům z Fio banky a k dalším službám, jejichž chování
jde ověřit automaticky bez přístupu k produkčnímu účtu. Každý vlastní
konektor má mít jediný zdrojový kód v tomto repozitáři.

## Jak poznáme výsledek

1. Čistá instalace přes Bun funguje v pracovním prostoru i po vyjmutí
   samostatné CRM šablony. Aplikace dál spouští Node.js. Stávající testy
   ve Vitestu a v Node.js zůstávají součástí kontrol.
2. CI spustí každý obraz a klient MCP získá očekávané nástroje ze všech
   podporovaných rozhraní. Před rozšířením jde o 12 obrazů konektorů
   s 18 cestami HTTP a osmi vstupy stdio. Po rozšíření jich bude 15,
   21 a 11. Katalog, společný obraz a samostatná šablona mají vlastní testy.
3. Fio zpřístupní pohyby a zůstatky za období a výpis podle roku a čísla.
   ČNB vrátí denní kurzy a přepočte částku na koruny. VIES ověří DIČ
   a rozliší neplatné číslo od výpadku služby. Všechny nástroje jen čtou.
4. Gateway sestaví ze zvolené revize pouze sedm stávajících konektorů.
   Jejich připojení, oprávnění i profily fungují bez změn uložených dat.
   Kontrola v CI zabrání návratu lokálních balíčků. Navazující PR počká
   na začlenění výchozí větve. Po sloučení úklidu ověříme betu.

## Hranice

Žádné platby, posuny zarážky Fio, skutečné bankovní údaje, placené výzkumy,
zápisy do produkčních dat ani automatické přidávání připojení. Bez změny
schématu katalogu, bez aktivace dalších služeb ve společném obrazu, bez
publikace či nasazení obrazů mcp-servers. Nepřebíráme vydání cizích změn
Gateway ani vydání stabilní verze. Obecné adaptéry protokolů, vzdálené
předvolby a testovací servery zůstávají v Gateway.

## Pojmy

- **Konektor** je balíček pro jednu službu nebo skupinu služeb v jednom obrazu.
- **Vestavěné připojení** načítá balíček přímo v procesu Gateway podle stálého ID.
- **Zarážka** určuje, odkud Fio při dalším dotazu načítá nové pohyby.
- **Ověřená revize** je konkrétní commit a kontrolní součet jeho staženého obsahu.
