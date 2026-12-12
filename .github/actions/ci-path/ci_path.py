#!/usr/bin/env python3
"""Decide which CI path a run takes: short or long (HOMEL-516).

Rules decide, never the author of the change. The order below is the whole
policy; everything else in this file is plumbing.

  1. not a pull request (nightly, manual, default-branch push)  -> long
  2. the repo's rules file is missing or unreadable             -> long
  3. the PR touches CI itself (.github/**) or any `long` glob    -> long, and
     no label can change that
  4. the PR carries the escalate label (default `ci:long`)       -> long
  5. the last nightly full run is not green, or is stale         -> long
  6. otherwise                                                   -> short:
     the smoke set + every browser spec the PR adds or changes

There is deliberately no way to ask for short. Any failure to find out
(API error, bad config) lands on long, because "could not tell" must never
be the cheap path.

The decision is recorded on the PR as a `ci-path:short` / `ci-path:long`
label plus the job summary, so it can be audited afterwards.
"""
import datetime as dt
import hashlib
import json
import os
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "_lib"))
import ghapi  # noqa: E402

DEFAULT_CONFIG = ".github/ci-paths.json"
# CI's own definition is always long, whatever the repo's rules file says:
# the rules file must not be able to exempt itself.
BUILTIN_LONG = [{"glob": ".github/**", "why": "CI workflow or path rules"}]
LABEL_SHORT, LABEL_LONG = "ci-path:short", "ci-path:long"
# Spec paths end up as arguments of the test runner's command line, and their
# names come from the PR. Anything outside this alphabet (a space, a quote, a
# leading dash) could smuggle in an option such as --grep or
# --pass-with-no-tests and quietly shrink the run, so such a PR goes long,
# where no file name is passed at all.
# No glob characters either: the workflow expands the list unquoted, one
# argument per file. \Z, not $, which would let a trailing newline through.
# And nothing a regular expression reads specially (`+`, `(`, `[`, …):
# Playwright treats a file argument as a pattern, so `a+b.spec.ts` would be
# "selected" here and then match no file there, and the changed spec would
# silently not run. A `.` is fine: it also matches itself.
SAFE_SPEC = re.compile(r"\A[A-Za-z0-9_@][A-Za-z0-9_@./-]*\Z")
MAX_FILES = 3000  # the pulls/files API stops here; beyond it we cannot see the diff


@dataclass
class Decision:
    path: str
    reason: str
    specs: list = field(default_factory=list)


def glob_to_regex(glob):
    """`**` crosses directories, `*` and `?` do not. `dir/**` also matches `dir`'s
    whole subtree; `**/x` matches `x` at any depth including the root."""
    out, i = "", 0
    while i < len(glob):
        if glob.startswith("**/", i):
            out += "(?:.*/)?"
            i += 3
        elif glob.startswith("**", i):
            out += ".*"
            i += 2
        elif glob[i] == "*":
            out += "[^/]*"
            i += 1
        elif glob[i] == "?":
            out += "[^/]"
            i += 1
        else:
            out += re.escape(glob[i])
            i += 1
    return re.compile(f"^{out}$")


def matches(path, glob):
    return bool(glob_to_regex(glob).match(path))


def validate(cfg):
    """Raise ValueError on anything that would make a rule silently not apply."""
    if not isinstance(cfg, dict):
        raise ValueError("top level must be an object")
    rules = cfg.get("long")
    if not isinstance(rules, list) or not rules:
        raise ValueError("`long` must be a non-empty list of {glob, why}")
    for r in rules:
        if not (isinstance(r, dict) and isinstance(r.get("glob"), str) and r["glob"]
                and isinstance(r.get("why"), str) and r["why"]):
            raise ValueError(f"bad `long` rule {r!r}: need non-empty `glob` and `why`")
    browser = cfg.get("browser", {})
    for k in ("specs", "smoke"):
        v = browser.get(k, [])
        if not (isinstance(v, list) and all(isinstance(x, str) and x for x in v)):
            raise ValueError(f"`browser.{k}` must be a list of globs/paths")
    if not browser.get("smoke"):
        # An empty spec list would make the test runner fall back to the whole
        # suite, i.e. a "short" path that is silently the long one, unsharded.
        raise ValueError("`browser.smoke` must name at least one spec file")
    shards = browser.get("shards", 1)
    if not (isinstance(shards, int) and 1 <= shards <= 16):
        raise ValueError("`browser.shards` must be an integer 1..16")


def decide(event, changed, labels, nightly, cfg, config_error=None, truncated=False):
    """Pure policy. `changed` is [{filename, status, previous_filename?}];
    `nightly` is {"green": bool, "why": str}."""
    if event != "pull_request":
        return Decision("long", f"`{event}` runs are always the full suite")
    if config_error:
        return Decision("long", f"path rules unusable ({config_error})")
    if truncated:
        return Decision("long", f"diff has {MAX_FILES}+ files; cannot see all of it")

    touched = []
    for f in changed:
        touched.append(f["filename"])
        if f.get("previous_filename"):
            touched.append(f["previous_filename"])
    for rule in BUILTIN_LONG + cfg["long"]:
        hits = [p for p in touched if matches(p, rule["glob"])]
        if hits:
            more = f" (+{len(hits) - 1} more)" if len(hits) > 1 else ""
            return Decision(
                "long", f"forced: touches {rule['why']} — `{hits[0]}`{more} matches `{rule['glob']}`")

    escalate = cfg.get("escalateLabel", "ci:long")
    if escalate in labels:
        return Decision("long", f"escalated with the `{escalate}` label")
    if not nightly["green"]:
        return Decision("long", f"short path is blocked: {nightly['why']}")

    browser = cfg.get("browser", {})
    spec_globs = browser.get("specs", [])
    changed_specs = sorted({
        f["filename"] for f in changed
        if f.get("status") != "removed" and any(matches(f["filename"], g) for g in spec_globs)})
    specs = list(dict.fromkeys(list(browser.get("smoke", [])) + changed_specs))
    odd = [s for s in specs if not SAFE_SPEC.match(s)]
    if odd:
        return Decision("long", f"a browser spec has an unsafe file name ({odd[0]!r}); running everything")
    extra = f" + {len(changed_specs)} changed spec file(s)" if changed_specs else ""
    return Decision(
        "short", f"no forced-long rule matched {len(touched)} changed file(s); smoke set{extra}", specs)


def nightly_state(runs, now, max_age_hours):
    """Newest decisive nightly wins. Cancelled/skipped runs prove nothing either
    way (a runner dropped, someone pressed cancel), so they are passed over."""
    for run in runs:
        if run.get("event") not in ("schedule", "workflow_dispatch"):
            continue
        conclusion = run.get("conclusion")
        if conclusion not in ("success", "failure", "timed_out"):
            continue
        if conclusion != "success":
            return {"green": False,
                    "why": f"the last nightly full run is red ({run.get('html_url', 'no url')})"}
        finished = dt.datetime.fromisoformat(run["updated_at"].replace("Z", "+00:00"))
        age_h = (now - finished).total_seconds() / 3600
        if age_h > max_age_hours:
            return {"green": False,
                    "why": f"the last green nightly is {age_h:.0f} h old (limit {max_age_hours} h)"}
        return {"green": True, "why": f"last nightly green {age_h:.0f} h ago"}
    return {"green": False, "why": "no completed nightly full run found"}


def load_config(path):
    try:
        cfg = json.loads(Path(path).read_text())
        validate(cfg)
        return cfg, None
    except FileNotFoundError:
        return None, f"{path} not found"
    except (ValueError, OSError) as e:
        return None, f"{path}: {e}"


def record_on_pr(repo, number, decision, escalate, token):
    """Label the PR with the path taken. Best effort: a labelling hiccup must
    not change or fail the decision, which is already in the job summary."""
    wanted, other = ((LABEL_LONG, LABEL_SHORT) if decision.path == "long"
                     else (LABEL_SHORT, LABEL_LONG))
    known = {
        LABEL_SHORT: ("0e8a16", "CI took the short path (set by CI; changing it does nothing)"),
        LABEL_LONG: ("b60205", "CI took the long path (set by CI; changing it does nothing)"),
        escalate: ("d93f0b", "Add to force the long CI path on this PR"),
    }
    try:
        for name, (color, desc) in known.items():
            try:
                ghapi.gh("POST", f"/repos/{repo}/labels", token,
                         {"name": name, "color": color, "description": desc})
            except ghapi.ApiError as e:
                if e.status != 422:  # 422 = already exists
                    raise
        ghapi.gh("POST", f"/repos/{repo}/issues/{number}/labels", token, {"labels": [wanted]})
        try:
            ghapi.gh("DELETE", f"/repos/{repo}/issues/{number}/labels/{ghapi.quote(other)}", token)
        except ghapi.ApiError as e:
            if e.status != 404:
                raise
    except Exception as e:  # noqa: BLE001 - best effort by design, but never silent
        ghapi.annotate("warning", "CI path", f"could not label the PR: {e}")


def selection_notice(decision):
    """Independent evidence of what short requested (HOMEL-534 / ENERGY-139).

    Hash repo-relative file names, not test ids from Playwright: the listing
    and the run can both ignore the same filters. Keep the notice bounded.
    """
    files = sorted(set(decision.specs))
    return {"version": 1, "path": decision.path, "files": {
        "count": len(files),
        "sha256": hashlib.sha256("\n".join(files).encode()).hexdigest(),
    } if decision.path == "short" else None}


def main():
    token = os.environ.get("GH_TOKEN", "")
    repo = os.environ["GITHUB_REPOSITORY"]
    event = os.environ["GITHUB_EVENT_NAME"]
    config_path = os.environ.get("CI_PATHS_CONFIG") or DEFAULT_CONFIG
    cfg, config_error = load_config(config_path)
    shards_long = (cfg or {}).get("browser", {}).get("shards", 1)

    number, changed, labels, truncated = None, [], [], False
    nightly = {"green": False, "why": "not checked"}
    try:
        # Unusable rules already decide it; do not let an API hiccup on the
        # way there replace the reason that actually needs fixing.
        if event == "pull_request" and not config_error:
            payload = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
            number = payload["pull_request"]["number"]
            default_branch = payload["repository"]["default_branch"]
            changed = ghapi.gh_paged(f"/repos/{repo}/pulls/{number}/files", token, limit=MAX_FILES)
            truncated = len(changed) >= MAX_FILES
            # Read live, not from the event payload: a re-run must see a label
            # that was added after the run was first created.
            labels = [l["name"] for l in ghapi.gh_paged(f"/repos/{repo}/issues/{number}/labels", token)]
            if cfg:
                night = cfg.get("nightly", {})
                workflow = night.get("workflow") or os.environ.get("CI_NIGHTLY_WORKFLOW", "")
                if not workflow:
                    nightly = {"green": False, "why": "no nightly workflow named in the path rules"}
                else:
                    runs = ghapi.gh(
                        "GET",
                        f"/repos/{repo}/actions/workflows/{ghapi.quote(workflow)}/runs"
                        f"?branch={ghapi.quote(default_branch)}&status=completed&per_page=50",
                        token)["workflow_runs"]
                    nightly = nightly_state(
                        runs, dt.datetime.now(dt.timezone.utc), night.get("maxAgeHours", 48))
        decision = decide(event, changed, labels, nightly, cfg, config_error, truncated)
    except Exception as e:  # noqa: BLE001 - "could not tell" is long, loudly
        decision = Decision("long", f"could not evaluate the path rules ({type(e).__name__}: {e})")

    total = shards_long if decision.path == "long" else 1
    ghapi.set_output("path", decision.path)
    ghapi.set_output("reason", decision.reason.replace("\n", " "))
    ghapi.set_output("specs", " ".join(decision.specs))
    ghapi.set_output("shard_total", total)
    ghapi.set_output("shards", json.dumps(list(range(1, total + 1))))

    ghapi.annotate("notice", "CI path", f"{decision.path} — {decision.reason}")
    ghapi.annotate("notice", "ci-spec-selection", json.dumps(selection_notice(decision)))
    lines = [f"## CI path: **{decision.path}**", "", decision.reason, ""]
    if decision.path == "short":
        lines += ["Browser tests on this path:", ""] + [f"- `{s}`" for s in decision.specs] + [""]
        lines += ["Everything that is not a browser test still runs in full. "
                  "Add the escalate label to force the long path."]
    else:
        lines += [f"Full browser suite, {total} shard(s)."]
    ghapi.summary("\n".join(lines))

    if number is not None and token:
        record_on_pr(repo, number, decision, (cfg or {}).get("escalateLabel", "ci:long"), token)


if __name__ == "__main__":
    main()
