# Blockeditor-Stabilisierung

## Aktueller Stand

**NOT READY.** Die gezielten Regressionen decken den Nesting-Filter und die Rekonstruktion eines bereits synchronisierten Nachweises ab. Die Prüfung mit zwei Browser-Clients und die vollständige Abnahme des Navigations- und Authentifizierungsverhaltens stehen aus. Der gemeldete Upstream-Datenverlust bei Undo bleibt ein möglicher Beta-Blocker.

| Finding | Validierung und Änderung | Offene Prüfung |
|---|---|---|
| BE-01 Nesting | Der Filter hat bisher jede dokumentändernde Transaktion mit ungültiger Verschachtelung verworfen. Er lässt jetzt Yjs-Übernahmen anhand von `ySyncPluginKey` und `isChangeOrigin` zu. Bereits ungültige Dokumente bleiben bearbeitbar. `restrictNesting.ts`, `restrictNesting.test.ts`. | Alter Dokumentstand, konkurrierende Strukturänderungen und Wiederöffnen mit der vollständigen Editor-Integration prüfen. |
| BE-02 Kausale Nachweise | Die Veröffentlichung nach der PUT-Antwort ließ ein Ausfallfenster. `saveReceipts.ts` und `useAutosave.ts` hinterlegen den Nachweis vor dem PUT unter dem SHA-256-ETag des Bodys. Der PUT wartet auf die Live-Bestätigung des Providers. Die Konfliktauflösung prüft weiterhin den tatsächlich geladenen Dateiinhalt und rekonstruiert den historischen Zustand. Verifizierbare Nachweise werden wiederverwendet. `saveReceipts.test.ts` prüft die Rekonstruktion und verwirft abweichenden Inhalt. | Verlorene PUT-Antwort, parallele PUTs, verzögerte Bestätigung und Generationswechsel über echte Verbindungen prüfen. |
| BE-03 Navigation | Die SPA konnte das iframe entfernen, ohne den Schutz des Browser-Tabs auszulösen. `main.tsx`, `EditorPage.tsx`, `EditorHost.tsx` und `BlockEditor.tsx` blockieren die Navigation und fragen die konkrete iframe-Sitzung ab. Der Editor sperrt lokale Eingaben, bis der Nutzer abbricht oder navigiert. | Browser-Historie, Speicherfehler, schnelle Dokumentwechsel und verspätete Nachrichten manuell prüfen. |
| BE-04 Authentifizierung und Infrastruktur | `useAutosave.ts` gibt einen durch HTTP 401 blockierten Save bei einem neuen Token erneut frei und begrenzt Infrastruktur-Retries. `BlockEditor.tsx` bietet beim terminalen Verbindungsfehler einen erneuten Einstieg an. | Automatische Erholung der WebSocket-Authentifizierung bei temporärem JWKS-Ausfall und vor der ersten Editorsynchronisierung bleibt offen. |
| BE-05 Kollaboratives Undo | Der installierte y-prosemirror-Code kennzeichnet Undo und Redo mit `isChangeOrigin`. Der neue Filter akzeptiert diese Transaktionen. Das belegt allein keine gültige Rekonstruktion des ProseMirror-Baums. | Zwei Clients verwenden. A wandelt einen Absatz in einen Listeneintrag um. Nach Ablauf des Undo-Erfassungsintervalls rückt B einen zweiten Block darunter. A macht seine Typänderung rückgängig. Inhalt beider Clients und den PUT-Body vergleichen, Datei erneut öffnen, anschließend Redo prüfen. |
| BE-06 Rückmeldung | Zurückgestellt. Die Strukturregeln können Menüaktionen, Tastenkürzel und weitere ProseMirror-Transaktionen gemeinsam blockieren. Eine konsistente Rückmeldung braucht eine eigene Integration in die Editoroberfläche. | Nach der Beta. |

Die manuelle Recovery beim Generationswechsel, die flüchtige Room-Historie und die clientseitige Persistierung über die File API bleiben Teil des Designs. Dateischreibzugriffe nutzen weiterhin `If-Match` und die bestehende serverseitige Generationsprüfung. Automatische Recovery beim Generationswechsel und langfristige Yjs-Kompaktierung bleiben zurückgestellt.

## Ausgeführte Prüfungen

- `node --test block-editor/test/*.test.ts` unter Node 24. Vier Tests erfolgreich.
- `node block-editor-backend/test/reproduce-undo.mjs` meldet reproduzierbaren Verlust von W und X und beendet sich mit Exitcode 1. Verwendet wurden BlockNote 0.57.0, y-prosemirror 1.3.7 und Yjs 13.6.33 aus den installierten Paketen. Zwei Yjs-Dokumente simulieren die Struktur?nderungen und den Undo-Schritt. Ein Browser- oder PUT-Test wurde damit nicht durchgef?hrt.
- `git diff --check` erfolgreich.
- Unter Node 26 Alpine waren `npm run build` einschließlich `tsc -b` in `block-editor` und `frontend` erfolgreich. Vite meldete große Bundles.
- `npm run typecheck` war in `block-editor-backend` und `file-api` erfolgreich.
- `npm run lint -- --format unix` war in allen vier Paketen erfolgreich. Zwei vorhandene Hook-Fehler wurden durch benannte Renderfunktionen in den Mathematikblöcken behoben. Der ungenutzte Map-Eintrag, der das Linting der File API blockierte, wurde entfernt. Bestehende Warnungen und eine neue Warnung zum synchronen Setzen des Dialogstatus im Navigationseffekt bleiben sichtbar.

## Manuelle Abnahme

1. Ungültig verschachtelte Datei öffnen, tippen, speichern und erneut öffnen. Die untergeordneten Blöcke müssen erhalten bleiben.
2. In zwei Tabs gleichzeitig einrücken und den Typ des Elternblocks ändern. Beide Ansichten und den gespeicherten Stand vergleichen. Das Undo-Szenario aus BE-05 separat durchführen.
3. Die Antwort eines erfolgreich abgeschlossenen PUTs unterbrechen. Den schreibenden Tab schließen und im zweiten Tab weiterarbeiten. Dasselbe mit einem tatsächlich fehlgeschlagenen PUT wiederholen. Einen extern veränderten Dateistand als Konfliktfall prüfen.
4. Mit sauberen, geänderten und gerade speichernden Dokumenten navigieren. Browser-Zurück und Browser-Vorwärts, Cancel, Discard und Save and leave prüfen. Bei blockiertem PUT muss der Editor geöffnet bleiben.
5. Den Token während eines Save erneuern. Danach File API und Identity Provider separat unterbrechen. Reconnect in dieselbe Generation prüfen und nach Neustart des Backends den Draft exportieren.
