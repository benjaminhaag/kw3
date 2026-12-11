#!/usr/bin/env python3
import argparse
import base64
import json
from pathlib import Path

from api import Api, archives, manifest, run


def revision(cursor):
    return int(json.loads(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))["revision"])


def main():
    parser = argparse.ArgumentParser(description="Restore the latest KW3 chain for BACKUP_SCOPE.")
    parser.add_argument("archive", nargs="?", type=Path, help="restore only this Full archive using its scope")
    parser.add_argument("--confirm-full", action="store_true")
    args = parser.parse_args()
    if args.archive:
        info = manifest(args.archive)
        if info.get("type") != "full":
            raise ValueError("An explicitly selected archive must be a Full backup.")
        api = Api(scope=info["scope"])
        available = [(info["createdAt"], args.archive, info)]
    else:
        api = Api()
        available = archives(api)
    full = next((index for index in reversed(range(len(available)))
                 if available[index][2]["type"] == "full"), None)
    if full is None:
        raise ValueError(f"No Full backup for scope {api.scope} in {api.location}. "
                         "For a renamed or partial Full archive, you can pass its ZIP path directly.")
    _, path, info = available[full]
    chain = [path]
    applied = revision(info["toCursor"])
    for _, path, delta in available[full + 1:]:
        if delta["type"] != "delta" or delta["sourceId"] != info["sourceId"]:
            continue
        end = revision(delta["toCursor"])
        if end <= applied:
            continue
        if revision(delta["fromCursor"]) > applied:
            raise ValueError(f"Missing delta before {path.name}.")
        chain.append(path)
        applied = end
    for index, path in enumerate(chain):
        headers = {"Content-Type": "application/zip", "Content-Length": str(path.stat().st_size)}
        if index == 0 and args.confirm_full:
            headers["X-Confirm-Full-Restore"] = "true"
        print(f"Applying {path.name}", flush=True)
        with path.open("rb") as file, api.request("/restore", data=file, headers=headers) as response:
            result = json.loads(response.read(65536))
        if type(result.get("applied")) is not bool:
            raise ValueError("Invalid restore response.")
        print("Restored" if result["applied"] else "Already applied")


if __name__ == "__main__":
    run(main)
