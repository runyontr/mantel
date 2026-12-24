"""Fetch a URL that a person supplied, without letting it reach the home network.

This is the only place Mantel opens an address somebody else chose. The server sits on the
LAN and on the tailnet, so an unguarded fetch would let any web page or shared link read the
router, Home Assistant or another machine through us (SSRF). `httpcache` stays the right
tool for the URLs this app builds itself.

The rules, all of them applied again to every redirect:

* http/https on ports 80/443 only, with no username or password in the link;
* every address the name resolves to must be public. One private answer among public ones
  refuses the lot, because which one gets used is not ours to choose;
* the connection goes to the address that was checked, not to the name. Looking the name up
  a second time would let a hostile DNS server answer differently (DNS rebinding);
* size and time are capped, including for a server that drips bytes to hold us open.
"""

import ipaddress
import queue
import socket
import threading
import time
from dataclasses import dataclass

import httpx

USER_AGENT = "Mozilla/5.0 (compatible; Mantel/1.0; household recipe saver)"
CONNECT_SECONDS = 5.0
READ_SECONDS = 8.0
TOTAL_SECONDS = 15.0
MAX_REDIRECTS = 5
MAX_PAGE_BYTES = 3 * 1024 * 1024
MAX_IMAGE_BYTES = 8 * 1024 * 1024

_REDIRECTS = {301, 302, 303, 307, 308}
# `is_global` already says no to these two. They are spelled out because they are the
# tailnet, and Python has changed its mind about individual ranges between releases.
_TAILNET = (
    ipaddress.ip_network("100.64.0.0/10"),
    ipaddress.ip_network("fd7a:115c:a1e0::/48"),
)
# Named for the same reason: some Python versions call these public.
_NOT_PUBLIC = (
    ipaddress.ip_network("2002::/16"),  # 6to4: carries an IPv4 address, private ones included
    ipaddress.ip_network("64:ff9b:1::/48"),  # NAT64 inside one network
    ipaddress.ip_network("fec0::/10"),  # the old site-local range
)
# IPv6 ranges that carry an IPv4 address in the low 32 bits. `is_global` calls both public
# whatever is inside, so 64:ff9b::10.0.0.1 would reach the LAN through a NAT64 gateway.
_EMBEDS_IPV4 = (ipaddress.ip_network("64:ff9b::/96"), ipaddress.ip_network("::/96"))

_PRIVATE = "That link points inside a private network, so it can't be opened."
_TOO_SLOW = "The site took too long to answer."

Address = ipaddress.IPv4Address | ipaddress.IPv6Address


class FetchError(Exception):
    """The message is safe to show the user."""


class FetchRefused(FetchError):
    """We will not open this address, however often it is retried."""


class FetchFailed(FetchError):
    """We tried, and the site did not give us something usable."""


@dataclass
class Fetched:
    final_url: str
    content_type: str
    body: bytes


def _unwrap(address: Address) -> Address:
    if isinstance(address, ipaddress.IPv6Address):
        if address.ipv4_mapped:
            return address.ipv4_mapped
        if any(address in net for net in _EMBEDS_IPV4):
            return ipaddress.IPv4Address(int(address) & 0xFFFFFFFF)
    return address


def _is_public(address: Address) -> bool:
    address = _unwrap(address)
    refused = (*_TAILNET, *_NOT_PUBLIC)
    if any(address.version == net.version and address in net for net in refused):
        return False
    return address.is_global and not address.is_multicast


def check_url(url: str) -> httpx.URL:
    """Everything that can be judged from the link itself. Does no DNS, so it is quick enough
    to answer a request with; `fetch` checks what the name resolves to."""
    try:
        parsed = httpx.URL(url.strip())
    except httpx.InvalidURL as exc:
        raise FetchRefused("That doesn't look like a web link.") from exc
    if parsed.scheme not in ("http", "https"):
        raise FetchRefused("Only http and https links can be opened.")
    if not parsed.host:
        raise FetchRefused("That doesn't look like a web link.")
    if parsed.userinfo:
        raise FetchRefused("Links with a username or password in them can't be opened.")
    if parsed.port not in (None, 80, 443):
        raise FetchRefused("Links with an unusual port number can't be opened.")
    try:
        literal = ipaddress.ip_address(parsed.host)
    except ValueError:
        if parsed.host.rstrip(".") == "localhost":
            raise FetchRefused(_PRIVATE) from None
    else:
        if not _is_public(literal):
            raise FetchRefused(_PRIVATE)
    return parsed


def _look_up(host: str, port: int, deadline: float) -> list:
    """getaddrinfo, which takes no timeout, given up on at the deadline. A lookup that is
    stuck keeps its thread until the system resolver gives up; nothing waits for it."""
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise FetchFailed(_TOO_SLOW)
    outcome: queue.SimpleQueue = queue.SimpleQueue()

    def look_up():
        try:
            outcome.put(socket.getaddrinfo(host, port, type=socket.SOCK_STREAM))
        except Exception as exc:  # noqa: BLE001 -- raised again in the caller's thread
            outcome.put(exc)

    threading.Thread(target=look_up, name="recipe-dns", daemon=True).start()
    try:
        result = outcome.get(timeout=remaining)
    except queue.Empty:
        raise FetchFailed(_TOO_SLOW) from None
    if isinstance(result, Exception):
        raise result
    return result


def _public_addresses(url: httpx.URL, deadline: float) -> list[str]:
    host = url.raw_host.decode("ascii")
    port = url.port or (443 if url.scheme == "https" else 80)
    try:
        answers = _look_up(host, port, deadline)
        found = [ipaddress.ip_address(sockaddr[0]) for *_, sockaddr in answers]
    except (OSError, ValueError) as exc:  # UnicodeError, from an overlong label, is a ValueError
        raise FetchFailed(f"Couldn't find the site {host}.") from exc
    if not found:
        raise FetchFailed(f"Couldn't find the site {host}.")
    if not all(_is_public(a) for a in found):
        raise FetchRefused(_PRIVATE)
    return list(dict.fromkeys(str(_unwrap(a)) for a in found))


class _Watchdog:
    """Hangs up when the time is over.

    httpx's read timeout restarts with every byte received, and the headers are read before
    we see anything, so a server sending one header byte every few seconds would hold a
    worker for hours. Shutting the socket down from outside is what ends that read.
    """

    def __init__(self, seconds: float):
        self.expired = False
        self._socket: socket.socket | None = None
        self._lock = threading.Lock()
        self._timer = threading.Timer(seconds, self._expire)
        self._timer.daemon = True

    def __enter__(self):
        self._timer.start()
        return self

    def __exit__(self, *exc):
        self._timer.cancel()

    def trace(self, event: str, info: dict) -> None:
        """httpcore's `trace` hook: the public way to get at the connection's socket."""
        if event in ("connection.connect_tcp.complete", "connection.start_tls.complete"):
            with self._lock:
                self._socket = info["return_value"].get_extra_info("socket")
                if self.expired:
                    self._hang_up()

    def _expire(self) -> None:
        with self._lock:
            self.expired = True
            self._hang_up()

    def _hang_up(self) -> None:
        if self._socket is not None:
            try:
                # Not SSLSocket.shutdown, which also drops TLS state the reader is using.
                socket.socket.shutdown(self._socket, socket.SHUT_RDWR)
            except OSError:
                pass  # already closed


def _get(
    url: httpx.URL,
    address: str,
    *,
    max_bytes: int,
    accept: str,
    deadline: float,
    transport: httpx.BaseTransport | None,
) -> Fetched | str:
    """One request to one checked address. Returns the page, or where it redirects to."""
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise FetchFailed(_TOO_SLOW)
    timeout = httpx.Timeout(min(READ_SECONDS, remaining), connect=min(CONNECT_SECONDS, remaining))
    # A new client per request. Connections are pooled by address, so sharing one would send
    # a redirect to another site on the same CDN down a connection whose certificate was only
    # checked for the first.
    with (
        _Watchdog(remaining) as watchdog,
        httpx.Client(
            transport=transport, trust_env=False, follow_redirects=False, timeout=timeout
        ) as client,
    ):
        try:
            with client.stream(
                "GET",
                url.copy_with(host=address),
                headers={
                    "Host": url.netloc.decode("ascii"),
                    "User-Agent": USER_AGENT,
                    "Accept": accept,
                    "Accept-Encoding": "gzip, deflate",
                },
                extensions={
                    # Both the TLS SNI and the name the certificate must match.
                    "sni_hostname": url.raw_host.decode("ascii").rstrip("."),
                    "trace": watchdog.trace,
                },
            ) as response:
                if response.status_code in _REDIRECTS:
                    location = response.headers.get("location")
                    if not location:
                        raise FetchFailed("The site sent a redirect that goes nowhere.")
                    return str(url.join(location))
                if response.status_code != 200:
                    raise FetchFailed(f"The site answered with an error ({response.status_code}).")
                encoding = response.headers.get("content-encoding", "identity").strip().lower()
                if encoding not in ("identity", "gzip", "x-gzip", "deflate", ""):
                    # Includes stacked encodings, where each layer multiplies a zip bomb.
                    raise FetchFailed("The site sent the page in a form we can't read.")
                body = bytearray()
                for chunk in response.iter_bytes():
                    body += chunk
                    if len(body) > max_bytes:
                        raise FetchFailed("That page is too big to save.")
                    if time.monotonic() > deadline:
                        raise FetchFailed(_TOO_SLOW)
                # A hang-up can look like a normal end of page; don't accept half of one.
                if watchdog.expired:
                    raise FetchFailed(_TOO_SLOW)
                return Fetched(str(url), response.headers.get("content-type", ""), bytes(body))
        except httpx.InvalidURL as exc:
            raise FetchFailed("The site sent a redirect that goes nowhere.") from exc
        except (httpx.HTTPError, OSError, ValueError) as exc:
            if watchdog.expired:
                raise FetchFailed(_TOO_SLOW) from exc
            raise


def fetch(
    url: str,
    *,
    max_bytes: int,
    accept: str,
    transport: httpx.BaseTransport | None = None,
) -> Fetched:
    """GET a user-supplied URL. Raises FetchRefused or FetchFailed, nothing else.

    `transport` exists so tests can stand in for the site at the HTTP layer.
    """
    deadline = time.monotonic() + TOTAL_SECONDS
    current = check_url(url)
    for _ in range(MAX_REDIRECTS + 1):
        result: Fetched | str | None = None
        addresses = _public_addresses(current, deadline)
        for i, address in enumerate(addresses):
            try:
                result = _get(
                    current,
                    address,
                    max_bytes=max_bytes,
                    accept=accept,
                    deadline=deadline,
                    transport=transport,
                )
                break
            except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
                # Typically an IPv6 address on a network without IPv6: try the next one.
                if i == len(addresses) - 1:
                    raise FetchFailed(f"Couldn't connect to {current.host}.") from exc
            except httpx.TimeoutException as exc:
                raise FetchFailed(_TOO_SLOW) from exc
            except (httpx.HTTPError, OSError, ValueError) as exc:
                raise FetchFailed(f"Couldn't read the page from {current.host}.") from exc
        if isinstance(result, Fetched):
            return result
        current = check_url(result)
    raise FetchFailed("That link redirects too many times.")
