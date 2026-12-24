"""The guard on links people share. Every refusal here is a way for a web page to read
something on the home network through this server. No network: DNS is monkeypatched and the
site is an httpx.MockTransport, or a fake httpcore backend where the connection itself is
what is being checked."""

import gzip
import ipaddress
import socket
import threading
import time

import httpcore
import httpx
import pytest
from httpcore._backends.sync import SyncStream

from app.services import safe_fetch
from app.services.safe_fetch import FetchFailed, FetchRefused, check_url, fetch

PUBLIC = "93.184.215.14"
PUBLIC_V6 = "2606:2800:21f:cb07:6820:80da:af6b:8b2c"


@pytest.fixture
def dns(monkeypatch):
    """Names to addresses. Anything not listed doesn't exist. Records each lookup."""
    table: dict[str, list[str]] = {"example.com": [PUBLIC]}
    lookups: list[str] = []

    def getaddrinfo(host, port, *args, **kwargs):
        lookups.append(host)
        if host not in table:
            raise socket.gaierror("Name or service not known")
        return [
            (socket.AF_INET6 if ":" in a else socket.AF_INET, socket.SOCK_STREAM, 6, "", (a, port))
            for a in table[host]
        ]

    monkeypatch.setattr(socket, "getaddrinfo", getaddrinfo)
    table_and_log = type("Dns", (), {"table": table, "lookups": lookups})
    return table_and_log


def site(handler=None, calls=None):
    def handle(request: httpx.Request) -> httpx.Response:
        if calls is not None:
            calls.append(request)
        return handler(request) if handler else httpx.Response(200, html="<p>hi</p>")

    return httpx.MockTransport(handle)


def get(url, transport, max_bytes=1000):
    return fetch(url, max_bytes=max_bytes, accept="text/html", transport=transport)


# ------------------------------- what is refused --------------------------------

PRIVATE = [
    "127.0.0.1",
    "0.0.0.0",
    "10.0.0.5",
    "172.16.0.1",
    "192.168.1.10",
    "169.254.169.254",
    "100.64.0.1",
    "100.101.102.103",
    "224.0.0.1",
    "::1",
    "::",
    "fe80::1",
    "fd00::1",
    "fd7a:115c:a1e0::53",
    "ff0e::1",
    "::ffff:127.0.0.1",
    "::ffff:192.168.1.10",
    "::ffff:100.64.0.1",
    "::192.168.1.10",
    "64:ff9b::192.168.1.10",
    "2002:c0a8:10a::1",  # 6to4 around 192.168.1.10
    "64:ff9b:1::c0a8:10a",
    "fec0::1",
]


@pytest.mark.parametrize("address", ["2002:c0a8:10a::1", "64:ff9b:1::c0a8:10a", "fec0::1"])
def test_some_ranges_are_refused_whatever_this_python_calls_them(monkeypatch, address):
    monkeypatch.setattr(ipaddress.IPv6Address, "is_global", True)
    check_url(f"http://[{PUBLIC_V6}]/")
    with pytest.raises(FetchRefused):
        check_url(f"http://[{address}]/")


@pytest.mark.parametrize("address", PRIVATE)
def test_a_name_that_resolves_to_a_private_address_is_refused(dns, address):
    dns.table["sneaky.example"] = [address]
    calls = []
    with pytest.raises(FetchRefused):
        get("https://sneaky.example/", site(calls=calls))
    assert calls == [], "refused means nothing was sent"


@pytest.mark.parametrize("address", PRIVATE)
def test_a_private_address_written_in_the_link_is_refused_without_dns(dns, address):
    host = f"[{address}]" if ":" in address else address
    with pytest.raises(FetchRefused):
        check_url(f"http://{host}/")
    assert dns.lookups == []


@pytest.mark.parametrize("answers", [[PUBLIC, "192.168.1.10"], ["10.0.0.1", PUBLIC]])
def test_one_private_answer_among_public_ones_refuses_the_lot(dns, answers):
    dns.table["mixed.example"] = answers
    with pytest.raises(FetchRefused):
        get("https://mixed.example/", site())


@pytest.mark.parametrize(
    "url",
    [
        "https://example.com:8443/",
        "http://example.com:22/",
        "https://user:pass@example.com/",
        "https://user@example.com/",
        "ftp://example.com/",
        "file:///etc/passwd",
        "javascript:alert(1)",
        "http://localhost/",
        "http:///nohost",
        "example.com/no-scheme",
        "not a link",
        "",
        "http://exa\x00mple.com/",
    ],
)
def test_links_that_are_not_plain_web_links_are_refused(dns, url):
    with pytest.raises(FetchRefused):
        check_url(url)


def test_numeric_spellings_of_an_address_are_judged_by_what_they_resolve_to(dns):
    dns.table["2130706433"] = ["127.0.0.1"]  # what getaddrinfo really answers for it
    with pytest.raises(FetchRefused):
        get("http://2130706433/", site())


def test_the_public_ports_and_addresses_are_allowed(dns):
    for url in ("http://example.com/", "https://example.com:443/", f"http://{PUBLIC}/"):
        check_url(url)
    dns.table["mapped.example"] = [f"::ffff:{PUBLIC}"]
    calls = []
    get("https://mapped.example/", site(calls=calls))
    assert calls[0].url.host == PUBLIC


# ---------------------------------- redirects -----------------------------------


@pytest.mark.parametrize(
    "target",
    ["http://192.168.1.1/admin", "http://router.lan/", "http://example.com:8123/", "file:///x"],
)
def test_a_redirect_to_somewhere_private_is_refused(dns, target):
    dns.table["router.lan"] = ["192.168.1.1"]
    calls = []
    with pytest.raises(FetchRefused):
        get(
            "https://example.com/",
            site(lambda r: httpx.Response(302, headers={"location": target}), calls),
        )
    assert len(calls) == 1, "only the first, public, address may be contacted"


def test_redirects_are_followed_and_the_final_address_reported(dns):
    dns.table["www.example.com"] = [PUBLIC]

    def handler(request):
        if request.headers["host"] == "example.com":
            return httpx.Response(301, headers={"location": "https://www.example.com/a"})
        if request.url.path == "/a":
            return httpx.Response(302, headers={"location": "b?x=1"})
        return httpx.Response(200, html="done")

    got = get("https://example.com/", site(handler))
    assert got.final_url == "https://www.example.com/b?x=1"
    assert got.body == b"done"
    assert got.content_type.startswith("text/html")


def test_redirects_stop_after_five(dns):
    calls = []
    with pytest.raises(FetchFailed):
        get(
            "https://example.com/",
            site(lambda r: httpx.Response(302, headers={"location": "/again"}), calls),
        )
    assert len(calls) == 6, "the first request and five redirects"


# ------------------------- connecting to what was checked -------------------------


def test_the_request_goes_to_the_checked_address_with_the_original_host(dns):
    calls = []
    get("https://example.com/tacos?a=1", site(calls=calls))

    assert dns.lookups == ["example.com"], "a second lookup could get a different answer"
    request = calls[0]
    assert str(request.url) == f"https://{PUBLIC}/tacos?a=1"
    assert request.headers["host"] == "example.com"
    assert request.extensions["sni_hostname"] == "example.com"
    assert request.headers["user-agent"] == (
        "Mozilla/5.0 (compatible; Mantel/1.0; household recipe saver)"
    )


class FakeNetwork(httpcore.NetworkBackend):
    """Records what the pinned httpx/httpcore really connect to, below the HTTP layer."""

    def __init__(self, make_stream):
        self.make_stream = make_stream
        self.connected: list[tuple[str, int]] = []
        self.tls_names: list[str] = []

    def connect_tcp(self, host, port, **kwargs):
        self.connected.append((host, port))
        stream = self.make_stream()
        stream.start_tls = self._start_tls(stream)
        return stream

    def _start_tls(self, stream):
        def start_tls(ssl_context, server_hostname=None, timeout=None):
            assert ssl_context.check_hostname, "the certificate has to be checked"
            self.tls_names.append(server_hostname)
            return stream

        return start_tls

    def transport(self) -> httpx.HTTPTransport:
        transport = httpx.HTTPTransport(trust_env=False)
        transport._pool = httpcore.ConnectionPool(
            ssl_context=httpx.create_ssl_context(trust_env=False), network_backend=self
        )
        return transport


@pytest.mark.parametrize("address", [PUBLIC, PUBLIC_V6])
def test_sni_hostname_works_with_the_pinned_httpx(dns, address):
    """The certificate must be checked against the name although we connect to an address."""
    dns.table["example.com"] = [address]
    answer = b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nhi"
    network = FakeNetwork(lambda: httpcore.MockStream([answer]))

    got = get("https://example.com/", network.transport())

    assert got.body == b"hi"
    assert network.connected == [(address, 443)]
    assert network.tls_names == ["example.com"]


def test_the_next_address_is_tried_when_one_does_not_connect(dns):
    dns.table["example.com"] = [PUBLIC_V6, PUBLIC]

    def handler(request):
        if ":" in request.url.host:
            raise httpx.ConnectError("Network is unreachable")
        return httpx.Response(200, html="v4")

    assert get("https://example.com/", site(handler)).body == b"v4"


# ------------------------------------ limits ------------------------------------


def test_a_page_over_the_cap_is_not_read_to_the_end(dns):
    sent = []

    def endless():
        while True:
            sent.append(1)
            yield b"x" * 400

    with pytest.raises(FetchFailed, match="too big"):
        get("https://example.com/", site(lambda r: httpx.Response(200, content=endless())))
    assert len(sent) == 3


def test_the_cap_counts_unpacked_bytes(dns):
    body = gzip.compress(b"x" * 50_000)
    assert len(body) < 1000
    response = httpx.Response(200, content=body, headers={"content-encoding": "gzip"})
    with pytest.raises(FetchFailed, match="too big"):
        get("https://example.com/", site(lambda r: response))


def test_stacked_compression_is_not_unpacked(dns):
    def handler(request):
        return httpx.Response(200, stream=httpx.ByteStream(b"x"),
                              headers={"content-encoding": "gzip, gzip"})  # fmt: skip

    with pytest.raises(FetchFailed):
        get("https://example.com/", site(handler))


def test_a_slow_body_is_cut_off_at_the_deadline(dns, monkeypatch):
    monkeypatch.setattr(safe_fetch, "TOTAL_SECONDS", 0.2)

    def drip():
        while True:
            time.sleep(0.05)
            yield b"x"

    start = time.monotonic()
    with pytest.raises(FetchFailed, match="too long"):
        get("https://example.com/", site(lambda r: httpx.Response(200, content=drip())))
    assert time.monotonic() - start < 2


def test_slowly_dripped_headers_are_cut_off_at_the_deadline(dns, monkeypatch):
    """The read timeout restarts with each byte, so on its own it never fires here."""
    monkeypatch.setattr(safe_fetch, "TOTAL_SECONDS", 0.3)
    stop = threading.Event()
    ends = []

    def dripping():
        ours, theirs = socket.socketpair()
        ends.append(theirs)

        def drip():
            try:
                theirs.sendall(b"HTTP/1.1 200 OK\r\nX-Slow: ")
                while not stop.wait(0.05):
                    theirs.sendall(b"x")
            except OSError:
                pass

        threading.Thread(target=drip, daemon=True).start()
        return SyncStream(ours)

    # Ends the test by itself if the guard is missing.
    failsafe = threading.Timer(3, lambda: ends[0].shutdown(socket.SHUT_RDWR))
    failsafe.start()
    start = time.monotonic()
    try:
        with pytest.raises(FetchFailed, match="too long"):
            get("http://example.com/", FakeNetwork(dripping).transport())
        assert time.monotonic() - start < 2
    finally:
        stop.set()
        failsafe.cancel()
        ends[0].close()


def test_a_name_server_that_never_answers_is_given_up_on(monkeypatch):
    monkeypatch.setattr(safe_fetch, "TOTAL_SECONDS", 0.2)
    stop = threading.Event()

    def stuck(*args, **kwargs):
        stop.wait(5)
        raise socket.gaierror("Temporary failure in name resolution")

    monkeypatch.setattr(socket, "getaddrinfo", stuck)
    start = time.monotonic()
    try:
        with pytest.raises(FetchFailed, match="too long"):
            get("https://example.com/", site())
        assert time.monotonic() - start < 2
    finally:
        stop.set()


def test_no_name_is_looked_up_once_the_time_is_over(dns, monkeypatch):
    monkeypatch.setattr(safe_fetch, "TOTAL_SECONDS", 0)
    with pytest.raises(FetchFailed, match="too long"):
        get("https://example.com/", site())
    assert dns.lookups == []


# ----------------------------------- failures -----------------------------------


def test_failures_are_reported_in_plain_words(dns):
    with pytest.raises(FetchFailed, match="Couldn't find the site gone.example"):
        get("https://gone.example/", site())
    with pytest.raises(FetchFailed, match="404"):
        get("https://example.com/", site(lambda r: httpx.Response(404)))

    def boom(request):
        raise httpx.ReadError("reset")

    with pytest.raises(FetchFailed, match="Couldn't read"):
        get("https://example.com/", site(boom))
