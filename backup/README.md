# Backup and restore

## Format 2

After migration, run `python3 backup/backup.py` once for **each scope**.
Use the same backup location for subsequent incremental runs. Archive
discovery skips unsupported versions. Explicit restore rejects them. Store
old archives separately. No version 1 cursor or chain can be continued.

The manifest carries `formatVersion: 2`. Each record in `entries.json` has the
exact stored name and its immutable `type`, including `directory` or `unknown`.
Cursor version 2 starts a fresh lineage. The upgrade rotates the source ID
and invalidates previous restore lineages while retaining local journal
revisions, scope overlap checks and full replacement confirmation.
Use `--confirm-full` when intentionally replacing an existing chain. Even
with confirmation a type change on an existing UUID fails with HTTP 409
(`RESTORE_TYPE_CONFLICT`). Invalid types and unsupported formats fail with
HTTP 400. Neither failure applies the archive.

## Running the scripts

Requires Python 3.10+ on the host. Copy [template.env](template.env) to `.env` in this directory and fill in the API URL, Keycloak realm issuer, client credentials and backup location. Keep the file private. The client must use Keycloak service accounts and receive the File API audience.

```sh
python3 backup/backup.py               # Full
python3 backup/backup.py --incremental # Delta, or Full if there is no usable cursor
python3 backup/restore.py              # Latest Full and its Deltas
```

Set `BACKUP_SCOPE` to a folder or file UUID for partial backup or restore. Leave it empty for the entire File API. Backup and restore use the configured File API URL and the same access token checks. Restore replaces the selected scope. Use `--confirm-full` to replace a different established restore chain.

To restore a specific Full archive, run `python3 backup/restore.py /path/to/backup.zip`. This uses the scope in that archive and applies only that archive.

For cron, use absolute paths. The scripts read `backup/.env` beside themselves, regardless of cron's working directory. Environment variables override the file.

```cron
0 2 * * 0 /usr/bin/python3 /opt/kw3/backup/backup.py
0 2 * * 1-6 /usr/bin/python3 /opt/kw3/backup/backup.py --incremental
```
