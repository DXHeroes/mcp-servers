---
type: plan-state
title: Bun a finanční konektory MCP
tier: full
kind: code
phase: report
status: done
branch: feat/finance-connectors
base: main
target: main
delivery: merge-main
advisors: enabled
updated: 2026-12-26
---

## TLDR

[První PR](https://github.com/DXHeroes/mcp-servers/pull/34) převedl
instalaci a spouštění příkazů na Bun. Od `c6d627c` spouští CI i každý
obraz konektoru. Druhý PR přidá pět nástrojů pro čtení výpisů Fio,
kurzy ČNB a ověření DIČ ve VIES. Samostatné servery dál běží na Node.js.
[Závěrečná zpráva](report.md) shrnuje výsledky všech 24 kritérií
a ukazuje, které kontroly je třeba zopakovat po sloučení.

## Stav a otevřené body

V čisté kopii po opravách F3 až F5 dvakrát prošlo 1 992 testů ve Vitestu
a 125 v Node.js. U 15 obrazů jsme ověřili 53 spojení a 56 volání nových
nástrojů. Fio jsme zkoušeli na umělých výpisech. U ČNB jsme nezávisle
přepočítali 1 240 částek. U VIES jsme ověřili také odpovědi testovací
služby Evropské komise.

Při místním přechodu na sedm knihoven i při návratu zůstala připojení
a oprávnění v Gateway beze změny. Po F6 prošla i kontrola závislostí.
Dva původní testy prohlížeče dál selhávají. [Výsledky](log.md) odlišují
běh původní sady od zkoušky v upravené kopii.

Ve veřejné historii se všech 507 souborů mimo plán shoduje s otestovanou
verzí. [Nezávislá kontrola](review.md#výsledek-nezávislé-kontroly)
potvrdila opravy i úplnost podkladů pro druhý PR.
Po sloučení ověříme CI, veřejný archiv a čisté sestavení hostitele.
Betu ověříme až po začlenění výchozí větve s Bunem a sloučení navazující
změny podle [postupu doručení](rollout.md).

| Požadavek | Kde se ověří | Úkoly |
| --- | --- | --- |
| Instalace, šablony, automatické kontroly a vydávání přes Bun | S1 | T1, T2, T4 |
| Spuštění všech obrazů a seznam nástrojů | S2 | T2 až T4 |
| Pohyby, zůstatky a výpisy Fio pouze pro čtení | S3, S6 | T5, T9 |
| Kurzy a přepočet na Kč | S4, S6 | T6, T9 |
| Ověření DIČ a rozlišení výpadku | S5, S6 | T7, T9 |
| Jediný zdroj sedmi původních konektorů | S7 | T8, T9, T11 |
| Zachování připojení, kontrola původu a odebrání kopií v Gateway | S8 | F2, T10 až T12 |
| Dva postupné PR a navazující PR s ověřením bety | S1 až S8 | [Podmínky doručení](rollout.md) |

## Podklady

- [Cíl a zadání](goal.md)
- [Odpovědi na otázky](questions.md)
- [Rozhodnutí](decisions.md)
- [Ověřená rozhraní a rozdíly mezi verzemi](context.md) vysvětlují, odkud pocházejí testovací příklady.
- [Rozhraní nástrojů a balíčků](interfaces.md) určují údaje, které smějí projít mezi systémy.
- [Scénáře a kritéria](stories.md)
- [Úkoly a soubory](tasks.md)
- [Automatické kontroly](test-strategy.md)
- [Pořadí PR, ověření bety a návrat](rollout.md) odděluje doručení v obou repozitářích.
- [Průběh](log.md)
- [Závěrečná kontrola](review.md)
- [Výsledky, meze ověření a postup pro správce](report.md)
- [Předání během plánování](handoffs/handoff-2026-12-26-1236.md)
- [Předání k implementaci](handoffs/handoff-2026-12-26-1349.md)
- [Předání ke kontrole](handoffs/handoff-2026-12-26-2055.md)
- [Předání k doručení](handoffs/handoff-2026-12-26-2256.md)
