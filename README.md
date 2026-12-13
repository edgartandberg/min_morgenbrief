# Morgenbriefing for Alexa

En engelskspråklig Alexa-skill som samler buss, vær og nyheter i én morgenbriefing. Skillen kjører som en AWS Lambda-funksjon i din egen AWS-konto.

## Hva skillen gjør

Si **«Alexa, open Morning Compass»** for å høre:

1. På mandager og onsdager før kl. 09:00: hvilken buss 28 du kan ta fra hjemmestoppet for å komme til kontoret ved Pirbadet i tide, hvor lenge det er til avgang, og avgangen før.
2. Været i Trondheim: temperaturen nå, resten av dagen, nedbør, vind og et kort blikk på morgendagen.
3. Fem nyhetssaker: vanligvis to fra NRK, to fra The Washington Post og én fra ESPN. NRK-tekst oversettes til engelsk. Be om **«more news»**, **«next»**, **«tell me more»** eller **«stop»** for å styre videre. Alexa-appen viser lenker til sakene.

Du kan også si **«Alexa, ask Morning Compass when is my bus»**, **«…for the weather»**, **«…for sports»**, **«…for Norwegian news»** eller **«…for world news»**.

Nyheter hentes fra RSS-strømmer, vær fra MET Norway og bussinformasjon fra Entur. Ingen API-nøkler eller generativ AI-modell brukes. NRK-oversettelse bruker Amazon Translate gjennom AWS-kontoen din. Kodekommentaren anslår omtrent **0,30 USD per måned** ved vanlig daglig bruk etter eventuell gratisperiode; faktisk kostnad avhenger av bruk og gjeldende AWS-priser. Nyhetsresultater mellomlagres i opptil ti minutter mens Lambda-funksjonen er varm.

**Tale, eksempelsetninger og aktiveringsnavn er på engelsk.** Modellen bruker aktiveringsnavnet **«Morning Compass»**, som er tydeligere atskilt fra Alexas innebygde Flash Briefing.

## Filene i dette repoet

| Fil | Beskrivelse |
|---|---|
| [`interactionModel.json`](./interactionModel.json) | Alexa-modell for stemmekommandoer |
| [`morning-briefing-lambda.zip`](./morning-briefing-lambda.zip) | Ferdig Lambda-pakke med `index.js`, øvrige JavaScript-filer og avhengigheter |
| [`lambda/`](./lambda/) | Lesbar JavaScript-kildekode og `package.json` for Lambda-funksjonen |

ZIP-filen er klar til opplasting til AWS Lambda. Kildekoden ligger også separat i `lambda/`, slik at den er enkel å lese og endre.

## Tilpass sted og buss

Standardoppsettet bruker Trondheim, kontordager mandag og onsdag, busslinje 28, ankomst kl. 09:00 og fem minutters gange fra stoppet til kontoret. Standardstoppene er personlige Trondheim-verdier; bytt dem ut før du bruker skillen på en annen rute eller deler en tilpasset ZIP offentlig.

| Innstilling | Slik endrer du den |
|---|---|
| Værsted | Lambda-miljøvariablene `WEATHER_PLACE`, `WEATHER_LAT` og `WEATHER_LON` |
| Kontakt for MET Norway | Lambda-miljøvariabelen `CONTACT_EMAIL` (e-postadresse eller nettsted) |
| Hjemme- og kontorstopp | Lambda-miljøvariablene `HOME_STOP` og `OFFICE_STOP` (Entur/NSR StopPlace-ID-er) |
| Kontordager, busslinje, ankomsttid og gangtid | Endre verdiene i `COMMUTE` øverst i [`lambda/index.js`](./lambda/index.js) |

Stopp-ID-er kan finnes på [Enturs stoppestedsøk](https://stoppested.entur.org). For å endre `COMMUTE`, rediger `lambda/index.js`. Lag deretter en ny distribusjonspakke fra kildekoden:

```bash
cd lambda
npm install
zip -r ../morning-briefing-lambda-custom.zip .
```

Kommandoen tar med `node_modules` som Lambda trenger. Ikke legg personlig e-postadresse eller private reiseopplysninger inn i en offentlig kopi av koden.

## Installer skillen på din egen Alexa

Du trenger en Amazon Developer-konto, en AWS-konto og en Alexa-enhet eller Alexa-appen på samme Amazon-konto. Bruk AWS-regionen **Europa (Irland), `eu-west-1`** for Lambda-funksjonen.

### 1. Opprett Lambda-funksjonen

1. I AWS-konsollen, velg regionen **Europe (Ireland) / `eu-west-1`**. Gå til **Lambda → Create function → Author from scratch**.
2. Gi funksjonen navnet `morning-briefing`, velg runtime **Node.js 22.x**, og opprett funksjonen.
3. Under **Code → Upload from → .zip file**, last opp [`morning-briefing-lambda.zip`](./morning-briefing-lambda.zip) og lagre. Alternativt kan du lage en ny pakke fra `lambda/`-mappen som beskrevet over. `index.js` skal ligge på toppen av ZIP-arkivet.
4. Under **Configuration → General configuration → Edit**, sett timeout til **8 sekunder** og minne til **256 MB**.
5. Under **Configuration → Environment variables**, legg til:

   | Nøkkel | Verdi |
   |---|---|
   | `CONTACT_EMAIL` | E-postadresse eller nettsted; MET Norway krever kontaktinformasjon |
   | `HOME_STOP` | Din hjemmeholdeplass sin Entur/NSR StopPlace-ID |
   | `OFFICE_STOP` | Kontorstoppets Entur/NSR StopPlace-ID |
   | `WEATHER_PLACE` | Stedsnavn for værmeldingen |
   | `WEATHER_LAT` | Breddegrad for stedet |
   | `WEATHER_LON` | Lengdegrad for stedet |

   Stopp- og værverdiene kan utelates hvis du vil bruke kodens standardverdier.
6. Åpne kjørerollen under **Configuration → Permissions** i IAM. Rollen må ha grunnleggende CloudWatch Logs-tilgang og tillatelsen `translate:TranslateText` (for eksempel via IAM-policyen **TranslateReadOnly**).
7. Kopier Lambda-funksjonens ARN; du trenger den når du setter opp Alexa-endepunktet.

### 2. Opprett Alexa-skillen

1. Åpne [Alexa Developer Console](https://developer.amazon.com/alexa/console/ask) og velg **Create Skill**.
2. Velg et navn, **Other → Custom** som skilltype, **Provision your own** som hosting-alternativ og **Start from scratch**. Velg en engelsk locale som samsvarer med Alexa-enhetens språk, for eksempel **English (UK)** eller **English (US)**.
3. Gå til **Build → Interaction Model → JSON Editor**, lim inn innholdet i [`interactionModel.json`](./interactionModel.json), lagre og velg **Build skill**.
4. Gå til **Build → Endpoint**, velg AWS Lambda, lim inn Lambda-ARN-en i Europa-feltet og lagre. Kopier skill-ID-en som vises.
5. Gå tilbake til Lambda, legg til en **Alexa Skills Kit**-utløser og oppgi skill-ID-en.
6. I Alexa Developer Console, åpne **Test**, slå på testing for **Development** og prøv `open Morning Compass`.

Skillen i utviklingsmodus er tilgjengelig på Echo-enheter og i Alexa-appen som bruker samme Amazon-konto. Den trenger ikke publiseres i Alexa Skills Store.

### 3. Kjør den automatisk om morgenen (valgfritt)

I Alexa-appen går du til **More → Routines → +**. Velg for eksempel en stemmekommando som **«good morning»** eller at alarmen avsluttes som utløser. Legg til en tilpasset handling: **«open Morning Compass»**.

## Hvordan nyhetene velges

Skillen rangerer saker etter plassering i RSS-strømmen, hvor ferske de er og om de nevner interesseordene i `NEWS.interests`. Saker eldre enn 24 timer og saker som treffer `NEWS.avoid` eller `NEWS.avoidLinks`, filtreres bort. Duplikater fra ulike strømmer fjernes. Oppsummeringen som leses opp, bygger på overskrift og RSS-strømmens egen beskrivelse. Hvis NRK-oversettelsen feiler, utelates den saken og andre engelskspråklige saker kan fylle plassen.

Kilder, antall saker, interesseord og filtre kan tilpasses i `NEWS` øverst i [`lambda/index.js`](./lambda/index.js). Rangeringen er vanlig, regelbasert kode; ingen AI-modell velger sakene.

## Merknader

- Skillen er laget for privat bruk. Sjekk vilkårene til nyhetskildene før eventuell videre distribusjon.
- Værdata fra MET Norway er lisensiert under CC BY 4.0. Bussdata leveres av Entur.
- Ved feil finner du logger i **Lambda → Monitor → View CloudWatch logs**.
