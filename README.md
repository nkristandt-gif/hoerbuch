# Hörbuch (Web-App)

Hörbuch-Player für den iPhone-Home-Bildschirm, ohne App Store und ohne Build-Schritt.
Die Hörbücher kommen aus dem Google-Drive-Ordner „Hörbuch“ (nur Lesezugriff).

- `player.js`: Wiedergabe, Sleeptimer, Sperrbildschirm-Tasten (samt Umgehung des iOS-Fehlers beim Dateiwechsel)
- `config.js`: Google-Client-ID (Typ Webanwendung, Weiterleitungs-URI = Adresse der App mit `/` am Ende)
- `drive.js`: Google-Anmeldung und Lesen des Drive-Ordners
- `library.js`: Hörbücher, Vorausladen und Offline-Speicher
- `store.js`: Fortschritt, Testprotokoll, gespeicherte Audiodateien
- `app.js`: Oberfläche und Startanimation
- `sw.js`: Offline-Start

Lokal starten: `python3 -m http.server` und <http://localhost:8000> öffnen.

Die Schrift „Great Vibes“ steht unter der SIL Open Font License 1.1.
