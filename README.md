# Termin finden – Moritz & Lara

Kleine Web-App: Moritz gibt Termine frei, Lara wählt über ihren persönlichen Link Zeiten und Aktivitäten und legt ein passendes Treffen fest (oder schickt einen Vorschlag).

- **Oberfläche:** statische Seiten in `docs/` → GitHub Pages
- **Daten & Logik:** Supabase (Postgres). Die gesamte Terminlogik läuft serverseitig als Datenbankfunktionen mit Transaktionen.
- **E-Mail (optional):** Supabase Edge Function `notify-email` (Versand über Resend)

```
docs/                       GitHub Pages (index.html = Laras Seite, admin.html = Verwaltung)
  assets/config.js          ← Supabase-URL + anon key eintragen
supabase/migrations/…sql    Schema, Rechte, Terminlogik (einmal ausführen)
supabase/setup_admin.sql    Verwaltungszugang freischalten
supabase/demo_seed.sql      Demodaten einspielen      supabase/demo_remove.sql  Demodaten entfernen
supabase/functions/notify-email/   E-Mail-Versand (optional)
tests/                      automatisierte Tests der Terminlogik
```

## Einrichtung (ca. 15 Minuten)

### 1. Supabase-Projekt
1. Kostenloses Konto auf <https://supabase.com>, **New project** (Region z. B. Frankfurt).
2. **SQL Editor** → Inhalt von `supabase/migrations/20261129000000_datetool.sql` einfügen → **Run**.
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
- **Termine:** Klicke „Termin hinzufügen“ und gib Datum, Beginn, „Verfügbar bis“ und die erlaubten Aktivitäten an. Weihnachtsmarkt und Kino sind nie vorausgewählt und müssen pro Termin ausdrücklich angekreuzt werden. Termine lassen sich bearbeiten und deaktivieren.
- **Aktivitäten:** Dauer, optionaler Treffpunkt, Reihenfolge (↑↓), aktiv/deaktiviert, neue hinzufügen. Die Dauern (Minigolf 90, Café & Lernen 120, Weihnachtsmarkt 90, Spaziergang 60, Kino 150 Min.) sind **Startwerte**, bitte anpassen. Treffpunkte sind leer.
- **Einladung:** Klicke „Einladung erstellen“ und dann **„Link kopieren“**. Den Link kannst du jederzeit wieder kopieren. Außerdem gibt es „Neuen Link erzeugen“ (der alte Link wird sofort ungültig), „Deaktivieren“ und „Zurücksetzen“.
- **Stand:** Hier siehst du Laras Auswahl, ihre Nachricht, offene Vorschläge (bestätigen mit konkreten Details oder ablehnen) und das festgelegte Treffen (mit Kalenderdatei, Ändern und Aufheben mit Rückfrage). Mit „Neue Abstimmung eröffnen“ startest du eine neue Runde.
- **Änderungen an einem festgelegten Treffen:** Eine neue Zeit, ein neues Datum oder eine neue Aktivität geht als **Vorschlag an Lara**. Der alte Termin gilt, bis sie zustimmt. Nur ein geänderter Treffpunkt wird sofort übernommen und für Lara sichtbar markiert. Die Kalender-Version wird dabei erhöht.
- **Benachrichtigungen** erscheinen dauerhaft oben und werden alle 20 Sekunden aktualisiert.
- **Weiterer Programmpunkt** (z. B. „danach noch ein Getränk“): unter Einstellungen. Wird nur angezeigt, wenn er eingetragen ist.

### Lara (persönlicher Link)
1. **Zeit auswählen:** eine oder mehrere freigegebene Zeiten, optional eine Nachricht oder eine eigene Zeit.
2. **Aktivität auswählen:** mehrere möglich, auch „Überrasch mich“ oder eine eigene Idee.
3. **Treffen festlegen:** Sie sieht nur Kombinationen, die zeitlich passen und freigegeben sind, wählt genau eine aus und sieht eine Zusammenfassung. Dann tippt sie „Treffen festlegen“, oder bei eigenen Ideen und Zeiten „Vorschlag senden“.
4. Danach erscheint die Bestätigung mit „In Kalender übernehmen“ (.ics). Ein offener Vorschlag zeigt „Moritz bestätigt ihn noch“. Der Stand bleibt beim Neuladen und auf anderen Geräten erhalten.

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

Demodaten sind fiktiv und mit `is_demo` markiert. Serverseitig ist erzwungen, dass Demo-Termine **nur der Demo-Einladung** angezeigt werden, nie der echten.
- Einspielen: `supabase/demo_seed.sql` im SQL Editor ausführen. Die Ausgabe enthält den Demo-Link (`<pages-url>/#<token>`). Laras Seite zeigt dann unten „DEMOMODUS“.
- In der Verwaltung zeigt der Schalter **„Demomodus“** die Demo-Termine und die Demo-Einladung.
- Entfernen: `supabase/demo_remove.sql` ausführen.
- Am saubersten testest du in einem zweiten, separaten Supabase-Projekt.

## Sicherheit & Datenschutz
- Alle Tabellen haben RLS ohne Policies, es gibt also keinen direkten Zugriff über die API. Lara nutzt nur `guest_*`-Funktionen mit ihrem Token, die Verwaltung nur `admin_*`-Funktionen. Diese prüfen serverseitig die Supabase-Anmeldung **und** den Eintrag in `admin_users`.
- Einladungstoken haben 244 Bit kryptografischen Zufall, sind widerrufbar und stehen nicht im Code. Laras Link trägt den Token im `#`-Teil. Dieser Teil wird nie an einen Server übertragen und landet daher nicht in Server-Logs oder im Referrer.
- Abschluss: Transaktion mit Zeilensperre, Idempotenzschlüssel, erneute Prüfung der Freigabe unmittelbar vor dem Speichern und ein Unique-Index (höchstens ein aktives Treffen pro Einladung).
- Zeiten werden als eindeutige Zeitpunkte (`timestamptz`) gespeichert und in Europe/Berlin angezeigt, unabhängig von der Zeitzone des Geräts. Die .ics-Datei nutzt UTC. Uhrzeiten, die es wegen der Zeitumstellung nicht gibt, werden abgelehnt.
- Keine Tracker, keine externen Skripte, eine strikte Content-Security-Policy. Der Browser-Speicher hält nur einen Entwurf und die Admin-Sitzung.

## Tests

Automatisierte Tests (`tests/test_logic.py`, 33 Fälle) prüfen die Datenbanklogik gegen ein echtes Postgres:
```
pip install -r requirements-dev.txt
set TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/postgres     (PowerShell: $env:TEST_DATABASE_URL="…")
pytest -q
```
Lokales Postgres z. B. über `supabase start` (Docker) oder eine normale PostgreSQL-Installation (Version 15 oder neuer). Ohne `TEST_DATABASE_URL` werden die Tests übersprungen.

### Prüfübersicht

| Fall | Wie geprüft | Ergebnis |
|---|---|---|
| Smartphone: Überschrift + Terminauswahl direkt | UI-Test, Edge 390×844 (Mock-Backend) | ✅ bestanden |
| Mehrere Termine + Aktivitäten → nur passende Kombinationen | UI-Test ✅ · DB-Test `test_only_fitting…` | ⏳ DB-Test nicht ausgeführt* |
| Aktivität länger als Zeitfenster → nicht angeboten, serverseitig abgelehnt | DB-Test `test_too_long…` | ⏳* |
| „Überrasch mich“ konkret und stabil | UI-Test ✅ · DB-Test `test_surprise…` | ⏳* |
| Eigener Vorschlag → offen, keine Zusage | DB-Test `test_custom_idea…` | ⏳* |
| Festlegen → genau ein Termin, gleiche Details überall | UI-Test ✅ · DB-Test | ⏳* |
| Zwei gleichzeitige Abschlussanfragen | DB-Test mit 6 parallelen Verbindungen | ⏳* |
| Termin während Laras Auswahl deaktiviert | DB-Test `test_slot_deactivated…` | ⏳* |
| Neuladen / zweites Gerät | DB-Test (Zustand aus DB) | ⏳* |
| E-Mail nicht eingerichtet / Versand scheitert | DB-Test `test_email_status_flow…` · UI zeigt „nicht eingerichtet“ ✅ | ⏳* |
| Sommer-/Winterzeit | UI-Anzeige ✅ · .ics mit `icalendar` geparst ✅ · DB-Test | ⏳* |
| Keine Termine / keine Kombination → Leerzustand + eigener Vorschlag | UI umgesetzt, DB-Test | ⏳* |
| Ungültiger/widerrufener Token | UI ohne Token ✅ · DB-Test | ⏳* |
| Verwaltung ohne Anmeldung | UI-Test (nur Login-Formular) ✅ · DB-Test Rechte | ⏳* |
| Tastatur, Fokus, nicht nur Farbe | UI-Test (Leertaste, Fokusrahmen, ✓-Symbol) | ✅ |

\* Die Datenbanktests sind geschrieben, aber noch nicht gegen ein echtes Postgres gelaufen. Auf dem Entwicklungsrechner stand keines zur Verfügung. Bitte vor dem ersten echten Einsatz einmal `pytest` ausführen oder die Migration in Supabase einspielen und den Demo-Ablauf durchklicken.

Noch offen: ein Test auf einem echten iPhone (Import der .ics-Datei über Safari) und der echte E-Mail-Versand über Resend.

## Grenzen dieser Version
- Ein fester Beginn pro freigegebener Zeit, keine freie Startzeitsuche in großen Zeitfenstern.
- Keine automatische Kalendersynchronisation. Nach Änderungen muss die .ics-Datei neu importiert werden.
- Keine Recherche von Öffnungszeiten, Kinovorstellungen oder Tickets. Was angeboten wird, legt ausschließlich Moritz fest.
