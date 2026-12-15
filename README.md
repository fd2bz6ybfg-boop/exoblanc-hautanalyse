# EXOBLANC Hautanalyse (Prototyp)

Web-App für Kosmetikstudios. Die Kamera geht an, dann wird ein Bereich gewählt
(Falten, Hautstruktur, Rötungen, Pigmentflecken) und aufgenommen. Jede Aufnahme
ergibt ein 3D-Gesicht mit Markierungen und Stufen von 1 (sehr leicht) bis
5 (sehr stark). Am Schluss gibt es eine Übersicht.

- Alles läuft im Browser. Das Foto verlässt das Gerät nicht.
- Werte sind Schätzungen aus dem Foto, keine Messung und keine Diagnose.

Lokal starten: `python3 -m http.server` im Ordner, dann http://localhost:8000 öffnen.
Auf Handy oder Tablet geht die Kamera nur über eine https-Adresse.

Fremde Bausteine in `vendor/`: MediaPipe Face Landmarker (Google, Apache-2.0)
samt Gesichtsmodell und three.js (MIT), Lizenzen liegen jeweils dabei.
