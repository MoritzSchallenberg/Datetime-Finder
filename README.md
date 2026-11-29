# Termin finden – Moritz & Lara

Kleine Web-App: Lara wählt über ihren persönlichen Link, wann sie Zeit hat, und wünscht sich je Zeit eine oder mehrere Aktivitäten (mit Favorit, „offen für alles“, „Überrasch mich“ oder eigener Idee). Moritz sucht in der Verwaltung daraus einen passenden Termin aus. Lara sieht ihn als kleine Terminkarte mit Countdown und kann ihn in ihren Kalender übernehmen.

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
- **Einladung:** „Einladung erstellen“ → **„Link kopieren“**. Außerdem „Neuen Link erzeugen“ (alter Link sofort ungültig), „Deaktivieren“, „Zurücksetzen“ (löscht Laras Zeiten und Wünsche, hebt ein Treffen auf).
- **Vorschau ansehen:** öffnet `index.html?vorschau` (im Demomodus `?vorschau=demo`) mit deiner Anmeldung. Sie zeigt den aktuellen Katalog und die Freigaben, ist mit „VORSCHAU“ gekennzeichnet und speichert oder sendet nichts.
- **Freigaben für diese Einladung:** Aktivitäten mit „nur nach Freigabe“ (z. B. Weihnachtsmarkt, Schlittschuhlaufen) erscheinen erst, wenn du sie hier ankreuzt. Termine, Preise und Reservierungen prüfst du selbst.
- **Laras Zeiten und Wünsche:** jede Zeit mit allen Wünschen (★ = Favorit), „offen für alles“, Überraschungswunsch, eigener Idee, Getränke-Wunsch und Nachricht. Die Tabelle „Passt das?“ zeigt je Wunsch, ob Dauer und Freigabe wirklich passen. Bei „offen“ oder „Überrasch mich“ ohne Wünsche zeigt sie, was infrage kommt.
- **„Termin daraus machen …“:** vorbelegt mit dem Favoriten (sonst dem ersten passenden Wunsch). Beginn/Ende müssen in Laras Zeit liegen (prüft der Server). Optional: kurze Nachricht für die Terminkarte und – falls Lara es sich wünscht – „danach noch etwas trinken“ mit eigener Dauer. Das verlängert das Ende sichtbar, aber nie über Laras Zeit hinaus.
- **Festgelegtes Treffen:** Kalenderdatei, Ändern (Zeit/Aktivität → Vorschlag an Lara; nur Treffpunkt → sofort), Aufheben.
- **Aktivitäten:** Titel, Kartentext, Symbol (einheitliches lokales Iconset), ungefähre Dauer (wird als „ca.“ angezeigt), Kategorien (Gemütlich, Spiel & Spaß, Draußen, Essen & Trinken), „nur nach Freigabe“, optionaler Zeitraum („nur ab/bis“), aktiv/deaktiviert, Reihenfolge. Neue Varianten (z. B. Schwarzlicht-Minigolf) einfach hinzufügen. Änderungen verändern keine gespeicherten Antworten und keine festgelegten Treffen.
- **Einstellungen:** Zusatztext für die Terminkarte, weiterer Programmpunkt, angebotene Stunden (Standard 8–24 Uhr), Schnellauswahl-Knöpfe (Standard Vormittags 9–12, Nachmittags 14–18, Abends 18–22), E-Mail.
- **Benachrichtigungen:** „Lara hat ihre Wünsche geschickt“, bei Änderungen „… hat ihre Antwort aktualisiert (Version n)“.

### Lara (persönlicher Link)
1. **Wann passt es dir?** Auf dem Smartphone: Tagesleiste oben, darunter die Stunden des Tages als große Felder und Schnellauswahl (z. B. „Nachmittags“, „Ganzer Tag“). Ab 720 px Breite: Wochenraster (Maus ziehen, Pfeiltasten + Leertaste). Beide Ansichten nutzen dieselbe Auswahl. Direkt zusammenhängende Stunden werden zu einem Zeitfenster, Lücken bleiben erhalten. Vergangene Stunden (nach Berliner Zeit) sind gesperrt.
2. **Worauf hast du Lust?** Je Zeitfenster mehrere Aktivitäten, ein Favorit (Stern), Filter nach Kategorie (Auswahl bleibt erhalten), „Ich bin für alles offen“ (schließt Wünsche aus), „Überrasch mich 🎲“ (beschränkt auf gewählte Wünsche, sonst alles Passende), „Eigener Vorschlag“ (leer zählt nicht). „Für alle Zeiten übernehmen“ fragt nach, bevor andere Wünsche überschrieben werden. Ist eine Aktivität länger als die Zeit, steht das an der Karte, mit „Zeit erweitern“. Werden zwei Zeiten mit unterschiedlichen Wünschen zusammengelegt, werden sie zusammengeführt angezeigt und Lara bestätigt („Passt so“). Optional: „Danach noch etwas trinken?“
3. **So könnte unsere gemeinsame Zeit aussehen:** Karten je Zeit mit „Zeit ändern“/„Wünsche ändern“, Nachricht, „An Moritz senden“.
4. Nach dem Speichern: „Deine Wünsche sind bei Moritz angekommen 💌“ (einmal kurz Herzchen/Sternchen). Ändern bleibt möglich, bis ein Treffen feststeht, und wird als „Aktualisierte Antwort“ gekennzeichnet. Steht das Treffen: Ticketkarte „Unser Treffen steht ✨“ mit Countdown und „In Kalender übernehmen“.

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
- Keine Tracker, keine externen Skripte oder Schriften, eine strikte Content-Security-Policy. Eigene Ideen und Nachrichten werden nur als Text ausgegeben (kein HTML). Der Browser-Speicher hält nur einen Entwurf und die Admin-Sitzung.
- Absenden ist wiederholungssicher (Anfrageschlüssel): Doppelklick oder Netzfehler erzeugen keine doppelte Antwort und keine zweite Benachrichtigung.
- Bewegung ist dezent und entfällt bei „Bewegung reduzieren“. Schrift wächst mit der Browser-Schriftgröße.

## Datenmodell und Migrationen
Die Migrationen in `supabase/migrations/` werden der Reihe nach eingespielt (`supabase db push`). Bereits eingespielte Migrationen werden nie geändert.
- `20261129…_datetool.sql`: ursprüngliches Schema.
- `20261130…_guest_availability.sql`: Lara trägt Zeiten ein (`guest_windows`).
- `20261201…_wishes_catalog.sql`: Katalog mit 20 Aktivitäten (Kategorien, Freigabe, Zeitraum), mehrere Wünsche pro Zeit (`activity_ids`, `favorite_id`, `mode` = `open`/`surprise`, `custom_text`), Getränke-Wunsch, Ticket-Notizen, Einstellungen. **Datensicherung:** Vor der Umwandlung werden `activities`, `guest_windows`, `invitations` und `meetings` vollständig nach `_backup_v3_*` kopiert. Alte Einzelwünsche werden übernommen: konkrete Aktivität → Auswahl mit einem Element, „Überrasch mich“ → `surprise`, eigene Idee bleibt, „egal“ → `open`. Die alte Spalte `activity_id` bleibt unverändert erhalten. Vorhandene Dauern bleiben, neue sind bearbeitbare Richtwerte.

## Tests

Datenbanktests (`tests/test_logic.py`, 36 Fälle) gegen ein echtes Postgres mit allen Migrationen, darunter ein Test, der die Altdaten-Umwandlung (Migration 2 → 3) prüft:
```
pip install -r requirements-dev.txt
export TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/postgres
pytest -q
```
Ohne Docker geht ein Wegwerf-Postgres mit `pip install pgserver` (siehe UEBERGABE.md).

### Prüfübersicht (Stand 29.11.2026, alles lokal)

| Prüfung | Wie | Ergebnis |
|---|---|---|
| Mehrfachwünsche, Favorit, Regeln für offen/Überraschung/eigene Idee (auch nur Leerzeichen/Tabs) | DB-Tests | ✅ |
| Altdaten: alte Einzelwünsche + „egal“ korrekt übernommen, Sicherung angelegt, alter Link zeigt alles | DB-Test + Browser-Test mit Alt-Einladung | ✅ |
| 20 Aktivitäten, Kochen/Bib nicht vorhanden, Café & Lernen vorhanden, Dauern übernommen | DB-Test | ✅ |
| Saisonale Aktivität ohne Freigabe nicht angeboten, Zeitraum geprüft, deaktivierte bleibt in alten Antworten lesbar | DB-Tests | ✅ |
| Zu lange Aktivität: gespeichert, aber als „passt nicht“ markiert, nicht festlegbar | DB-Test + Browser | ✅ |
| Wiederholte Anfrage: genau eine Antwort, eine Benachrichtigung | DB-Test | ✅ |
| Vorschau ohne Nebenwirkungen | DB-Test + Browser | ✅ |
| Zeitfenster, Lücke bleibt, Zusammenlegen mit unterschiedlichen Wünschen → Rückfrage | Browser (375 px) | ✅ |
| Gerät in anderer Zeitzone (New York): nur zukünftige Berliner Stunden | Browser | ✅ |
| 375 / 390 / 430 px und 1100 px: kein seitliches Scrollen, Tagesansicht bzw. Raster | Browser | ✅ |
| Schrift 150 %, Tastatur (Pfeile, Leertaste, sichtbarer Fokus), reduzierte Bewegung | Browser | ✅ |
| Absenden, Neuladen, Ändern als „aktualisierte Antwort“, Fragment bleibt erhalten | Browser | ✅ |
| Festlegen mit Getränke-Zusatz und Nachricht → Ticket, Countdown, .ics | Browser | ✅ |
| Kontraste der Farben (WCAG): Text ≥ 4,5:1, Bedienelemente ≥ 3:1 | berechnet | ✅ |

Browser-Test: Chromium über Playwright, echte Seiten aus `docs/`, Datenbankaufrufe gegen lokales Postgres mit den echten Migrationen, 84 Prüfungen (Skript liegt nicht im Repo).

**Noch nicht geprüft:** echtes iPhone/Android-Gerät, Safari und Firefox, Screenreader, echter E-Mail-Versand, Ausführung gegen das Live-Supabase-Projekt.

## Grenzen dieser Version
- Zeiten stundenweise. Moritz kann beim Festlegen minutengenau innerhalb von Laras Zeit wählen.
- Keine automatische Kalendersynchronisation. Nach Änderungen muss die .ics-Datei neu importiert werden.
- Keine Recherche von Öffnungszeiten, Veranstaltungen, Preisen oder Tickets.
