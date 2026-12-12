"""Create docs/lock.json from the lab password. Run once (or again to change the password).

    SITE_PASSWORD=... python scripts/make_lock.py [--force]

After changing the password, run the daily job once so the data is sealed with the new key.
"""
import getpass
import json
import os
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from crypto_box import make_lock  # noqa: E402

LOCK = pathlib.Path(__file__).resolve().parent.parent / "docs" / "lock.json"

if LOCK.exists() and "--force" not in sys.argv:
    sys.exit(f"{LOCK} already exists; use --force to replace it (this changes the password)")
pw = os.environ.get("SITE_PASSWORD") or getpass.getpass("lab password: ")
if not pw.strip():
    sys.exit("empty password")
LOCK.write_text(json.dumps(make_lock(pw), indent=1), encoding="utf-8")
print("wrote", LOCK)
