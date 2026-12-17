"""Inspect source materials without extracting their contents onto disk."""
import bz2
import gzip
import hashlib
import re
import tarfile
import zipfile
from pathlib import PurePosixPath
from tempfile import SpooledTemporaryFile

from licenses import LicenseError

# Public Debian apt source, as indexed by apt_2.6.2.dsc. This is a byte-level
# fixture exception only. A source lock entry cannot grant its own exception.
PUBLIC_FIXTURES = frozenset({
    ("deb", "apt", "2.6.2", "https://deb.debian.org/debian-security/pool/main/a/apt/apt_2.6.2.tar.xz",
     "12c38c9b2b8159bc1780eb17acff0adf6d6b2dff3d560f557b9ad9f60b3cc63f",
     "apt-2.6.2/test/integration/apt.pem",
     "5f45e692606f0c11a69fd7d9f98c3bf9a30b00c3c56e23c2bcc3cef80f939a4d"),
    ("deb", "apt", "2.6.2", "https://snapshot.debian.org/file/c4dece42dfb495eadcff757517c2367f33cbc362",
     "12c38c9b2b8159bc1780eb17acff0adf6d6b2dff3d560f557b9ad9f60b3cc63f",
     "apt-2.6.2/test/integration/apt.pem",
     "5f45e692606f0c11a69fd7d9f98c3bf9a30b00c3c56e23c2bcc3cef80f939a4d"),
})
SECRET = re.compile(
    rb"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|PuTTY-User-" rb"Key-File-|"
    rb"(?:gh[pousr]_|github_pat_)[a-zA-Z0-9_]{30,}|AKIA[A-Z0-9]{16}|"
    rb"\b(?:sk_live_|xox[baprs]-)[a-zA-Z0-9_-]{16,}"
)
ARCHIVE = (".tar", ".tar.gz", ".tgz", ".tar.bz2", ".tar.xz", ".zip", ".jar")
MAGIC = (b"PK\x03\x04", b"\x1f\x8b", b"BZh", b"\xfd7zXZ\x00")


def inspect_material(package, material, path):
    with path.open("rb") as stream:
        checksum = hashlib.file_digest(stream, "sha256").hexdigest()
    if checksum != material["sha256"]:
        raise LicenseError("Incorrect source checksum")
    identity = (package["kind"], package["name"], package["version"], material["url"], checksum)
    with path.open("rb") as stream:
        inspect_stream(stream, material["name"], identity, 0)


def inspect_stream(stream, name, identity, depth):
    if depth > 5:
        raise LicenseError("Source archive nesting limit exceeded")
    header = stream.read(512)
    stream.seek(0)
    if zipfile.is_zipfile(stream):
        with zipfile.ZipFile(stream) as archive:
            for entry in archive.infolist():
                if not entry.is_dir():
                    with archive.open(entry) as content:
                        inspect_member(content, entry.filename, identity, depth)
    elif depth and name.lower().endswith((".gz", ".bz2")) and not name.lower().endswith(ARCHIVE):
        # A compressed file can contain plain data, a tar or another archive.
        # Decode the entire stream (including CRC checks) and inspect it again.
        stream.seek(0)
        reader = gzip.open if name.lower().endswith(".gz") else bz2.open
        with reader(stream, "rb") as decoded:
            with SpooledTemporaryFile(max_size=4 << 20) as nested:
                while chunk := decoded.read(1 << 20):
                    nested.write(chunk)
                nested.seek(0)
                inspect_stream(nested, name.rsplit(".", 1)[0], identity, depth + 1)
    elif header.startswith(MAGIC) or header[257:262] == b"ustar" or name.lower().endswith(ARCHIVE):
        stream.seek(0)
        with tarfile.open(fileobj=stream, mode="r|*") as archive:
            for entry in archive:
                if entry.isfile():
                    with archive.extractfile(entry) as content:
                        inspect_member(content, entry.name, identity, depth)
    else:
        stream.seek(0)
        inspect_text(stream, name, identity, depth)


def inspect_member(stream, name, identity, depth):
    if PurePosixPath(name).is_absolute() or ".." in PurePosixPath(name).parts or "\\" in name:
        raise LicenseError("Unsafe source archive path")
    header = stream.read(512)
    if header.startswith(MAGIC) or header[257:262] == b"ustar" or name.lower().endswith(ARCHIVE):
        with SpooledTemporaryFile(max_size=4 << 20) as nested:
            nested.write(header)
            while chunk := stream.read(1 << 20):
                nested.write(chunk)
            nested.seek(0)
            inspect_stream(nested, name, identity, depth + 1)
    else:
        inspect_text(stream, name, identity, depth + 1, header)


def inspect_text(stream, name, identity, depth, header=b""):
    digest = hashlib.sha256(header)
    found = bool(SECRET.search(header))
    tail = header
    while chunk := stream.read(1 << 20):
        digest.update(chunk)
        found |= bool(SECRET.search(tail + chunk))
        tail = chunk[-512:]
    if found and (depth != 1 or (*identity, name, digest.hexdigest()) not in PUBLIC_FIXTURES):
        raise LicenseError("Unrecognized secret in corresponding source")
