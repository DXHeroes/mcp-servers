---
type: questions
title: Rozsah a způsob doručení
---

## Kolo 3 · Základ větve Gateway

### Q8 · Jak postupovat, pokud větev s Bunem při dokončení úklidu ještě nebude v main?

Goal: Úklid vychází z větve s Bunem. Začlenění jejího základu má vlastní postup.

- [x] A) Otevřít PR proti větvi s Bunem. S integrací do main a ověřením bety počkat, až se základ dostane do main (doporučeno).
- [ ] B) Ověřit úklid na větvi s Bunem a přenést jen tento rozdíl i na dnešní main s pnpm. Ověřit obě varianty a do bety vydat jen úklid.

Rozhodnuto: A. Navázat na rozpracovaný PR s Bunem.

## Kolo 2 · Stávající připojení a nové servery

### Q3 · Jak doručit úklid Gateway?

Goal: Po sloučení ověříme betu. Stabilní vydání má vlastní postup.

- [x] A) Po prokázání kompatibility, nezávislé kontrole a zeleném CI sloučit, potom ověřit nasazení (doporučeno).
- [ ] B) Založit draft PR a skončit před sloučením.
- [ ] C) Ponechat změny lokálně.

Poznámka: Ověřili jsme, že se dohoda týká bety.

Rozhodnuto: A. Sloučit úklid a ověřit nasazenou betu. Stabilní vydání se nemění.

### Q4 · Jak má Gateway získat dosavadních sedm serverů?

Goal: Zdrojový kód má být na jediném místě. Stávající připojení, včetně spravovaných, musí přežít odstranění kopií. Pouhá aktualizace katalogu je nepřevede. Varianta A vyžaduje kontrolu původu balíčků při sestavení a testy kompatibility, B vyžaduje i dostupné vzdálené služby.

- [x] A) Při sestavení použít ověřenou revizi mcp-servers a ponechat existující vestavěná připojení a katalog beze změny (doporučeno).
- [ ] B) Ukončit i vestavěný provoz. Nejdřív doložit přechod všech připojení na vzdálené služby, včetně spravovaných a možnosti návratu.

Rozhodnuto: A. Použít ověřenou revizi při sestavení.

### Q5 · Jaké funkce přidat do první sady finančních serverů?

Goal: Nové nástroje mají být použitelné pro fakturaci a ověřitelné bez skutečného bankovního účtu. Fio vyžaduje pro živý test účet.

- [x] A) Fio pro čtení pohybů, zůstatků za období a výpisů podle čísla, ČNB pro kurzy a přepočet na Kč, VIES pro ověření DIČ (doporučeno).
- [ ] B) Stejná sada se zúžením Fia na pohyby a zůstatky za období.

Rozhodnuto: A. Včetně číslovaných výpisů.

### Q6 · Má na Bun přejít i Gateway?

Goal: Přechod mcp-servers na Bun je potvrzen. Další změna balíčkovače by měla samostatný dopad na vývojáře, CI a vydávání Gateway.

- [ ] A) Ponechat zde pnpm a nabídku odložit o 90 dní (doporučeno).
- [ ] B) Převést i Gateway v dalším samostatném PR.
- [ ] C) Ponechat zde pnpm a přechod v tomto projektu znovu nenabízet.
- [x] D) Převod Gateway už řeší jiný PR.

Poznámka: Přechod hostitele na Bun už má samostatný PR.

Rozhodnuto: D. Nezakládat duplicitní převod. Podle následného upřesnění zadavatele má úklid vyjít z větve s Bunem.

### Q7 · Má CI Gateway hlídat, že nikdo nepřidá zpět lokální kopii?

Goal: Testy mají odhalit i budoucí návrat kopií nebo změnu registrace.

- [x] A) Přidat kontrolu lokálních implementací a očekávaných identifikátorů při sestavení (doporučeno).
- [ ] B) Opravit návody a ověřit přesun jednorázově, bez této dodatečné kontroly.

Rozhodnuto: A. Trvalá kontrola v CI.

## Kolo 1 · Doručení a kontrola obrazů

### Q1 · Jak doručit migraci a nové servery v mcp-servers?

Goal: Obě části se dají nasadit samostatně. Volba určuje, kde práce skončí.

- [x] A) Po testech, nezávislé kontrole a zeleném CI sloučit oba PR postupně do `main` (doporučeno).
- [ ] B) Otevřít dva návrhy PR a ponechat je k ručnímu sloučení.
- [ ] C) Ponechat změny v lokálních větvích.

Rozhodnuto: A. Bez publikace obrazů a bez nasazení.

### Q2 · Pro které konektory má CI spouštět obrazy a číst seznam nástrojů?

Goal: Přechod z příkazu `pnpm deploy` ovlivní i existující obrazy. Test při spuštění odhalí chybějící závislosti.

- [x] A) Všechny konektory (doporučeno).
- [ ] B) Jen nové konektory.
- [ ] C) Spuštění ověřit jednorázově.

Rozhodnuto: A. Kontroly poběží bez skutečných údajů k účtům.
