# EXOBLANC Hautanalyse (Prototyp)

Web-App für Kosmetikstudios. Die Kamera geht an, dann wird ein Bereich gewählt
(Falten, Hautstruktur, Rötungen, Pigmentflecken, Poren) und aufgenommen. Jede Aufnahme
ergibt ein 3D-Gesicht mit Markierungen und Stufen von 1 (sehr leicht) bis
5 (sehr stark). Am Schluss gibt es eine Übersicht.

- Alles läuft im Browser. Das Foto verlässt das Gerät nicht.
- Werte sind Schätzungen aus dem Foto, keine Messung und keine Diagnose.
- `analysis.js`: Qualitäts-Check (Gesichtsgröße, Kopfhaltung, Licht, Schärfe),
  Falten über die Hesse-Matrix (lange, schmale Vertiefungen), Flecken als runde
  dunkle Stellen, Hautstruktur als Unebenheit mittlerer Größe, Rötung gegenüber
  dem eigenen Hautton, Poren als kleine dunkle Punkte in Stirn, Nase, Wangen und
  Kinn. Für die Ansichten wie bei Analysegeräten wird die Hautfarbe in Melanin
  (braun) und Hämoglobin (rot) zerlegt, Licht und Schatten werden herausgerechnet.
  Die Skala 1 bis 5 (`lo`/`hi` in `CATS`) ist an wenigen
  Porträts eingestellt und muss mit echten Fotos ohne Make-up nachgeeicht werden.

Lokal starten: `python3 -m http.server` im Ordner, dann http://localhost:8000 öffnen.
Auf Handy oder Tablet geht die Kamera nur über eine https-Adresse.

Fremde Bausteine in `vendor/`: MediaPipe Face Landmarker (Google, Apache-2.0)
samt Gesichtsmodell und three.js (MIT), Lizenzen liegen jeweils dabei.
