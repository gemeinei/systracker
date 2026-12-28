# SysTracker — Portainer- & Mobile-PWA-Paket

Dieses Paket macht deine **SysTracker**-App sofort einsatzbereit für **Portainer** und verwandelt sie kostenlos in eine installierbare **App (PWA)** auf **iPhone 13 (iOS Safari)** und **Xiaomi (Android Chrome)** — komplett ohne App Store, ohne Developer-Gebühren und inklusive **Offline-Modus** (sobald HTTPS läuft).

> **Datenschutz by Design:** Alle Einträge & Einstellungen werden lokal im `localStorage` des jeweiligen Handys gespeichert. Dein iPhone hat also automatisch deine Werte und das Xiaomi deines Kollegen seine eigenen — ganz ohne Login oder Datenbank.

---

## Ordnerstruktur

```text
systracker/
├── Dockerfile                 # Schlankes nginx:1.27-alpine Image
├── docker-compose.yml         # Standard-Stack (z. B. Portainer -> Git Repository)
├── docker-compose.mount.yml   # Alternative für Portainer Web-Editor (Mount)
├── nginx.conf                 # Korrekte MIME-Types, Cache-Steuerung, /health
└── public/
    ├── index.html             # Deine App (PWA-fähig, iOS Safe Areas, Install-Button)
    ├── manifest.json          # App-Name, Farben, Icons, Vollbildmodus
    ├── sw.js                  # Service Worker (Offline-Caching & schnelle Updates)
    ├── icon.svg               # Vektor-Icon
    ├── icon-192.png           # Android/Xiaomi App-Icon
    ├── icon-512.png           # Android/Xiaomi Splash-/Adaptive-Icon
    └── apple-touch-icon.png   # iPhone 13 Home-Bildschirm-Icon (180x180)
```

---

## 1. In Portainer einfügen (2 einfache Wege)

### Weg A (Empfohlen): Über GitHub → Portainer „Repository“
1. Lade den Ordner `systracker` in ein (gerne privates) **GitHub-Repository** hoch.
2. In Portainer: **Stacks → Add stack**.
3. Name: `systracker`.
4. **Build method:** `Repository` auswählen.
5. Git-URL eintragen (bei privatem Repo GitHub-Token angeben), Compose path: `docker-compose.yml`.
6. Optional **GitOps updates** aktivieren → jede Änderung wird automatisch neu gebaut.
7. Auf **Deploy the stack** klicken → erreichbar unter `http://<SERVER-IP>:8080`.

*(Tipp: Falls Port `8080` belegt ist, einfach in Portainer bei „Environment variables“ `SYSTRACKER_PORT=8090` setzen.)*

### Weg B: Ohne Git direkt über Portainer Web-Editor
1. Kopiere den Ordner `public/` und die Datei `nginx.conf` auf euren Server nach `/opt/systracker/`.
2. Öffne Portainer → **Stacks → Add stack → Web editor**.
3. Füge den Inhalt aus `docker-compose.mount.yml` ein.
4. Auf **Deploy the stack** klicken.

---

## 2. Kostenlos HTTPS holen (wichtig für echte PWA + Xiaomi!)

**Warum?** Android/Xiaomi Chrome bietet den echten **„App installieren“-Modus (Standalone + Offline Service Worker)** nur über **HTTPS** an (auf reinem `http://IP:8080` gibt es nur eine einfache Browser-Verknüpfung).

**3 komplett kostenlose Optionen:**
1. **Tailscale (einfachste Lösung für 2 Personen, keine offenen Ports):**
   - Beide installieren kostenlos Tailscale (iPhone 13 + Xiaomi) und melden sich im selben Tailnet an (oder Server freigeben).
   - Auf dem Server `tailscale serve https / http://127.0.0.1:8080` → automatisch gültiges HTTPS-Zertifikat, nur für euch erreichbar!
2. **Cloudflare Tunnel (kostenlos, wenn ihr eine Domain habt):**
   - Tunnel zeigt auf `http://systracker:80` → automatisch HTTPS über Cloudflare ohne Port-Freigabe.
3. **Null-Server-Bonus: GitHub Pages (kostenlos, 2 Minuten):**
   - Wenn ihr den Inhalt von `public/` in ein GitHub-Repo schiebt und **Settings → Pages** aktiviert, bekommt ihr sofort kostenloses HTTPS (`https://<user>.github.io/<repo>/`) — ideal als Backup oder sofortiger Test!

---

## 3. Als kostenlose App auf den Handys installieren

### 📱 iPhone 13 (Safari)
1. Eure SysTracker-URL in **Safari** öffnen (nicht Chrome!).
2. Unten auf das **Teilen-Symbol** (Quadrat mit Pfeil nach oben) tippen.
3. **„Zum Home-Bildschirm“** wählen → **„Hinzufügen“**.
4. Fertig! SysTracker liegt mit eigenem Icon auf dem Home-Screen und startet im echten Vollbildmodus ohne Safari-Leisten.

### 📱 Xiaomi (Google Chrome)
1. Eure **HTTPS**-URL in **Chrome** öffnen (nicht im Xiaomi Mi Browser — Chrome hat die beste PWA-Unterstützung!).
2. Oben in der App erscheint automatisch der Button **„📲 App installieren“** (oder alternativ: Chrome-Menü `⋮` → **„App installieren“** / **„Zum Startbildschirm hinzufügen“**).
3. Bestätigen → SysTracker wird wie eine normale App im App-Drawer & auf dem Startbildschirm abgelegt und funktioniert dank Service Worker sogar **offline**.

*(Falls MIUI/HyperOS die Verknüpfung blockiert: Einstellungen → Apps → Chrome → Berechtigungen → „Startbildschirm-Verknüpfungen“ erlauben.)*

---

## 4. Weitere Apps genau so hinzufügen
Das Muster (`public/` + `Dockerfile` + `docker-compose.yml`) könnt ihr für **jede** weitere Self-Made-Web-App (z. B. Trainings-Tracker, Budget-App, Habit-Tracker) exakt kopieren — nur anderen Port (`8081`, `8082`, ...) oder eigene Subdomain über Nginx Proxy Manager / Traefik vergeben.
