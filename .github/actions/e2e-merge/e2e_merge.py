#!/usr/bin/env python3
"""Merge the browser-test shards of one run into a single verdict (HOMEL-516).

Reads each shard job's `e2e-shard-result` notice (see e2e-shard-report) through
the check-runs API and fails unless:

  * every expected shard reported and concluded successfully,
  * no shard had an unexpected (failed) test,
  * all shards agree on the selection, and together they ran every selected
    test exactly once (count and id-hash sum both add up),
  * every declared dependency project (a Playwright `setup` project, which
    Playwright runs whole in each shard that needs it, HOMEL-552) ran either
    whole or not at all in each shard, and whole in at least one.

A test that failed and then passed on retry is NOT a pass in disguise: it is
counted and listed as flaky, and surfaced as a warning on the run.
"""
import datetime as dt
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "_lib"))
import ghapi  # noqa: E402

MASK = (1 << 64) - 1
TITLE = "e2e-shard-result"
SELECTION_TITLE = "ci-spec-selection"
DEFAULT_RETRY_DELAYS = (5, 10, 15, 20, 30)


def parse_ts(s):
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00")) if s else None


def merge(shards, expected_total, path="", decision=None):
    """`shards` is [{job, conclusion, runner, started, completed, result|None}].
    Returns (problems, totals). Pure, so it can be tested without GitHub."""
    problems = []
    requested = None
    if path == "short":
        if (not isinstance(decision, dict) or decision.get("version") != 1
                or decision.get("path") != "short" or not valid_files(decision.get("files"))):
            problems.append("short path has no usable ci-path spec selection notice; "
                            "run ci-path, e2e-shard-report and e2e-merge from the same release")
        else:
            requested = decision["files"]
    totals = {"expected": 0, "unexpected": 0, "flaky": 0, "skipped": 0,
              "ran": 0, "selected": None, "flakyTests": [], "failedTests": [],
              "dependencyRuns": 0}
    if len(shards) != expected_total:
        problems.append(f"expected {expected_total} shard job(s), found {len(shards)}")
    seen, hash_sum, selections = set(), 0, set()
    dependencies = {}  # project -> [(job, ran fingerprint, selection fingerprint)]
    for s in shards:
        r = s.get("result")
        if s["conclusion"] != "success":
            problems.append(f"{s['job']} concluded {s['conclusion']}")
        if not r:
            problems.append(f"{s['job']} published no result")
            continue
        if r.get("error"):
            problems.append(f"{s['job']} had no usable report: {r['error']}")
            continue
        if requested is not None and r.get("files") != requested:
            actual = r.get("files")
            listed_count = actual.get("count", "?") if isinstance(actual, dict) else "?"
            detail = r.get("filesError") or (
                f"requested {requested['count']} file(s), listed {listed_count}")
            problems.append(f"{s['job']} spec selection does not match ci-path ({detail}); "
                            "Playwright may have ignored the spec list: remove -- before the files")
        if r["shard"] in seen:
            problems.append(f"shard {r['shard']} reported twice")
        seen.add(r["shard"])
        if r.get("of") != expected_total:
            problems.append(f"{s['job']} ran as {r['shard']}/{r.get('of')}, expected /{expected_total}")
        for k in ("expected", "unexpected", "flaky", "skipped"):
            totals[k] += r.get(k, 0)
        totals["ran"] += r["ran"]["count"]
        hash_sum = (hash_sum + int(r["ran"]["sum"], 16)) & MASK
        deps = r.get("dependencies") or {}
        selections.add((r["selection"]["count"], r["selection"]["sum"],
                        tuple(sorted((name, d["selection"]["count"], d["selection"]["sum"])
                                     for name, d in deps.items()))))
        for name, d in deps.items():
            dependencies.setdefault(name, []).append((s["job"], d["ran"], d["selection"]))
        totals["flakyTests"] += r.get("flakyTests", [])
        totals["failedTests"] += r.get("failedTests", [])
    if len(selections) > 1:
        problems.append(f"shards disagree on the test selection: {sorted(selections)}")
    elif selections:
        count, sel_sum, _ = next(iter(selections))
        totals["selected"] = count
        if count == 0:
            problems.append("no test was selected at all")
        if totals["ran"] != count:
            hint = ""
            if totals["ran"] > count and not dependencies and expected_total > 1:
                hint = ("; if the Playwright config has a setup/dependency project, name it in "
                        "e2e-shard-report's dependency-projects input (HOMEL-552)")
            problems.append(f"{totals['ran']} tests ran but {count} were selected{hint}")
        elif hash_sum != int(sel_sum, 16):
            problems.append("the tests that ran are not the selected set (a test ran twice or not at all)")
    for name, runs in sorted(dependencies.items()):
        whole = 0
        for job, ran, sel in runs:
            if ran["count"] == 0:
                continue
            if (ran["count"], ran["sum"]) != (sel["count"], sel["sum"]):
                problems.append(f"{job} ran {ran['count']} of the {sel['count']} test(s) of dependency "
                                f"project {name}; Playwright runs a dependency project whole or not at "
                                "all, so it is not one (or sharding split it)")
                continue
            whole += 1
            totals["dependencyRuns"] += ran["count"]
        if not runs[0][2]["count"]:
            problems.append(f"dependency project {name} has no test in the listing; "
                            "check the name given to dependency-projects")
        elif not whole:
            problems.append(f"dependency project {name} was selected but no shard ran it")
    if totals["unexpected"]:
        problems.append(f"{totals['unexpected']} test(s) failed")
    return problems, totals


def valid_files(value):
    return (isinstance(value, dict) and type(value.get("count")) is int and value["count"] > 0
            and isinstance(value.get("sha256"), str) and len(value["sha256"]) == 64
            and all(c in "0123456789abcdef" for c in value["sha256"]))


def _annotations_for(repo, job_id, token):
    return list(ghapi.gh_paged(f"/repos/{repo}/check-runs/{job_id}/annotations", token))


def _parse_shard_result(annotations):
    for a in annotations:
        if a.get("title") != TITLE:
            continue
        try:
            return json.loads(a["message"])
        except ValueError:
            return {"error": f"unparseable result annotation: {a['message'][:120]}"}
    return None


def _parse_selection(annotations):
    decisions = []
    for a in annotations:
        if a.get("title") != SELECTION_TITLE:
            continue
        try:
            decisions.append(json.loads(a["message"]))
        except ValueError:
            decisions.append(None)
    return decisions


def _prior_shard_result(repo, run_id, job_name, token, all_jobs=None):
    """HOMEL-905: after 'Re-run failed jobs', a carried-over success has a new job id with
    no annotations. Recover the result from the newest prior successful attempt of the same name.
    """
    if all_jobs is None:
        all_jobs = ghapi.gh_paged(
            f"/repos/{repo}/actions/runs/{run_id}/jobs?filter=all", token, key="jobs")
    candidates = []
    for job in all_jobs:
        if job.get("name") != job_name or job.get("conclusion") != "success":
            continue
        result = _parse_shard_result(_annotations_for(repo, job["id"], token))
        if not result or result.get("error"):
            continue
        candidates.append((job.get("run_attempt") or 0, job.get("completed_at") or "",
                           job.get("started_at") or "", result))
    if not candidates:
        return None
    candidates.sort(reverse=True)  # highest attempt, then latest timestamps
    return candidates[0][3]


def _collect_once(repo, run_id, prefix, token, path=""):
    jobs = ghapi.gh_paged(f"/repos/{repo}/actions/runs/{run_id}/jobs?filter=latest", token, key="jobs")
    shards = []
    decisions = []
    pending = []
    # HOMEL-905: only fetch filter=all when a successful latest shard lacks its result notice.
    all_jobs_cache = None
    for job in jobs:
        is_shard = job["name"].startswith(prefix)
        # Path jobs can be renamed. Read their notices, not an assumed name.
        # Long runs don't need this extra evidence or API traffic.
        if not is_shard and (path != "short" or job.get("conclusion") != "success"):
            continue
        annotations = _annotations_for(repo, job["id"], token)
        if not is_shard:
            decisions.extend(_parse_selection(annotations))
            continue
        conclusion = job.get("conclusion")
        status = job.get("status")
        result = _parse_shard_result(annotations)
        if conclusion is None:
            pending.append(f"{job['name']} (status={status or '?'}, conclusion=None)")
        elif conclusion == "success" and result is None:
            if all_jobs_cache is None:
                all_jobs_cache = ghapi.gh_paged(
                    f"/repos/{repo}/actions/runs/{run_id}/jobs?filter=all", token, key="jobs")
            result = _prior_shard_result(repo, run_id, job["name"], token, all_jobs=all_jobs_cache)
            if result is None:
                pending.append(f"{job['name']} (status={status or '?'}, conclusion=success, missing {TITLE})")
                result = {"error": ("no e2e-shard-result on this job or any prior successful "
                                    "attempt with the same name; re-run all jobs if a carried-over "
                                    "shard lost its annotation (HOMEL-905)")}
        shards.append({
            "job": job["name"], "conclusion": conclusion or status,
            "runner": job.get("runner_name") or "?", "started": job.get("started_at"),
            "completed": job.get("completed_at"), "result": result})
    if path == "short" and len(decisions) != 1:
        pending.append(f"{SELECTION_TITLE} notices={len(decisions)} (expected 1)")
    return sorted(shards, key=lambda s: s["job"]), decisions[0] if len(decisions) == 1 else None, pending


def collect(repo, run_id, prefix, token, path="",
            retry_delays=DEFAULT_RETRY_DELAYS, sleep=time.sleep):
    delays = tuple(retry_delays)
    for attempt in range(len(delays) + 1):
        shards, decision, pending = _collect_once(repo, run_id, prefix, token, path=path)
        if not pending or attempt == len(delays):
            return shards, decision
        delay = delays[attempt]
        print(
            f"e2e-merge: retry {attempt + 1}/{len(delays)} in {delay}s — "
            f"waiting on GitHub API propagation: {', '.join(pending)}",
            flush=True,
        )
        sleep(delay)
    return shards, decision


def main():
    token = os.environ["GH_TOKEN"]
    repo = os.environ["GITHUB_REPOSITORY"]
    run_id = os.environ["GITHUB_RUN_ID"]
    prefix = os.environ.get("SHARD_JOB_PREFIX", "e2e shard ")
    expected_total = int(os.environ["SHARD_TOTAL"])
    path = os.environ.get("CI_PATH", "")

    shards, decision = collect(repo, run_id, prefix, token, path=path)
    problems, t = merge(shards, expected_total, path=path, decision=decision)

    starts = [parse_ts(s["started"]) for s in shards if s["started"]]
    ends = [parse_ts(s["completed"]) for s in shards if s["completed"]]
    wall = int((max(ends) - min(starts)).total_seconds()) if starts and ends else 0
    run = ghapi.gh("GET", f"/repos/{repo}/actions/runs/{run_id}", token)
    since_trigger = int((max(ends) - parse_ts(run["run_started_at"])).total_seconds()) if ends else 0

    verdict = "red" if problems else "green"
    head = (f"{t['expected']} passed · {t['flaky']} flaky · {t['unexpected']} failed · "
            f"{t['skipped']} skipped")
    if t["selected"] is not None:
        head += f" — {t['ran']} test(s) ran, {t['selected']} selected"
    if t["dependencyRuns"]:
        head += f" (plus {t['dependencyRuns']} dependency-project test run(s), whole in each shard that needed them)"
    if path == "short" and not problems:
        head += f"; spec selection verified: {decision['files']['count']} requested file(s)"
    md = [f"## Browser tests: **{verdict}**" + (f" ({path} path)" if path else ""), "", head, "",
          f"Wall clock: **{wall // 60} min {wall % 60} s** from the first shard starting to the last "
          f"finishing ({since_trigger // 60} min {since_trigger % 60} s since the run was triggered, "
          "queueing included).", "",
          "| shard | runner | job time | tests | result |", "|---|---|---|---|---|"]
    for s in shards:
        a, b = parse_ts(s["started"]), parse_ts(s["completed"])
        secs = int((b - a).total_seconds()) if a and b else 0
        r = s["result"] or {}
        tests = r.get("ran", {}).get("count", "?")
        md.append(f"| {s['job']} | {s['runner']} | {secs // 60}:{secs % 60:02d} | {tests} | {s['conclusion']} |")
    if t["flakyTests"]:
        md += ["", "**Flaky (failed, then passed on retry):**"] + [f"- {x}" for x in t["flakyTests"]]
    if t["failedTests"]:
        md += ["", "**Failed:**"] + [f"- {x}" for x in t["failedTests"]]
    if problems:
        md += ["", "**Why this is red:**"] + [f"- {p}" for p in problems]
    ghapi.summary("\n".join(md))

    if t["flaky"]:
        ghapi.annotate("warning", "Flaky browser tests",
                       f"{t['flaky']} test(s) passed only on retry: " + "; ".join(t["flakyTests"][:5]))
    ghapi.set_output("verdict", verdict)
    ghapi.set_output("flaky", t["flaky"])
    ghapi.set_output("failed", t["unexpected"])
    ghapi.set_output("tests", t["ran"])
    ghapi.set_output("wall_seconds", wall)
    detail = "; ".join(problems + [f"failed: {x}" for x in t["failedTests"][:8]])
    ghapi.set_output("detail", detail.replace("\n", " ")[:1500])
    for p in problems:
        ghapi.annotate("error", "Browser tests", p)
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    main()
