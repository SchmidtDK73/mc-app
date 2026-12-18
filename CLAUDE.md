# MC-app

En samlet motorcykel-app til telefonen (iPhone), bygget som webapp (PWA), der kan lægges på hjemmeskærmen via Safari → "Føj til hjemmeskærm". Sproget i appen er dansk.

## Version 1
1. **Ruter**: kort over gode MC-ruter i Danmark (fx Margueritruten, Den Jyske Ås, Vejle Ådal, Rold Skov, Møn/Stevns, Nordsjællands kyst, Djursland). Filtre på region, længde og vejtype. Beskrivelse, gode stop og GPX-download. Rutedata skal tjekkes mod offentlige kilder.
2. ~~**Min MC**~~: fjernet efter ønske (dæk og momenter skal ikke være med). Servicelog og påmindelser er siden kommet tilbage efter ønske, under Ture → Service, koblet til km fra dagbogen.

## Version 2
3. **Vejr**: "MC-vejr i dag?" (ja/måske/nej) ud fra temperatur, regn, vind og glat føre.
4. **Ture**: kørselsdagbog med km, noter og pakkelister.

## Version 3
5. **Vejr**: tørre perioder i dag og vejret langs en rute ud fra afgangstid.
6. **Del rute** med et link (egne ruter pakkes ind i linket efter "#").
7. **Service**: servicelog med påmindelser efter km, måneder og køretimer.
8. **Vejarbejde** fra Vejdirektoratet (Trafikinfo.dk) langs ruterne; hentes af en GitHub-workflow (tools/hent_vejarbejde.py).
9. **Træf og messer**: kalender i data/arrangementer.js – kun datoer bekræftet hos arrangøren.

## Krav
- Mobil først, nem at bruge med én hånd.
- Virker offline, hvor det er muligt (service worker).
- Ingen login i version 1.
