# Essensplan

Vollautomatischer Wochen-Essensplan für Frühstück, Mittag, Snack und Abendessen.
Jeden Freitag entsteht der Plan für die nächste Woche. Danach lässt er sich in einer Web-App bearbeiten (PWA, Handy-tauglich) und liefert eine Einkaufsliste.

- **Kein KI-Einsatz**: Rezepte werden nur gesucht und eingeordnet, nie erfunden.
- **Kostenlos**: Cloudflare Workers + D1 (Free) und GitHub Actions (Free).
- **Kein Rezepttext wird gespeichert**: nur Titel, Zutaten, Bild-Link und der Link zum Original.

## Wie es funktioniert

```
GitHub Actions (Freitag)                       Cloudflare
  1. Rezepte aus Sitemaps der Seiten importieren  ──►  D1-Datenbank  ◄──  Worker (API + Web-App)
  2. Plan erzeugen (Regeln, Zufall mit Seed)      ──►                       ▲
                                                                          └── du (Handy/PC)
```

Der Import und die Planung laufen in GitHub Actions, weil der kostenlose Worker nur ca. 10 ms Rechenzeit pro Anfrage hat. Der Worker liefert nur die Oberfläche und die Bearbeitung einzelner Einträge.

## Einrichtung (ca. 30 Minuten, einmalig)

### 1. GitHub: Repository anlegen

1. Auf github.com oben rechts **+ → New repository**. Name `essensplan`, **Private**, ohne README. **Create repository**.
2. ZIP entpacken. Im neuen Repo **uploading an existing file** klicken und den **gesamten Inhalt** des entpackten Ordners hineinziehen (auch den versteckten Ordner `.github`). **Commit changes**.
3. Prüfen: Im Repo muss die Datei `.github/workflows/weekly.yml` sichtbar sein. Falls nicht: **Add file → Create new file**, als Namen `.github/workflows/weekly.yml` eingeben und den Inhalt aus der ZIP einfügen.

### 2. Cloudflare: Datenbank anlegen

1. dash.cloudflare.com → links **Storage & databases → D1 SQL database → Create database**. Name `essensplan`. **Create**.
2. In der Datenbank den Tab **Console** öffnen, den kompletten Inhalt von `migrations/0001_init.sql` einfügen und ausführen. Falls die Konsole meckert, die Anweisungen einzeln (je bis zum Semikolon) ausführen.
3. Auf der Seite der Datenbank die **Database ID** kopieren.
4. In GitHub die Datei `wrangler.jsonc` öffnen (Stift-Symbol), `HIER-DIE-DATABASE-ID-EINTRAGEN` durch die ID ersetzen und committen.

### 3. Cloudflare: Web-App veröffentlichen

1. **Workers & Pages → Create → Import a repository** (bei Cloudflare ggf. „Connect to Git“). GitHub verbinden und nur das Repo `essensplan` freigeben.
2. Projektname `essensplan` (muss zum Namen in `wrangler.jsonc` passen). Build- und Deploy-Befehle so lassen, wie vorgeschlagen (`npx wrangler deploy`). **Save and Deploy**.
3. Nach dem Deploy: **Settings → Variables and Secrets → Add**. Typ **Secret**:
   - `APP_PASSWORD` = dein Login-Passwort für die App
   - `SESSION_SECRET` = lange Zufallszeichenfolge (z. B. 40+ Zeichen aus einem Passwortgenerator)
4. Die Adresse der App steht oben (`https://essensplan.<dein-name>.workers.dev`).

### 4. Zugangsdaten für GitHub Actions

1. Cloudflare: oben rechts Profil → **My Profile → API Tokens → Create Token → Create Custom Token**.
   Berechtigung: **Account → D1 → Edit**, Account Resources: dein Account. Token kopieren (wird nur einmal angezeigt).
2. Deine **Account ID**: Cloudflare-Startseite, rechts neben dem Account-Namen **⋮ → Copy account ID**.
3. GitHub-Repo: **Settings → Secrets and variables → Actions → New repository secret**, drei Stück:
   - `CF_ACCOUNT_ID`
   - `CF_API_TOKEN`
   - `D1_DATABASE_ID`
   - optional `NTFY_TOPIC`: ein frei gewählter, schwer zu erratender Name; dann kommt freitags eine Push-Nachricht über die App **ntfy**.

### 5. Erster Lauf

1. GitHub → **Actions → Wochenplan → Run workflow**. `step = import`, `import_limit = 100`. Dauert je nach Seitenzahl 20–40 Minuten (1 Anfrage alle 3 Sekunden pro Seite).
2. Im Lauf unten die **Zusammenfassung** ansehen: pro Quelle URLs, passende URLs, Rezepte, gesperrte, „ohne JSON-LD“. Quellen mit 0 Rezepten: `urlPattern` in `config/sources.json` anpassen.
3. Den Import 2–3× wiederholen, bis ca. **300+ nutzbare Rezepte** da sind (steht im Log: „Datenbank: … nutzbar“).
4. Dann `step = plan`. Danach in der App einloggen.

Ab jetzt läuft jeden Freitag (ca. 17/18 Uhr) automatisch: etwas Import (60 neue Seiten je Quelle), dann der Plan für die kommende Woche.

### 6. Optional: „Woche neu erzeugen“ per Knopf in der App

GitHub → Profil → **Settings → Developer settings → Personal access tokens → Fine-grained tokens**. Nur Repo `essensplan`, Berechtigung **Actions: Read and write**. Im Cloudflare-Worker unter **Variables and Secrets** anlegen: `GH_TOKEN` (Secret) und `GH_REPO` = `deinname/essensplan`. Ohne das: im GitHub-Tab Actions den Lauf mit `step = plan`, `force = true` und der Woche starten.

## Bedienung

- **Plan**: Tage mit Mahlzeiten. 🔄 tauscht zufällig, ✏️ öffnet Vorschläge, Suche, eigenen Text, Portionen, Notiz, „Mag ich“, „Nie wieder“.
- **Einkauf**: erst nach Bereich im Laden, darin nach Kochtag-Block (Bis Sonntag / Mo–Mi / Do–Fr / Sa–So), gleiche Zutaten je Block zusammengerechnet; abhakbar, kopierbar. Salz/Öl/Wasser stehen unter „Vorrat“.
- **Woche**: Extra-Personen in der Firma (0–4), Tage, an denen Papa selbst kocht, Bruder-Tage (alles kalt essbar), Personen am Abend. Gilt für neu erzeugte Pläne; Standardwerte für alle Wochen speicherbar.
- Als App installieren: im Browser **Zum Startbildschirm hinzufügen**.

## Regeln anpassen

Alles Wichtige steht in `config/` (Datei in GitHub bearbeiten und committen):

| Datei | Inhalt |
|---|---|
| `blocklist.json` | Dinge, die du nicht magst, mit Modus `always` / `raw` (nur roh) / `large` (nur große Stücke) |
| `rules.json` | Hafer-Limit, Vorbereitungszeit (120 min), Abend-Höchstdauer, Wiederholungspause (6 Wochen), Gewichte, Standardwerte der Woche |
| `sources.json` | Rezeptseiten, Sitemaps, URL-Muster |

Nach Änderung an `blocklist.json` im Actions-Tab `step = reblock` starten, damit schon gespeicherte Rezepte neu bewertet werden.

## Grenzen und Hinweise

- **Einordnung ist heuristisch** (Frühstück/Mittag/Abend, kalt essbar, Haltbarkeit, „roh“, „große Stücke“). Fehlgriffe kommen vor. „Nie wieder“ und „Mag ich“ lernen mit.
- **Rohe Tomaten/Zwiebeln**: gesperrt in Salat, Sandwich, Wrap, Burger, Bowl usw. oder bei Hinweisen wie „zum Garnieren“. In Soßen und Pfannen bleiben sie erlaubt.
- **Fruktose** ist nur eine weiche Regel (Abzug im Score), keine Sperre.
- **Nutzungsbedingungen** der Rezeptseiten prüfst du selbst. Der Import hält robots.txt ein, nutzt eine Pause von 3 s und speichert keine Rezepttexte. Nur für den privaten Gebrauch gedacht.
- **Cloudflare Free**: 10 ms CPU pro Anfrage. Deshalb tauscht die App einzelne Einträge selbst, die ganze Woche wird in GitHub Actions neu erzeugt.
- Meal-Prep-Blöcke: Mittag/Frühstück werden in 2er/3er-Blöcken geplant (ein Rezept für mehrere Tage, nur wenn haltbar genug). Reste vom Vortag werden bevorzugt, wenn das Abendessen als Mittag taugt.

## Entwicklung

```
npm install
npm test            # 50 Tests (Sperrliste, Parser, Generator, Einkauf, Datum)
npx wrangler dev    # lokal; .dev.vars mit APP_PASSWORD und SESSION_SECRET anlegen
```

## Neu in Version 2

- **Firma-Gerichte**: An Tagen mit „Papa kocht“ (Standard: Di und Do) bekommt die Firma ein eigenes vorkochbares Gericht (Suppe, Reis, Auflauf, Pasta, Pfanne, Kartoffel), das dort nur noch aufgewärmt wird. Die Portionen entsprechen den Extra-Personen.
- **Vorbereitung**: Tab „Vorbereitung“ mit zwei Sessions – Sonntag (Ziel höchstens 2 h) und Mittwochabend (Ziel höchstens 1 h). Gerichte, die bis Freitag nicht haltbar wären, kommen in die Mittwochs-Session; schnell verderbliche werden frisch zubereitet. Überschreitungen erscheinen als Warnung.
- **Einkaufsliste mit Zeitpunkt**: Jede Zutat zeigt, wann sie gebraucht wird (z. B. „So Vorbereitung“, „Do Abend kochen“).
- **PDF**: Button „PDF / Drucken“ in der App (Druckdialog → „Als PDF speichern“). Jeden Freitag erzeugt GitHub Actions zusätzlich ein PDF (Plan, Vorbereitung, Einkaufsliste), hängt es als Artefakt an den Lauf und schickt es per Mail, wenn die Secrets `RESEND_API_KEY` und `MAIL_TO` (optional `MAIL_FROM`) gesetzt sind. Ohne Domain kann der Resend-Testabsender nur an die eigene Konto-Adresse senden.
- **Datenbank-Migration**: Einmalig `migrations/0002_firma.sql` in der D1-Konsole ausführen.
- Manuell auslösen: Actions → Wochenplan → Run workflow → `step = pdf`.

## Meal Prep
- **Frühstück (immer süß), Mittagessen und Firma-Gerichte** müssen meal-prep-tauglich sein (Eintopf, Suppe, Curry, Auflauf, Lasagne, Chili, Bowl, Wrap, Pfanne, Pasta …, mind. 3 Tage haltbar). Schnitzel, Steak, Gebratenes, Pfannkuchen, Risotto, Gnocchi, Spätzle u. Ä. sind für Mittag/Firma ausgeschlossen. Das Abendessen (Do–So) wird frisch gekocht und ist davon nicht betroffen.
- **Import**: URLs mit Meal-Prep-Begriffen im Titel (Eintopf, Suppe, Curry, Auflauf, Bowl, Wrap, Frikadelle, „meal prep“ …) werden zuerst abgerufen.
- Nach dem Hochladen: Workflow `reblock` ausführen (verschärft die vorhandenen Rezepte), dann ein paar Mal `import`, danach `plan` mit „force“.
- **Frühstück** zum Vorbereiten: Overnight Oats, Bircher, Chia, Granola, Müsli, Porridge, Milchreis, Joghurt-\/Quarkspeisen, Muffins, Bananenbrot, Pancakes\/Waffeln. Ausgeschlossen: French Toast, Smoothies, Rührei, Schmarrn, Crêpes u. Ä.
- **Meal-Prep-Übersichtsseiten** (`seedPages` in `config/sources.json`: lecker „Meal Prep“/„Frühstück“, ALDI SÜD „Gerichte zum Vorkochen“, REWE „Meal-Prepping“): Die dort verlinkten Rezepte werden beim Import als Allererstes geholt.
- **Eigene Rezepte** (Instagram, YouTube, Blogs, Familienrezepte): in `config/manual-recipes.json` eintragen (url, title, servings, minutes, ingredients, optional steps und `slots` B/L/D/F). Der Schritt `import` lädt sie in die Datenbank, `reblock` lässt ihre Zuordnung unangetastet. Beispiel steht im Feld `_beispiel`.
- **Reiter „Rezepte“ in der App**: eigene Rezepte direkt eintragen (Titel, optional Link zu Instagram/YouTube/Blog, Portionen, Minuten, Zutaten eine pro Zeile, Mahlzeiten Frühstück/Mittag/Abend/Firma). Sperrliste wird geprüft, eigene Rezepte werden bevorzugt eingeplant und lassen sich dort wieder löschen. `reblock` ändert sie nicht.
- **Link statt Abtippen**: Im Reiter „Rezepte“ Link einfügen und „Auslesen“. Gelesen werden die Rezeptdaten von Blogs/Rezeptseiten (schema.org), bei YouTube die Videobeschreibung, bei Instagram die Beitragsbeschreibung über die öffentliche Embed-Seite (klappt nicht immer – dann den Beschreibungstext ins Textfeld kopieren). Titel, Portionen, Zeit und Zutaten werden eingetragen und können korrigiert werden.
- **Ersatzzutaten**: Steht eine gesperrte Zutat (z. B. Pilze, Feta, Kichererbsen) im Rezept, schlägt die App passenden Ersatz mit gleicher Menge vor (z. B. 300 g Champignons → 300 g Zucchini / Aubergine / Räuchertofu) oder lässt die Zutat weg. Die Auswahl ersetzt die Zeile; gespeichert wird erst ohne gesperrte Zutaten. Ersatzlisten stehen in `src/lib/substitutes.js`.
- **Name automatisch**: Er kommt aus der Seite (Rezepttitel, Videotitel) oder – bei eingefügtem Text/Instagram-Beschreibung – aus der ersten sinnvollen Zeile (ohne Emojis, Hashtags, Links). Gibt es keine, heißt das Rezept „Rezept mit <erste Zutat>“. Das Namensfeld bleibt editierbar.
- **Beliebige Seiten**: Gelesen werden schema.org-Rezeptdaten (JSON-LD und Microdata), YouTube-/Seitenbeschreibungen und Seitentext mit Abschnitt „Zutaten“.

## Rezepte per Link, Foto oder Text (mit KI zum Lesen)
- **Wo**: Reiter „Rezepte“ und – für einen bestimmten Platz im Plan – im Bearbeiten-Dialog unter „Eigenes Rezept für diesen Platz“. Dort das Rezept per **Link**, **Foto/Screenshot** (bis 3 Bilder) oder **Text** einlesen, prüfen, speichern; im Plan wird es direkt an dieser Stelle eingesetzt.
- **KI (Cloudflare Workers AI, Binding `AI`)** wird nur zum *Lesen* verwendet: Fotos/Screenshots und unstrukturierter Text werden in Titel, Zutaten und Schritte übertragen. Sie erfindet keine Gerichte (Prompt: nur übernehmen, was dasteht). Standardmodell `@cf/meta/llama-4-scout-17b-16e-instruct`, per Variable `AI_MODEL` änderbar. Kostenlos bis 10.000 Neurons/Tag, danach Fehlermeldung bis 00:00 UTC.
- **Zutaten → Einkaufsliste**: Die Zutaten werden wie bei importierten Rezepten gespeichert und erscheinen automatisch in Einkauf, Vorbereitung und PDF.
- **Schritte** liegen in der Tabelle `recipe_steps` (Migration `0003_steps.sql`, idempotent) und sind im Rezepte-Reiter sowie im Bearbeiten-Dialog unter „Zubereitung“ einsehbar.
- **Einrichtung**: In `wrangler.jsonc` die Zeile `"ai": { "binding": "AI" },` ergänzen und die SQL aus `migrations/0003_steps.sql` einmal in der D1-Konsole ausführen.
- **Video**: Im Formular „Video“ ein Kochvideo/Reel (bis 3 Minuten) wählen. Im Browser werden 6 Standbilder und die Tonspur (16-kHz-WAV) erzeugt – das Video selbst wird nicht hochgeladen. Die Tonspur wird mit Whisper (`@cf/openai/whisper-large-v3-turbo`) in Text umgewandelt, anschließend liest das Bildmodell Standbilder + gesprochenen Text zu einem Rezept (Titel, Zutaten, Schritte). Mengen werden nur übernommen, wenn sie genannt oder eingeblendet werden; Ergebnis immer prüfen.
- **HelloFresh gibt es nicht mehr**: Jeder Abend ist ein Rezept. Mo–Mi nur schnelle Gerichte (`weekday_dinner_max_minutes` in `config/rules.json`, Standard 30 min), Do–So bis `dinner_max_minutes` (40 min).

## KI-Prüfung der importierten Rezepte (Workers AI)

Schritt `review` im Workflow „Wochenplan“: Die Cloudflare-KI bewertet bis zu 150 (`import_limit`) noch ungeprüfte, importierte Rezepte pro Lauf:
echtes Alltagsgericht? Qualität 1–5, Exotik 1–5, warmes Abendessen, meal-prep-tauglich, süßes Frühstück.
Ergebnis steht in der Tabelle `recipe_ai`; danach läuft automatisch `reblock`.
Die KI darf Zuordnungen nur **streichen** (Qualität < 3, kein Gericht, Exotik > 3 für Abendessen), nie erweitern. Sperrliste und eigene Rezepte bleiben unberührt.

Einmalig: Dem Cloudflare-API-Token (`CF_API_TOKEN`) die Berechtigung **Workers AI → Read/Edit** hinzufügen.
Kostenlos reicht für grob 400+ Rezepte pro Tag; bei Kontingentende bricht der Lauf sauber ab, am nächsten Tag einfach wiederholen.
`REVIEW_REDO=1` prüft alles erneut.

## KI-Vorauswahl beim Import

Beim Import wählt die Workers-KI aus den Sitemap-URLs (Pool = 4× `import_limit`) die vielversprechenden Alltagsgerichte, Meal-Prep-Mittagessen und süßen Frühstücke aus; nur diese werden zuerst abgerufen. Die KI sieht nur URL-Namen und erfindet nichts, die Rezepte selbst kommen weiter von den Seiten. Abschalten mit `AI_SCOUT=0`. Fällt die KI aus oder ist das Kontingent leer, läuft der Import wie vorher.

## Gemini (kostenlos, Google AI Studio)

Secret `GEMINI_API_KEY` im GitHub-Repo anlegen (Key von aistudio.google.com). Dann gilt:
- **Planung:** Nach der regelbasierten Planung wählt Gemini für jedes Gericht der Woche aus echten Kandidaten der Datenbank (ca. 25–40 je Platz, bisherige Wahl inklusive). Regeln stehen in `config/gemini-rules.md` (aus dem alten Make-Prompt), dazu Historie der letzten 5 Wochen und Favoriten. Gemini darf nur vorgelegte IDs wählen; ungültige oder doppelte Wahlen werden verworfen. Bei Fehlern bleibt der Plan unverändert. Abschalten: `GEMINI_PLAN=0`.
- **Import-Vorauswahl und Review** (`review`) nutzen Gemini statt Cloudflare-KI, sobald der Key da ist (Pause `GEMINI_DELAY_MS`, Standard 4500 ms, wegen Minutenlimit). Ohne Key läuft weiter Cloudflare Workers AI.
- Modell: `GEMINI_MODEL` (Standard gemini-3.8-flash, mit Ausweichmodellen).
- Websuche über Gemini (Search Grounding) ist im kostenlosen Tarif der 3.x-Modelle nicht verfügbar und deshalb nicht eingebaut.
- Linsen und Polenta stehen jetzt auf der Sperrliste (danach `reblock` ausführen).

## Neu erzeugen ohne Verlust

Wird ein vorhandener Plan überschrieben (`force` oder Knopf „Woche neu erzeugen“), bleiben Frühstück, Mittagessen und Firmenessen aller Tage bis übermorgen unverändert (bei Resten vom Abend auch das zugehörige Abendessen). Diese Rezepte werden im neuen Rest der Woche nicht noch einmal verwendet. Anpassen mit `KEEP_DAYS` (Anzahl Tage nach heute, Standard 2), abschalten mit `KEEP_DAYS=0`.

## Gemini schreibt die Rezepte (Standard mit GEMINI_API_KEY)

Beim Planen schreibt Gemini für jeden Platz der Woche ein vollständiges Rezept (Abendessen, Firma, Mittag, Frühstück in dieser Reihenfolge, jeweils mit den schon gewählten Titeln als „nicht wiederholen“). Jedes Rezept wird gegen die Sperrliste geprüft (abgelehnte werden einmal neu angefordert), klassifiziert und als Quelle `gemini` in der Datenbank gespeichert – inklusive Schritten. Es erscheint dann überall wie ein normales Rezept: Einkaufsliste, Meal-Prep-Plan, Tauschen, „Mag ich“/„Nie wieder“. Bei Fehlern bleibt das bisherige Rezept des Plans. `GEMINI_PLAN_MODE=choose` wählt stattdessen nur aus vorhandenen Rezepten, `GEMINI_PLAN=0` schaltet Gemini beim Planen ab.
