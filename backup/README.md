# Backup and restore

## Format 4

Create a new full backup per scope after deployment. The File API and Python
tools require manifest format 4 and cursor version 4. Archive discovery skips
older formats and explicit restores reject them. Keep older archives separate.
The Python client reads the latest cursor from stored manifests and requests
a full backup if no usable chain exists or the API returns 410 for an expired
cursor. Only the File API accesses application data.

Every archive contains `users.json`, an array of internal UUID, issuer, subject,
username and displayName records. Protect the archives as personal data.
The existing authenticated backup and restore routes retain their permissions,
including access for clients outside the directory allowlist. Only trusted
callers should have File API access. A backup can reveal external identity
mappings even though the directory search API omits them. Only restore trusted
archives. Keycloak data, tokens, credentials and provider configuration are
outside these backups.

Workspace full backups include all registered identities. Scoped full backups
include only identities referenced in that subtree. Incremental archives
include new and changed users within scope, plus every user required for the
included entries. User-only changes can produce an empty entries array.
Document and user records share a repeatable-read snapshot and revision counter.
User registration and profile changes advance users.changed_revision without
document journal events or retention changes. A missing referenced identity
stops backup with 409 BACKUP_MISSING_USER_REFERENCE. Repair the mapping or
explicitly remove the stale reference before retrying.

Restore creates missing identities with their archived UUIDs. Workspace restores
apply archived profiles for matching identities. Scoped restores preserve
existing destination profiles, including those used outside the scope.
Neither restore deletes additional users. Local changes get local revisions.
Conflicting UUID or issuer/subject mappings fail with 409 RESTORE_IDENTITY_CONFLICT.
Missing required archive identities fail with 400 MISSING_ARCHIVE_USER.
Users and documents commit together or roll back together. No imported record
grants access or changes authentication. Existing scope and chain checks apply.

Use `--confirm-full` when intentionally replacing an existing chain. Even
with confirmation a type change on an existing UUID fails with HTTP 409
(`RESTORE_TYPE_CONFLICT`). Invalid types and unsupported formats fail with
HTTP 400. Neither failure applies the archive.

Each record also contains `title`, `description`, `tags` and the explicit
`metadata` object. Restore validates these against the current registry and
replaces all four, including empty values. It generates fresh local metadata
revisions. Creation defaults are stored as ordinary values. Restore never
fills absent optional fields. Archives missing required values fail validation.
Registry definitions and validators are excluded.
Format 4 stores `stringSet` fields as canonical JSON arrays in `metadata`.
Both full and incremental archives distinguish an absent key from `[]`.
Restore validates complete sets against the registry and preserves that distinction.
A metadata-only delta includes the full changed entry and its blob. Applying
it has the same restore epoch and collaboration effects as any file restore.

The archive-wide 1 GiB limit applies to `entries.json` together with the other
members. The separate 16 MiB entries limit is gone. The File API stages
metadata on disk and processes one record at a time. Allow temporary disk
space for the ZIP, uncompressed members and staged records. Individual blobs
still have a 50 MiB limit. Existing entry-count, journal and timeout limits apply.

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
