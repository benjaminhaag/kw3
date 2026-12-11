# Backup and restore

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
