import base64
import json
import os
import sys
import uuid
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zipfile import BadZipFile, ZipFile

FORMAT_VERSION = 3
ROOT = "00000000-0000-0000-0000-000000000000"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


http = build_opener(NoRedirect())


class ApiError(Exception):
    def __init__(self, status, code):
        self.status = status
        self.code = code
        super().__init__(f"HTTP {status}" + (f" {code}" if code else ""))


def send(request, timeout=330):
    try:
        return http.open(request, timeout=timeout)
    except HTTPError as error:
        with error:
            try:
                code = json.loads(error.read(65536)).get("code", "")
            except (ValueError, AttributeError):
                code = ""
        if not isinstance(code, str) or not code.isascii() or not code.replace("_", "").isalpha():
            code = ""
        raise ApiError(error.code, code) from None


class Api:
    def __init__(self, scope=None):
        config = Path(__file__).with_name(".env")
        values = {}
        if config.is_file():
            for line in config.read_text(encoding="utf-8-sig").splitlines():
                if line.strip() and not line.lstrip().startswith("#"):
                    key, value = line.split("=", 1)
                    values[key.strip()] = value.strip()
        values.update(os.environ)
        for key in ("FILE_API_URL", "KEYCLOAK_ISSUER", "CLIENT_ID", "CLIENT_SECRET", "BACKUP_LOCATION"):
            if not values.get(key):
                raise ValueError(f"Set {key} in {config} or in the environment.")
        for key in ("FILE_API_URL", "KEYCLOAK_ISSUER"):
            url = urlsplit(values[key])
            if url.scheme not in ("http", "https") or not url.hostname or any(
                (url.username, url.password, url.query, url.fragment)
            ):
                raise ValueError(f"Invalid URL in {key}.")
        self.location = Path(values["BACKUP_LOCATION"]).expanduser()
        if not self.location.is_absolute():
            self.location = config.parent / self.location
        self.scope = str(uuid.UUID(scope or values.get("BACKUP_SCOPE") or ROOT))
        self.url = values["FILE_API_URL"].rstrip("/") + f"/files/{self.scope}"
        self.issuer = values["KEYCLOAK_ISSUER"].rstrip("/")
        self.credentials = urlencode({
            "grant_type": "client_credentials",
            "client_id": values["CLIENT_ID"],
            "client_secret": values["CLIENT_SECRET"],
        }).encode("ascii")

    def request(self, route, *, data=None, headers=None):
        token_url = self.issuer + "/protocol/openid-connect/token"
        with send(Request(token_url, data=self.credentials), timeout=30) as response:
            token = json.loads(response.read(1048576))["access_token"]
        if not isinstance(token, str) or not token or any(not 33 <= ord(char) <= 126 for char in token):
            raise ValueError("Invalid access token.")
        headers = {"Authorization": f"Bearer {token}", **(headers or {})}
        return send(Request(self.url + route, data=data, headers=headers))


class UnsupportedFormat(ValueError):
    pass


def manifest(path):
    with ZipFile(path) as archive:
        if archive.getinfo("manifest.json").file_size > 1048576:
            raise ValueError("Backup manifest is too large.")
        info = json.loads(archive.read("manifest.json"))
        if not isinstance(info, dict) or info.get("formatVersion") != FORMAT_VERSION:
            raise UnsupportedFormat(f"Unsupported backup format in {path}. A new v3 Full is required.")
        for key in ('toCursor', 'fromCursor'):
            encoded = info.get(key)
            if key == 'fromCursor' and info.get('type') == 'full' and encoded is None:
                continue
            if not isinstance(encoded, str) or len(encoded) > 512:
                raise ValueError(f'Invalid backup cursor in {path}.')
            cursor = json.loads(base64.urlsafe_b64decode(encoded + '=' * (-len(encoded) % 4)))
            if not isinstance(cursor, dict) or cursor.get('v') != FORMAT_VERSION:
                raise UnsupportedFormat(f'Unsupported cursor in {path}. A new v3 Full is required.')
        return info


def archives(api):
    result = []
    if not api.location.is_dir():
        raise ValueError(f"BACKUP_LOCATION is not a directory: {api.location}")
    for path in api.location.glob("*.zip"):
        if not path.is_file():
            continue
        try:
            info = manifest(path)
        except (KeyError, BadZipFile, UnsupportedFormat):
            continue
        if info.get("scope") == api.scope and info.get("type") in ("full", "delta"):
            result.append((info["createdAt"], path, info))
    return sorted(result)


def run(main):
    try:
        main()
    except (ApiError, URLError, OSError, ValueError, KeyError, TypeError, BadZipFile) as error:
        print(f"Error: {error}", file=sys.stderr)
        sys.exit(1)
