"""Tiny stdlib-only helpers shared by the two-path CI actions (HOMEL-516).

Stdlib only on purpose: these run on whichever homelab runner picks the job up,
and the only thing all of them provably have is python3. No pip, no gh CLI.
"""
import json
import os
import urllib.error
import urllib.parse
import urllib.request

API = os.environ.get("GITHUB_API_URL", "https://api.github.com")


class ApiError(Exception):
    def __init__(self, status, url, body):
        super().__init__(f"HTTP {status} for {url}: {body[:300]}")
        self.status = status


def request(method, url, token, body=None, headers=None, timeout=30):
    """One JSON request. Returns (parsed body or None, response headers)."""
    if urllib.parse.urlsplit(url).scheme not in ("http", "https"):
        raise ValueError("refusing non-http(s) URL")
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Accept", "application/vnd.github+json")
    req.add_header("X-GitHub-Api-Version", "2022-11-28")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:  # nosemgrep (scheme checked as http(s) at the top of this helper)
            raw = resp.read().decode() or "null"
            try:
                return json.loads(raw), resp.headers
            except ValueError:  # PM Bot and friends may answer in plain text
                return raw, resp.headers
    except urllib.error.HTTPError as e:
        raise ApiError(e.code, url, e.read().decode(errors="replace")) from None


def gh(method, path, token, body=None):
    return request(method, f"{API}{path}", token, body)[0]


def gh_paged(path, token, key=None, limit=3000):
    """Follow page=N until a short page. `key` unwraps {"total_count", key: [...]}."""
    out, page = [], 1
    sep = "&" if "?" in path else "?"
    while len(out) < limit:
        chunk = gh("GET", f"{path}{sep}per_page=100&page={page}", token)
        if key:
            chunk = chunk.get(key, [])
        out.extend(chunk)
        if len(chunk) < 100:
            break
        page += 1
    return out


def quote(s):
    return urllib.parse.quote(s, safe="")


def set_output(name, value):
    # One line, always. Values here can carry text that a PR controls (a file
    # name, a test title), and a newline in one would start a second
    # `name=value` line, i.e. let a PR forge another output such as `path`.
    value = " ".join(str(value).splitlines())
    path = os.environ.get("GITHUB_OUTPUT")
    line = f"{name}={value}\n"
    if path:
        with open(path, "a") as f:
            f.write(line)
    else:
        print(line, end="")


def summary(markdown):
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a") as f:
            f.write(markdown.rstrip() + "\n")
    else:
        print(markdown)


def annotate(level, title, message):
    """Workflow command; newlines/percent must be escaped or the line is cut."""
    esc = message.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
    print(f"::{level} title={title}::{esc}")
