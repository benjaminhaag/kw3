# Knowledge Workspace 3

This version is built on top of nodejs 26 (current LTS as of Dec 2026)

## Start

```
docker compose up -d
```

## Roadmap

### 1. Storage & File Management

- [ ] PostgreSQL-Datenbank für Metadaten
- [ ] Dateipersistierung
- [ ] Verzeichnisverwaltung
- [ ] Dateioperationen (Move, Rename, Copy, Delete)
- [ ] Upload und Download
- [ ] Dateiversionierung und Änderungshistorie
- [ ] Git-Integration (GitHub/GitLab)
- [ ] Backup und Restore
- [ ] Datenbankmigrationen
- [ ] Konsistenz zwischen Datenbank und Dateisystem

### 2. Identity & Access Management

- [x] Keycloak-Integration
- [x] Benutzerverwaltung
- [ ] Rechteverwaltung
- [ ] Gruppenverwaltung
- [ ] Berechtigungen auf Datei- und Verzeichnisebene
- [x] Absicherung der REST- und WebSocket-Schnittstellen
- [ ] Audit-Log

### 3. Frontend & User Experience

- [ ] Dateiexplorer
- [ ] Anwendungsnavigation und Routing
- [ ] Editorverwaltung anhand des Dateityps
- [ ] Benutzereinstellungen
- [ ] Fehlerbehandlung und Benachrichtigungen
- [ ] Dateisuche
- [ ] Einheitliches UI und Designsystem
- [ ] Anzeige des Speicher- und Verbindungsstatus

### 4. Collaborative Editing

- [x] Draw.io-Integration (PoC)
- [x] Realtime Collaboration (PoC)
- [x] Autosave (PoC)
- [ ] Weitere kollaborative Editoren
- [ ] Einheitliche Schnittstelle für Editorintegrationen
- [ ] Reconnect und Wiederherstellung nach Verbindungsabbrüchen
- [ ] Konfliktbehandlung und Absicherung gegen Datenverlust
- [ ] Skalierbarkeit der Collaboration-Backends

### 5. Quality Assurance

- [ ] Unit-Tests
- [ ] Integrationstests
- [ ] End-to-End-Tests
- [ ] Multi-User- und Concurrency-Tests
- [ ] Security-Tests
- [ ] Last- und Performancetests
- [ ] Dependency- und Lizenzprüfung

### 6. DevOps & Operations

- [ ] CI/CD-Pipeline
- [ ] Production Builds
- [ ] Deployment
- [ ] Reverse Proxy und TLS
- [ ] Secrets Management
- [ ] Environment Management (Dev, Staging, Production)
- [ ] Healthchecks und Readiness Checks
- [ ] Logging, Monitoring und Alerting
- [ ] Release- und Rollback-Strategie
- [ ] Update-Strategie für Drittkomponenten wie Draw.io

### 7. Produkt & Dokumentation

- [ ] Architekturdokumentation
- [ ] API-Dokumentation
- [ ] Entwicklerdokumentation
- [ ] Benutzerdokumentation
- [ ] Installations- und Betriebsdokumentation
- [ ] Lizenzierung des eigenen Produkts
- [ ] Datenschutzkonzept

