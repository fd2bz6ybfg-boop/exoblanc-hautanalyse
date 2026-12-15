# EXOBLANC Hautanalyse (Prototyp)

Web-App für Kosmetikstudios: Foto der Kundin, 3D-Gesicht mit Markierungen
(Rötungen, Glanz, Pigmentflecken, feine Linien) und Punktzahlen.

- Alles läuft im Browser. Das Foto verlässt das Gerät nicht.
- Werte sind Schätzungen aus dem Foto, keine Messung und keine Diagnose.

Lokal starten: `python3 -m http.server` im Ordner, dann http://localhost:8000 öffnen.

Fremde Bausteine in `vendor/`: MediaPipe Face Landmarker (Google, Apache-2.0)
und three.js (MIT), Lizenzen liegen jeweils dabei.
