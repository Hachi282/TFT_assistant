"""Password lock for the website data.

How it works (no password is ever stored in the repository):
- make_lock: creates a key pair once. The public half goes into docs/lock.json
  in plain form; the private half is locked with a key derived from the lab
  password (PBKDF2) and also stored in docs/lock.json.
- seal: every day the data is encrypted with the public half only, so the
  daily GitHub job needs no secret at all.
- The browser asks for the password, unlocks the private half and decrypts
  the data (see docs/app.js, function openData).
"""
import base64
import gzip
import json
import os
import unicodedata

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

INFO = b"lab-tft-guide data v1"
PBKDF2_ITER = 310_000


def b64(b):
    return base64.b64encode(b).decode("ascii")


def b64u(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode("ascii")


def normalize_password(pw):
    return unicodedata.normalize("NFC", pw.strip())


def make_lock(password):
    priv = ec.generate_private_key(ec.SECP256R1())
    nums = priv.private_numbers()
    pub = nums.public_numbers
    jwk = {"kty": "EC", "crv": "P-256", "ext": True,
           "d": b64u(nums.private_value.to_bytes(32, "big")),
           "x": b64u(pub.x.to_bytes(32, "big")),
           "y": b64u(pub.y.to_bytes(32, "big"))}
    salt, iv = os.urandom(16), os.urandom(12)
    kek = PBKDF2HMAC(hashes.SHA256(), 32, salt, PBKDF2_ITER).derive(
        normalize_password(password).encode("utf-8"))
    locked = AESGCM(kek).encrypt(iv, json.dumps(jwk).encode("utf-8"), None)
    pub_raw = priv.public_key().public_bytes(serialization.Encoding.X962,
                                             serialization.PublicFormat.UncompressedPoint)
    return {"v": 1, "iter": PBKDF2_ITER, "salt": b64(salt), "iv": b64(iv),
            "key": b64(locked), "pub": b64(pub_raw)}


def seal(data_bytes, lock):
    site_pub = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), base64.b64decode(lock["pub"]))
    eph = ec.generate_private_key(ec.SECP256R1())
    shared = eph.exchange(ec.ECDH(), site_pub)
    key = HKDF(hashes.SHA256(), 32, salt=b"\0" * 32, info=INFO).derive(shared)
    iv = os.urandom(12)
    ct = AESGCM(key).encrypt(iv, gzip.compress(data_bytes, mtime=0), None)
    epk = eph.public_key().public_bytes(serialization.Encoding.X962,
                                        serialization.PublicFormat.UncompressedPoint)
    return {"v": 1, "epk": b64(epk), "iv": b64(iv), "ct": b64(ct)}


def open_box(box, lock, password):
    """Python twin of the browser code, used only for testing."""
    kek = PBKDF2HMAC(hashes.SHA256(), 32, base64.b64decode(lock["salt"]), lock["iter"]).derive(
        normalize_password(password).encode("utf-8"))
    jwk = json.loads(AESGCM(kek).decrypt(base64.b64decode(lock["iv"]), base64.b64decode(lock["key"]), None))
    d = int.from_bytes(base64.urlsafe_b64decode(jwk["d"] + "=="), "big")
    priv = ec.derive_private_key(d, ec.SECP256R1())
    epk = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), base64.b64decode(box["epk"]))
    key = HKDF(hashes.SHA256(), 32, salt=b"\0" * 32, info=INFO).derive(priv.exchange(ec.ECDH(), epk))
    return gzip.decompress(AESGCM(key).decrypt(base64.b64decode(box["iv"]), base64.b64decode(box["ct"]), None))
