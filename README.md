# Hörbuch (Web-App)

Hörbuch-Player für den iPhone-Home-Bildschirm, ohne App Store und ohne Build-Schritt.
Diese erste Version prüft, ob die Wiedergabe bei gesperrtem Bildschirm zuverlässig läuft.

- `player.js`: Wiedergabe, Sleeptimer, Sperrbildschirm-Tasten (samt Umgehung des iOS-Fehlers beim Dateiwechsel)
- `library.js`: Testbücher und eigene Dateien
- `store.js`: Fortschritt, Testprotokoll, gespeicherte Audiodateien
- `app.js`: Oberfläche und Startanimation
- `sw.js`: Offline-Start

Lokal starten: `python3 -m http.server` und <http://localhost:8000> öffnen.

Die Schrift „Great Vibes“ steht unter der SIL Open Font License 1.1.
