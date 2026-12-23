#!/usr/bin/env python3
"""Pack the app source into client/src/assets/english-learning-app-source.zip.

Whitelist-only: client source, server source, drizzle migrations, build
config, the built-in datasets (server/src/data.ts, phonics-data.ts) and
README.md. Never included: personal learning data / database files
(app.db*, blobs/), secrets or env files, node_modules, build output or
caches, audit artifacts, intermediate data-import reports.

package.json is sanitized on the way in: platform-internal file: paths
are replaced (lucide-react -> its public npm version, @hatch/space-sdk
-> a placeholder path; the SDK itself is not shipped). See README.md.

Run from anywhere:  python3 scripts/pack-source.py
Re-run after code changes, then rebuild the app, so the in-app
「下载应用源码」 button serves the current source.
"""

import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "client" / "src" / "assets" / "english-learning-app-source.zip"
ZIP_ROOT = "english-learning-app"

# Exact files, relative to ROOT.
FILES = [
    "README.md",
    "space.json",
    "tsconfig.base.json",
    "client/index.html",
    "client/build.mjs",
    "client/tsconfig.json",
    "server/tsconfig.json",
    "drizzle/meta/_journal.json",
    "scripts/pack-source.py",
    "scripts/phonics-core.ts",
    "scripts/generate-phonics.ts",
    "scripts/audit-us-ipa.ts",
    "scripts/us-ipa-audit-report.json",
    "scripts/regression-test.ts",
    "scripts/build-morphology-data.ts",
    "scripts/generate-word-audio.py",
    "scripts/word-audio-report.json",
    "scripts/qc-word-audio.py",
    "scripts/word-audio-qc.json",
]

# Directories copied recursively (source only). The generated zip itself
# lives under client/src/assets and is excluded by suffix below.
DIRS = [
    "client/src",
    "server/src",
    "drizzle",
]

# Suffixes allowed inside DIRS (drizzle/ also gets its .sql; meta journal
# is listed in FILES). Anything else (zip, db, png, ...) is skipped.
DIR_SUFFIXES = {".ts", ".tsx", ".css", ".sql"}

# Hard denylist, checked against every candidate path as a final guard.
DENY_PARTS = {
    "node_modules", "dist", "dist-cvm", "audits", "blobs",
    ".space-build", ".harness", ".bun-cache", "__pycache__",
}
DENY_NAMES = {"app.db", "app.db-wal", "app.db-shm", ".env"}
DENY_SUFFIXES = {".db", ".db-wal", ".db-shm", ".zip", ".tgz", ".png",
                 ".jpg", ".jpeg", ".webp", ".sqlite", ".log"}


def denied(rel: Path) -> bool:
    if any(part in DENY_PARTS for part in rel.parts):
        return True
    if rel.name in DENY_NAMES or rel.name.startswith(".env"):
        return True
    return rel.suffix in DENY_SUFFIXES


def sanitized_package_json() -> bytes:
    pkg = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    deps = pkg.get("dependencies", {})
    # Platform-internal file: tarball paths -> public version / placeholder.
    if str(deps.get("lucide-react", "")).startswith("file:"):
        deps["lucide-react"] = "0.469.0"
    if str(deps.get("@hatch/space-sdk", "")).startswith("file:"):
        deps["@hatch/space-sdk"] = "file:./space-sdk.tgz"
    return (json.dumps(pkg, indent=2, ensure_ascii=False) + "\n").encode()


def main() -> int:
    entries: dict[str, Path] = {}
    for name in FILES:
        path = ROOT / name
        if not path.is_file():
            print(f"missing required file: {name}", file=sys.stderr)
            return 1
        entries[name] = path
    for name in DIRS:
        base = ROOT / name
        for path in sorted(base.rglob("*")):
            if not path.is_file() or path.suffix not in DIR_SUFFIXES:
                continue
            rel = path.relative_to(ROOT)
            if name == "drizzle" and path.suffix != ".sql":
                continue
            entries[rel.as_posix()] = path

    for rel in entries:
        if denied(Path(rel)):
            print(f"refusing to pack denied path: {rel}", file=sys.stderr)
            return 1

    OUT.parent.mkdir(parents=True, exist_ok=True)
    total = 0
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        zf.writestr(f"{ZIP_ROOT}/package.json", sanitized_package_json())
        total += 1
        for rel in sorted(entries):
            zf.write(entries[rel], f"{ZIP_ROOT}/{rel}")
            total += 1

    size_mb = OUT.stat().st_size / (1024 * 1024)
    print(f"packed {total} files -> {OUT.relative_to(ROOT)} ({size_mb:.2f} MB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
