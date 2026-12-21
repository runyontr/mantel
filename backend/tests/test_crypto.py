import base64
import hashlib

from cryptography.fernet import Fernet

from app.services import crypto


def _with_key(monkeypatch, key: str) -> None:
    monkeypatch.setattr(crypto, "get_settings", lambda: type("S", (), {"secret_key": key})())


def test_standard_base64_key_is_used_directly(monkeypatch):
    # `openssl rand -base64 32` output: standard alphabet, with + and /.
    raw = base64.b64encode(bytes([0xFB, 0xFF] * 16)).decode()
    assert "+" in raw or "/" in raw
    _with_key(monkeypatch, raw)
    # Tokens stored by installs whose key was taken as-is (cryptography < 51) still open.
    as_is = Fernet(base64.urlsafe_b64encode(base64.b64decode(raw)))
    stored = as_is.encrypt(b"refresh-token").decode()
    assert crypto.decrypt(stored) == "refresh-token"


def test_urlsafe_fernet_key_is_used_directly(monkeypatch):
    raw = Fernet.generate_key().decode()
    _with_key(monkeypatch, raw)
    assert crypto.decrypt(Fernet(raw.encode()).encrypt(b"x").decode()) == "x"


def test_any_other_string_is_hashed(monkeypatch):
    raw = "correct horse battery staple"
    _with_key(monkeypatch, raw)
    hashed = Fernet(base64.urlsafe_b64encode(hashlib.sha256(raw.encode()).digest()))
    assert crypto.decrypt(hashed.encrypt(b"y").decode()) == "y"
    assert crypto.decrypt(crypto.encrypt("z")) == "z"
