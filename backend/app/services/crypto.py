import base64
import hashlib
import secrets

from cryptography.fernet import Fernet, InvalidToken
from itsdangerous import BadSignature, URLSafeTimedSerializer

from ..config import get_settings


def _fernet() -> Fernet:
    return Fernet(_fernet_key(get_settings().secret_key))


def _fernet_key(raw: str) -> bytes:
    """Accept any SECRET_KEY string. A 32-byte base64 key is used directly; anything else
    is hashed into one, so self-hosters are never blocked by key formatting.

    The base64 check is deliberately lenient (standard `+/` as well as URL-safe `-_`,
    as from `openssl rand -base64 32`). cryptography before 51 accepted those keys in
    Fernet() itself; 51 rejects them, which silently switched such installs to the hashed
    key and made every stored token undecryptable. Keep this decoding stable: changing
    which key a SECRET_KEY maps to locks out every linked account.
    """
    try:
        decoded = base64.urlsafe_b64decode(raw.encode())
    except (ValueError, TypeError):
        decoded = b""
    if len(decoded) == 32:
        return base64.urlsafe_b64encode(decoded)
    return base64.urlsafe_b64encode(hashlib.sha256(raw.encode()).digest())


def encrypt(value: str | None) -> str | None:
    if value is None:
        return None
    return _fernet().encrypt(value.encode()).decode()


def decrypt(value: str | None) -> str | None:
    if value is None:
        return None
    try:
        return _fernet().decrypt(value.encode()).decode()
    except InvalidToken:
        # SECRET_KEY changed since this token was stored; the account must re-link.
        return None


_STATE_SALT = "google-oauth-state"
_FEED_SALT = "calendar-feed"


def sign_state(payload: dict) -> str:
    return URLSafeTimedSerializer(get_settings().secret_key, salt=_STATE_SALT).dumps(payload)


def read_state(token: str, max_age_seconds: int = 900) -> dict | None:
    try:
        return URLSafeTimedSerializer(get_settings().secret_key, salt=_STATE_SALT).loads(
            token, max_age=max_age_seconds
        )
    except BadSignature:
        return None


def feed_token() -> str:
    """A stable secret for the read-only ICS feeds.

    Derived from SECRET_KEY rather than stored, so it survives restarts, needs no
    migration, and rotating SECRET_KEY rotates it. It is a bearer capability: the
    URL is the credential, exactly like Google's own "secret address in iCal
    format".
    """
    digest = hashlib.sha256(f"{_FEED_SALT}:{get_settings().secret_key}".encode()).digest()
    return base64.urlsafe_b64encode(digest)[:32].decode()


def valid_feed_token(candidate: str) -> bool:
    return secrets.compare_digest(candidate or "", feed_token())
