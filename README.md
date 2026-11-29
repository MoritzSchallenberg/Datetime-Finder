# Termin finden – Moritz & Lara

Kleine Web-App: Lara trägt über ihren persönlichen Link in einem Wochenraster ein, wann sie Zeit hat, und wählt je Zeit, worauf sie am meisten Lust hat. Moritz sucht in der Verwaltung daraus einen Termin aus und legt das Treffen fest. Lara sieht es sofort und kann es in ihren Kalender übernehmen.

- **Oberfläche:** statische Seiten in `docs/` → GitHub Pages
- **Daten & Logik:** Supabase (Postgres). Die gesamte Terminlogik läuft serverseitig als Datenbankfunktionen mit Transaktionen.
- **E-Mail (optional):** Supabase Edge Function `notify-email` (Versand über Resend)

```
docs/                       GitHub Pages (index.html = Laras Seite, admin.html = Verwaltung)
  assets/config.js          ← Supabase-URL + anon key eintragen
supabase/migrations/*.sql   Schema, Rechte, Logik (der Reihe nach einspielen, z. B. `supabase db push`)
supabase/setup_admin.sql    Verwaltungszugang freischalten
supabase/demo_seed.sql      Demodaten einspielen      supabase/demo_remove.sql  Demodaten entfernen
supabase/functions/notify-email/   E-Mail-Versand (optional)
tests/                      automatisierte Tests der Datenbanklogik
```

## Einrichtung (ca. 15 Minuten)

### 1. Supabase-Projekt
1. Kostenloses Konto auf <https://supabase.com>, **New project** (Region z. B. Frankfurt).
2. Migrationen einspielen: per CLI `supabase link --project-ref <ref>` und `supabase db push`, oder im **SQL Editor** die Dateien aus `supabase/migrations/` nacheinander (nach Dateinamen sortiert) ausführen.
3. **Authentication → Sign In / Providers**: „Allow new users to sign up“ **ausschalten**.
4. **Authentication → Users → Add user**: deine E-Mail + ein starkes Passwort (Haken „Auto confirm“).
5. **SQL Editor**: `supabase/setup_admin.sql` öffnen, deine E-Mail eintragen, ausführen.
6. **Project Settings → API**: `Project URL` und `anon public`-Key kopieren.

### 2. Konfiguration
In `docs/assets/config.js` eintragen:
```js
supabaseUrl: "https://<projekt>.supabase.co",
supabaseAnonKey: "<anon public key>",
```
Der anon-Key ist für den Browser gedacht. Er erlaubt keinen Tabellenzugriff, nur die freigegebenen Funktionen. Den `service_role`-Key **niemals** dort eintragen.

### 3. GitHub Pages (Repo `MoritzSchallenberg/Datetime-Finder`)
1. Den Projektinhalt ins Repo hochladen (z. B. per `git push` oder auf GitHub über „Add file → Upload files“).
2. Öffne **Settings → Pages**, wähle unter **Build and deployment** die Quelle *Deploy from a branch*, dann Branch `main` und Ordner **`/docs`**, und klicke **Save**.
3. Nach 1–2 Minuten erreichbar (HTTPS automatisch):
   - Verwaltung: `https://moritzschallenberg.github.io/Datetime-Finder/admin.html`
   - Laras Link: wird in der Verwaltung erzeugt (`…/Datetime-Finder/#<token>`)

Die Daten liegen dauerhaft in Supabase, die Seiten auf GitHub Pages. Beides läuft über HTTPS.

> Hinweis: Ein Supabase-Projekt im kostenlosen Tarif wird nach ca. 7 Tagen ohne Aktivität pausiert und lässt sich im Dashboard mit einem Klick wieder starten. Vor dem Versand des Links einmal kurz öffnen.

Lokal ansehen: `python -m http.server 8080 -d docs` → <http://localhost:8080/admin.html>

## Nutzung

### Moritz (Verwaltung, `admin.html`)
- **Einladung:** Klicke „Einladung erstellen“ und dann **„Link kopieren“**. Den Link kannst du jederzeit wieder kopieren. Außerdem gibt es „Neuen Link erzeugen“ (der alte Link wird sofort ungültig), „Deaktivieren“ und „Zurücksetzen“ (löscht Laras Zeiten und hebt ein Treffen auf).
- **Laras Zeiten:** Hier siehst du jede Zeit, die Lara eingetragen hat, mit ihrem Aktivitätswunsch und ihrer Nachricht. Mit **„Termin daraus machen …“** legst du Beginn, Ende, Aktivität und Treffpunkt fest. Beginn und Ende sind vorausgefüllt (Dauer der gewünschten Aktivität) und müssen innerhalb ihrer Zeit liegen, das prüft der Server. Danach steht das Treffen, und Lara sieht es sofort.
- **Festgelegtes Treffen:** Kalenderdatei, Ändern und Aufheben (mit Rückfrage). Nach dem Aufheben kann Lara ihre Zeiten anpassen und neu senden. „Neue Abstimmung eröffnen“ löscht ihre Zeiten, und sie trägt neu ein.
- **Änderungen an einem festgelegten Treffen:** Eine neue Zeit, ein neues Datum oder eine neue Aktivität geht als **Vorschlag an Lara**. Der alte Termin gilt, bis sie zustimmt. Nur ein geänderter Treffpunkt wird sofort übernommen und ihr angezeigt.
- **Aktivitäten:** Dauer, optionaler Treffpunkt, Reihenfolge (↑↓), aktiv/deaktiviert, neue hinzufügen. Die Dauer dient als Vorschlag für das Ende des Treffens.
- **Benachrichtigungen** erscheinen dauerhaft oben (z. B. „Lara hat eingetragen, wann sie Zeit hat“) und werden alle 20 Sekunden aktualisiert.
- **Weiterer Programmpunkt** (z. B. „danach noch ein Getränk“): unter Einstellungen. Wird nur angezeigt, wenn er eingetragen ist.

### Lara (persönlicher Link)
1. **Zeit eintragen:** Wochenraster (08–24 Uhr, stundenweise). Stunden antippen, ein Tipp auf den Tag markiert den ganzen Tag, mit den Pfeilen blättert sie bis zu 26 Wochen weiter. Vergangene Stunden sind gesperrt. Am Computer geht auch Ziehen mit der Maus und Bedienung per Pfeiltasten und Leertaste.
2. **Aktivität wählen:** Für jede zusammenhängende Zeit wählt sie, worauf sie am meisten Lust hat (oder „Egal“, „Überrasch mich“, eine eigene Idee). Ist eine Aktivität länger als die Zeit, erscheint ein Hinweis.
3. **Absenden:** Zusammenfassung, optionale Nachricht, „An Moritz senden“.
4. Danach sieht sie „Deine Zeiten sind bei Moritz angekommen“ und kann sie ändern, bis Moritz einen Termin festlegt. Steht das Treffen, erscheint die Bestätigung mit „In Kalender übernehmen“ (.ics). Der Stand bleibt beim Neuladen und auf anderen Geräten erhalten.

## Benachrichtigungen per E-Mail (optional)

Ohne Einrichtung funktioniert alles. Benachrichtigungen erscheinen dann **nur in der Verwaltung**, und **es wird keine externe Nachricht verschickt**. Der Status lautet „nicht eingerichtet“.

Einrichtung:
1. Konto bei <https://resend.com> (kostenloser Tarif), Absenderdomain verifizieren und API-Key erzeugen.
2. Mit der [Supabase CLI](https://supabase.com/docs/guides/cli):
   ```
   supabase link --project-ref <projekt-ref>
   supabase secrets set RESEND_API_KEY=… MAIL_FROM="Termin-Tool <termine@deine-domain.de>" NOTIFY_EMAIL_TO=deine@adresse.de ADMIN_URL=https://moritzschallenberg.github.io/Datetime-Finder/admin.html
   supabase functions deploy notify-email
   ```
3. Unter **Database → Webhooks → Create** einen Webhook anlegen: Tabelle `notifications`, Ereignis `INSERT`, Typ *Supabase Edge Function* `notify-email`.
4. In der Verwaltung unter Einstellungen „E-Mail-Versand ist eingerichtet“ anhaken.

Status je Benachrichtigung: *wartet auf Versand* → *wird gesendet* → *vom Mailanbieter angenommen* oder *fehlgeschlagen* (mit Fehler und Button „Erneut senden“). „Angenommen“ erscheint erst, wenn Resend die Nachricht mit einer ID bestätigt hat. Ein Versandfehler ändert nichts am gespeicherten Termin. Erneutes Senden erzeugt keine neue Benachrichtigung und keinen neuen Termin.

## Demodaten

Demodaten sind fiktiv: eine eigene Demo-Einladung (`is_demo`) mit erfundenen freien Zeiten von Lara. Echte Daten bleiben getrennt.
- Einspielen: `supabase/demo_seed.sql` im SQL Editor ausführen. Die Ausgabe enthält den Demo-Link (`<pages-url>/#<token>`). Laras Seite zeigt dann unten „DEMOMODUS“.
- In der Verwaltung zeigt der Schalter **„Demomodus“** die Demo-Einladung mit ihren Zeiten.
- Entfernen: `supabase/demo_remove.sql` ausführen.
- Am saubersten testest du in einem zweiten, separaten Supabase-Projekt.

## Sicherheit & Datenschutz
- Alle Tabellen haben RLS ohne Policies, es gibt also keinen direkten Zugriff über die API. Lara nutzt nur `guest_*`-Funktionen mit ihrem Token, die Verwaltung nur `admin_*`-Funktionen. Diese prüfen serverseitig die Supabase-Anmeldung **und** den Eintrag in `admin_users`.
- Einladungstoken haben 244 Bit kryptografischen Zufall, sind widerrufbar und stehen nicht im Code. Laras Link trägt den Token im `#`-Teil. Dieser Teil wird nie an einen Server übertragen und landet daher nicht in Server-Logs oder im Referrer.
- Festlegen: Transaktion mit Zeilensperre auf die Einladung, erneute Prüfung von Laras Zeit direkt vor dem Speichern und ein Unique-Index (höchstens ein aktives Treffen pro Einladung). Lara kann ihre Zeiten nach dem Festlegen nicht mehr ändern.
- Zeiten werden als eindeutige Zeitpunkte (`timestamptz`) gespeichert und in Europe/Berlin angezeigt, unabhängig von der Zeitzone des Geräts. Die .ics-Datei nutzt UTC. Uhrzeiten, die es wegen der Zeitumstellung nicht gibt, werden abgelehnt.
- Keine Tracker, keine externen Skripte, eine strikte Content-Security-Policy. Der Browser-Speicher hält nur einen Entwurf und die Admin-Sitzung.

## Tests

Automatisierte Tests (`tests/test_logic.py`, 27 Fälle) prüfen die Datenbanklogik gegen ein echtes Postgres (alle Migrationen der Reihe nach):
```
pip install -r requirements-dev.txt
export TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/postgres
pytest -q
```
Lokales Postgres z. B. über `supabase start` (Docker), eine normale PostgreSQL-Installation (Version 15 oder neuer) oder `pip install pgserver`. Ohne `TEST_DATABASE_URL` werden die Tests übersprungen.

### Prüfübersicht (Stand 29.11.2026)

| Fall | Wie geprüft | Ergebnis |
|---|---|---|
| Zeiten speichern, ersetzen, neu laden / zweites Gerät | DB-Tests `test_save_windows…`, `test_saving_replaces…` | ✅ |
| Ungültige Zeiten (Vergangenheit, Ende vor Beginn, Überschneidung, Zeitumstellung, > 1 Jahr) | DB-Test `test_window_validation` | ✅ |
| Eigene Idee braucht Text, deaktivierte Aktivität abgelehnt | DB-Tests | ✅ |
| Benachrichtigung an Moritz nach dem Senden | DB-Test + UI-Test | ✅ |
| Bestätigen nur innerhalb von Laras Zeit, höchstens ein Treffen | DB-Tests, davon einer mit 6 parallelen Verbindungen | ✅ |
| Lara ersetzt Zeiten, während Moritz bestätigt | DB-Test `test_confirm_replaced_window…` | ✅ |
| Aufheben, neue Abstimmung, Zurücksetzen | DB-Tests | ✅ |
| Änderung durch Moritz → Vorschlag; nur Treffpunkt → sofort | DB-Test | ✅ |
| Sommer-/Winterzeit | DB-Test | ✅ |
| Ungültiger/widerrufener Token, Rechte ohne Anmeldung | DB-Tests | ✅ |
| E-Mail nicht eingerichtet / Versand scheitert | DB-Test `test_email_status_flow…` | ✅ |
| Smartphone 390 px: Raster ohne seitliches Scrollen, Antippen, ganzer Tag, Wochenwechsel, Zurück behält Angaben, Senden, Neuladen | Browser-Test (Chromium, echte Seiten, RPCs gegen lokales Postgres mit echter Migration), 48 Prüfungen | ✅ |
| Tastatur (Pfeiltasten, Leertaste), Ziehen mit der Maus | Browser-Test Desktop | ✅ |
| Verwaltung: Zeiten sehen, Termin festlegen, außerhalb abgelehnt, Lara sieht Treffen | Browser-Test | ✅ |

Noch offen: ein Test auf einem echten iPhone (Raster bedienen, Import der .ics-Datei über Safari) und der echte E-Mail-Versand über Resend.

## Grenzen dieser Version
- Das Raster arbeitet stundenweise von 08 bis 24 Uhr. Moritz kann beim Festlegen aber minutengenau innerhalb von Laras Zeit wählen.
- Keine automatische Kalendersynchronisation. Nach Änderungen muss die .ics-Datei neu importiert werden.
- Keine Recherche von Öffnungszeiten, Kinovorstellungen oder Tickets.
