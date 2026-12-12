"""Encrypt build/site_data.json into docs/data.enc.json (needs only the public key in docs/lock.json)."""
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from crypto_box import seal  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
data = (ROOT / "build" / "site_data.json").read_bytes()
lock = json.loads((ROOT / "docs" / "lock.json").read_text(encoding="utf-8"))
out = ROOT / "docs" / "data.enc.json"
out.write_text(json.dumps(seal(data, lock)), encoding="utf-8")
print(f"wrote {out} ({out.stat().st_size // 1024} KB)")
