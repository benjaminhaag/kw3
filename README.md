# Knowledge Workspace 3

[Backup and restore](backup/README.md)

This version is built on top of nodejs 26 (current LTS as of Dec 2026)

## Start

```
docker compose up -d
```

## Source files and citations

Create a **Source** in Explorer to open a `.cite` file in the [Source Editor](source-editor/README.md).
In a block document, use `/cite` to select a source. The citation stores the
source file UUID. Its link displays the current filename without the final
`.cite` suffix, so renames and moves preserve the reference. Open block
editors check source names on activation and every 30 seconds while visible.

Sources participate in the ordinary full and incremental backup workflow.
A partial backup includes sources within its scope. Citations pointing at
sources outside that scope can appear unresolved after restore. The filename
shown by the editor can be shared by multiple sources and is independent of
future publication citation keys.
