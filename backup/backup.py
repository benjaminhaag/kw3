#!/usr/bin/env python3
import argparse
import os
import tempfile
import uuid
from pathlib import Path
from urllib.parse import urlencode
from zipfile import ZipFile

from api import Api, ApiError, archives, manifest, run


def main():
    parser = argparse.ArgumentParser(description="Save a KW3 backup to BACKUP_LOCATION.")
    parser.add_argument("--incremental", action="store_true")
    args = parser.parse_args()
    api = Api()
    api.location.mkdir(parents=True, exist_ok=True)
    previous = archives(api) if args.incremental else []
    route = "/backup"
    if any(info["type"] == "full" and info["sourceId"] == previous[-1][2]["sourceId"]
           for _, _, info in previous):
        route += "?" + urlencode({"since": previous[-1][2]["toCursor"]})
    try:
        response = api.request(route)
    except ApiError as error:
        if not (previous and error.status == 410 and error.code == "BACKUP_CURSOR_EXPIRED"):
            raise
        response = api.request("/backup")

    with response, tempfile.TemporaryDirectory(dir=api.location) as staging:
        temporary = Path(staging) / "backup.zip"
        size = 0
        with temporary.open("wb") as file:
            while chunk := response.read(1024 * 1024):
                size += len(chunk)
                if size > 2**30:
                    raise ValueError("Backup exceeds 1 GiB.")
                file.write(chunk)
            file.flush()
            os.fsync(file.fileno())
        with ZipFile(temporary) as archive:
            if archive.testzip() is not None:
                raise ValueError("Invalid backup ZIP.")
        info = manifest(temporary)
        if info["scope"] != api.scope or info["type"] not in ("full", "delta"):
            raise ValueError("Unexpected backup scope or type.")
        identifier = uuid.UUID(info["backupId"])
        destination = api.location / f"{info['type']}-{identifier}.zip"
        if os.name == "nt":
            temporary.rename(destination)
        else:
            os.link(temporary, destination)
    print(destination)


if __name__ == "__main__":
    run(main)
