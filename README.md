# SysTracker v2 — Portainer (SQLite) + Leaderboard + Langzeit-Archiv

Deine **SysTracker**-App läuft jetzt in zwei Modi:

* **Standalone / GitHub Pages:** 100 % offline-fähig im Browser (`localStorage`) inklusive lokalem Langzeit-Archiv & CSV-Export.
* **Mit Portainer-Backend (`server.js` + `node:sqlite`):** Persistente **SQLite-Datenbank** (`/data/systracker.db`), automatischer **Sync**, gemeinsames **🏆 Kumpel-Leaderboard** (Heute / 7 Tage / 30 Tage + Live-Status + Clean-Streaks) und **📅 Langzeit-Archiv** (bis 1 Jahr + Tageschart + CSV-Export).

---

## Ordnerstruktur

```text
systracker/
├── package.json               # Zero-Dependency Node-Manifest
├── server.js                  # HTTP- + SQLite-Backend (Sync, Leaderboard, Archiv)
├── Dockerfile                 # Schlankes node:24-alpine Image (läuft als non-root)
├── docker-compose.yml         # Portainer Stack (Git Repository + Volume systracker_data)
├── docker-compose.mount.yml   # Alternative für Portainer Web-Editor (Host-Mount)
└── public/                    # Frontend PWA (auch direkt auf GitHub Pages lauffähig)
```

---

## 1. In Portainer einfügen (mit dauerhaftem Speicher!)

### Weg A (Empfohlen): GitHub → Portainer „Repository“
1. In Portainer: **Stacks → Add stack**.
2. Name: `systracker`.
3. **Build method:** `Repository`.
4. Repository URL: `https://github.com/gemeinei/systracker`
5. Reference: `refs/heads/main` · Compose path: `docker-compose.yml`.
6. Optional unter **Environment variables**:
   * `SYSTRACKER_PORT` (Standard: `8080`)
   * `TEAM_PIN` (optionaler gemeinsamer Zugangscode für `/api/*`, leer = ohne PIN im Tailnet)
7. Auf **Deploy the stack** klicken.

*(Die Datenbank wird automatisch im Docker-Volume `systracker_data` gespeichert und überlebt jeden Neustart und jedes Update!)*

### Weg B: Ohne Git direkt über Portainer Web-Editor
1. `server.js`, `package.json` und `public/` nach `/opt/systracker/` auf den Server legen.
2. Inhalt aus `docker-compose.mount.yml` in Portainer → **Stacks → Add stack → Web editor** einfügen → **Deploy**.

---

## 2. Kostenloses HTTPS für iPhone 13 & Xiaomi (Tailscale)

Da euer Server im Tailnet hängt:
```bash
tailscale serve --bg http://127.0.0.1:8080
```
Danach ist eure App inklusive **Sync, Leaderboard & Archiv** über `https://<EUER-SERVER>.ts.net` erreichbar:
* **iPhone 13 (Safari):** URL öffnen → **Teilen → Zum Home-Bildschirm**.
* **Xiaomi (Chrome):** URL öffnen → **„📲 App installieren“** (oder `⋮ → App installieren`).

*(Alternativ könnt ihr die GitHub-Pages-App weiter nutzen und in den ⚙️ Einstellungen einfach eure Portainer-URL als „Portainer Server-URL“ eintragen — CORS ist im Backend bereits aktiv!)*

---

## API-Übersicht

* `GET /api/health` — Status, Version & Zähler (ohne PIN)
* `POST /api/sync` — Profil, Einstellungen & Einträge synchronisieren
* `GET /api/leaderboard?days=1|7|30&tzOffset=...` — Rankings, Live-Werte & Clean-Streaks
* `GET /api/archive?userId=...&days=14|30|90|365&tzOffset=...` — Tageswerte, KPIs & Historie
* `DELETE /api/entries/:userId/:entryId` — Eintrag löschen (Soft-Delete)
* `POST /api/reset` — Alle Einträge eines Users zurücksetzen
