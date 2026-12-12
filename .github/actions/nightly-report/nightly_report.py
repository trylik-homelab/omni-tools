#!/usr/bin/env python3
"""Give the nightly full run teeth (HOMEL-516).

A red nightly that nobody hears about is the same as no nightly. On red:

  1. Telegram ping to Marek through PM Bot;
  2. a bug card on the project's planik board listing the commits merged
     since the last green night (one card per red streak: it is upserted on
     the last green commit, so three red nights update one card, not three);
  3. nothing to do here for the third tooth: ci-path reads the nightly's own
     conclusion, so every PR goes long until a nightly is green again.

On the first green after a red streak it sends one "green again" ping, so the
all-clear is as visible as the alarm.

HOMEL-915: when every failing shard job never acquired a runner (0 steps, no
`runner_name`), do not file a product bug. Dispatch one `workflow_dispatch`
retry on the same ref; if that also fails the same way, file a runner-fault
card on HOMEL instead. The job still exits non-zero so the short path stays
blocked until a genuine green nightly lands.

It always exits non-zero on a red night, reported or not: the decider reads
the run's conclusion, and this job is what guarantees that conclusion is
`failure` rather than `cancelled` (a timed-out shard) and so blocks the short
path. Anything it could not report is listed as an error on the run.
"""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "_lib"))
import ghapi  # noqa: E402

DECISIVE = ("success", "failure", "timed_out")
# Jobs that report/merge verdicts are not "shards that should have run tests".
_SKIP_JOB_MARKERS = ("nightly-report", "e2e-merge", "e2e result", "ci-path")
UNACQUIRED_ANNOTATION = "not acquired by runner"


def previous_nightlies(runs, current_run_id):
    """(previous decisive run or None, newest green run or None), newest first."""
    decisive = [r for r in runs
                if str(r["id"]) != str(current_run_id)
                and r.get("event") in ("schedule", "workflow_dispatch")
                and r.get("conclusion") in DECISIVE]
    previous = decisive[0] if decisive else None
    last_green = next((r for r in decisive if r["conclusion"] == "success"), None)
    return previous, last_green


def commit_lines(commits, limit=40):
    lines = []
    for c in commits[-limit:]:
        subject = c["commit"]["message"].splitlines()[0][:100]
        author = (c["commit"].get("author") or {}).get("name", "?")
        lines.append(f"- `{c['sha'][:7]}` {subject} ({author})")
    if len(commits) > limit:
        lines.insert(0, f"- … {len(commits) - limit} earlier commit(s) not shown")
    return lines


def card(repo, run_url, sha, last_green, commits, detail, drill, *, runner_fault=False):
    since = (f"since the last green nightly (`{last_green['head_sha'][:7]}`, "
             f"{last_green['updated_at'][:10]})" if last_green else "— no earlier green nightly on record")
    title_line = ("## Nightly full run failed: runners never acquired the shards"
                  if runner_fault else "## Nightly full run is red")
    body = [
        title_line,
        "",
        f"- Run: {run_url}",
        f"- Commit: `{sha[:7]}` on `{repo}`",
        f"- What failed: {detail or 'see the run'}",
        "",
        f"## Commits merged {since}",
        "",
        *(commit_lines(commits) or ["- none: the suite went red without a new commit "
                                    "(flaky test, runner, or an external dependency)"]),
        "",
        "## While this is red",
        "",
        "The short CI path is blocked: every PR in this repo runs the full browser "
        "suite until a nightly is green again. Fix or quarantine the failure, then "
        "re-run the nightly workflow on the default branch (manual dispatch counts).",
    ]
    if runner_fault:
        body[2:2] = [
            "This looks like a **homelab runner fault**, not a product test failure "
            "(shard jobs had zero steps and no `runner_name` after one automatic "
            "retry). Keep the product board clean; fix the runner pool.",
            "",
        ]
    if drill:
        body[2:2] = ["**This was a deliberate drill** (`drill_fail`), not a product failure. "
                     "There is nothing to fix: the card was left in Backlog on purpose. "
                     "Close it once the follow-up green run is in.", ""]
    return "\n".join(body)


def send_telegram(text, key):
    url = os.environ.get("PM_BOT_URL", "http://192.168.0.247:8200/api/send")
    ghapi.request("POST", url, None, {"text": text}, headers={"Authorization": f"Bearer {key}"})


def upsert_card(base, token, project, external_id, title, description, lift=True):
    auth = {"Authorization": f"Bearer {token}"}
    task, _ = ghapi.request(
        "POST", f"{base}/api/projects/{ghapi.quote(project)}/tasks/upsert", None,
        {"title": title, "sourceApp": "manual", "externalId": external_id,
         "description": description, "type": "bug", "priority": "high"}, headers=auth)
    # A new card lands in Backlog, where nothing looks at it. Lift it to the
    # first "unstarted" state (Todo) once; never drag a card back that someone
    # has already picked up.
    # A drill card stays in Backlog: Todo is the loop's queue, and a card
    # there summons an agent to "fix" a failure that was produced on purpose.
    if lift and (task.get("state") or {}).get("group") == "backlog":
        proj, _ = ghapi.request("GET", f"{base}/api/projects/{ghapi.quote(project)}", None, headers=auth)
        todo = next((s for s in proj.get("states", []) if s.get("group") == "unstarted"), None)
        if todo:
            ghapi.request("PATCH", f"{base}/api/tasks/{task['id']}", None,
                          {"stateId": todo["id"]}, headers=auth)
    return task


def _job_is_report_or_merge(job):
    name = (job.get("name") or "").strip().casefold()
    return any(m in name for m in _SKIP_JOB_MARKERS)


def relevant_failed_jobs(jobs):
    """Non-success jobs that should have run tests (excludes report/merge)."""
    out = []
    for job in jobs or []:
        if (job.get("conclusion") or "") in ("", "success", "skipped", "neutral"):
            continue
        if _job_is_report_or_merge(job):
            continue
        out.append(job)
    return out


def is_unacquired_job(job):
    """True iff the job never started on a runner (HOMEL-915 / GARNEK-126).

    Conservative: require empty steps AND no runner_name. Optional annotation
    match strengthens the signal when the check-run text is present.
    """
    if job.get("runner_name"):
        return False
    steps = job.get("steps") or []
    if steps:
        return False
    return True


def only_unacquired_failures(jobs):
    """True when every relevant failure is an unacquired shard (and at least one)."""
    fails = relevant_failed_jobs(jobs)
    return bool(fails) and all(is_unacquired_job(j) for j in fails)


def prior_dispatch_on_sha(runs, current_run_id, sha):
    """True if another completed schedule/dispatch already ran this SHA (the retry)."""
    for run in runs or []:
        if str(run.get("id")) == str(current_run_id):
            continue
        if run.get("head_sha") != sha:
            continue
        if run.get("event") not in ("schedule", "workflow_dispatch"):
            continue
        if run.get("conclusion") not in DECISIVE:
            continue
        # A prior workflow_dispatch on the same SHA is the HOMEL-915 retry.
        if run.get("event") == "workflow_dispatch":
            return True
    return False


def dispatch_nightly_retry(repo, workflow_id, ref, token):
    """Fire one workflow_dispatch on the same ref (Marek's HOMEL-915 answer)."""
    return ghapi.gh(
        "POST",
        f"/repos/{repo}/actions/workflows/{workflow_id}/dispatches",
        token,
        {"ref": ref},
    )


def classify_unacquired(jobs, runs, current_run_id, sha, current_event):
    """Return None, 'retry', or 'runner_fault' for an unacquired-only red night."""
    if not only_unacquired_failures(jobs):
        return None
    already = (current_event == "workflow_dispatch"
               or prior_dispatch_on_sha(runs, current_run_id, sha))
    return "runner_fault" if already else "retry"


def main():
    token = os.environ["GH_TOKEN"]
    repo = os.environ["GITHUB_REPOSITORY"]
    run_id = os.environ["GITHUB_RUN_ID"]
    sha = os.environ["GITHUB_SHA"]
    red = os.environ["NIGHTLY_RESULT"] != "success"
    drill = os.environ.get("NIGHTLY_DRILL", "false") == "true"
    detail = os.environ.get("NIGHTLY_DETAIL", "")
    project = os.environ.get("PLANIK_PROJECT", "")
    runner_fault_project = os.environ.get("RUNNER_FAULT_PROJECT", "HOMEL")
    run_url = f"{os.environ.get('GITHUB_SERVER_URL', 'https://github.com')}/{repo}/actions/runs/{run_id}"
    name = repo.split("/")[-1]
    current_event = os.environ.get("GITHUB_EVENT_NAME", "")

    me = ghapi.gh("GET", f"/repos/{repo}/actions/runs/{run_id}", token)
    runs = ghapi.gh(
        "GET", f"/repos/{repo}/actions/workflows/{me['workflow_id']}/runs"
        f"?branch={ghapi.quote(me['head_branch'])}&status=completed&per_page=50", token)["workflow_runs"]
    previous, last_green = previous_nightlies(runs, run_id)

    failures = []
    pm_key = os.environ.get("PM_BOT_KEY", "")
    if not red:
        if previous and previous["conclusion"] != "success":
            text = (f"🟢 {name}: nightly full run is green again — the short CI path is open. {run_url}")
            # HOMEL-1123: match the red path — a stale PM Bot secret must not
            # turn a green nightly into a failed workflow (which keeps ci-path
            # stuck on long). Catch, warn, still exit 0.
            if pm_key:
                try:
                    send_telegram(text, pm_key)
                except Exception as e:  # noqa: BLE001
                    msg = f"Telegram green-again ping not sent: {e}"
                    ghapi.annotate("warning", "Nightly report", msg)
                    ghapi.summary(
                        "Nightly is green again after a red streak; short path "
                        f"re-opened. {msg}"
                    )
                    return
            ghapi.summary("Nightly is green again after a red streak; short path re-opened.")
        else:
            ghapi.summary("Nightly green; nothing to report.")
        return

    jobs = []
    try:
        jobs = ghapi.gh_paged(
            f"/repos/{repo}/actions/runs/{run_id}/jobs", token, key="jobs")
    except ghapi.ApiError as e:
        failures.append(f"could not list jobs for unacquired check: {e}")

    unacquired_kind = classify_unacquired(
        jobs, runs, run_id, sha, current_event or me.get("event") or "")

    if unacquired_kind == "retry":
        try:
            ref = me.get("head_branch") or os.environ.get("GITHUB_REF_NAME") or "master"
            dispatch_nightly_retry(repo, me["workflow_id"], ref, token)
            ghapi.summary(
                "Unacquired shard(s) only — dispatched one workflow_dispatch retry "
                "(HOMEL-915); no product bug card. Short path stays blocked.")
            if pm_key:
                try:
                    send_telegram(
                        f"🟡 {name}: nightly shards were never acquired by a runner — "
                        f"dispatched one automatic retry. Short CI path stays blocked. {run_url}",
                        pm_key)
                except Exception as e:  # noqa: BLE001
                    failures.append(f"Telegram ping not sent: {e}")
        except Exception as e:  # noqa: BLE001
            failures.append(f"unacquired retry dispatch failed: {e}")
            unacquired_kind = None  # fall through to normal product reporting
        else:
            for f in failures:
                ghapi.annotate("error", "Nightly report", f)
            ghapi.annotate(
                "error", "Nightly report",
                "nightly red only because shards were never acquired; retry dispatched "
                "(HOMEL-915); short path stays blocked")
            sys.exit(1)

    commits = []
    if last_green and last_green["head_sha"] != sha:
        try:
            commits = ghapi.gh(
                "GET", f"/repos/{repo}/compare/{last_green['head_sha']}...{sha}", token).get("commits", [])
        except ghapi.ApiError as e:
            failures.append(f"could not list commits since the last green nightly: {e}")

    card_project = runner_fault_project if unacquired_kind == "runner_fault" else project
    runner_fault = unacquired_kind == "runner_fault"
    card_ref = ""
    planik_url = os.environ.get("PLANIK_API_URL", "").rstrip("/")
    planik_token = os.environ.get("PLANIK_SERVICE_TOKEN", "")
    if not (card_project and planik_url and planik_token):
        failures.append("planik card not filed: PLANIK_PROJECT / PLANIK_API_URL / PLANIK_SERVICE_TOKEN missing")
    else:
        try:
            anchor = last_green["head_sha"][:12] if last_green else "never-green"
            ext = (f"ci-nightly-runner:{repo}:{anchor}" if runner_fault
                   else f"ci-nightly-red:{repo}:{anchor}")
            title = (f"Nightly runners never acquired shards on {name}"
                     if runner_fault
                     else f"Nightly full test run is red on {name}" + (" (drill)" if drill else ""))
            task = upsert_card(
                planik_url, planik_token, card_project, ext, title,
                card(repo, run_url, sha, last_green, commits, detail, drill,
                     runner_fault=runner_fault),
                lift=not drill)
            key = f"{task.get('projectKey', card_project)}-{task.get('number', '?')}"
            card_ref = f" Card: {planik_url}/browse/{key}"
            ghapi.summary(
                f"Filed/updated planik bug card **{key}** "
                f"({'runner fault on HOMEL' if runner_fault else f'{len(commits)} commit(s) in range'}).")
        except Exception as e:  # noqa: BLE001
            failures.append(f"planik card not filed: {e}")

    if not pm_key:
        failures.append("Telegram ping not sent: PM_BOT_KEY missing")
    else:
        try:
            if runner_fault:
                send_telegram(
                    f"🔴 {name}: nightly still RED after unacquired-shard retry — "
                    f"runner fault filed on {card_project}. Short CI path stays blocked. "
                    f"{run_url}{card_ref}", pm_key)
            else:
                send_telegram(
                    f"🔴 {name}: nightly full run is RED{' (drill)' if drill else ''} — "
                    f"{len(commits)} commit(s) since the last green night. Short CI path is blocked "
                    f"until a nightly is green. {run_url}{card_ref}", pm_key)
            ghapi.summary("Telegram ping sent through PM Bot.")
        except Exception as e:  # noqa: BLE001
            failures.append(f"Telegram ping not sent: {e}")

    for f in failures:
        ghapi.annotate("error", "Nightly report", f)
    # Always end red on a red night, even when everything above worked. The
    # short-path block reads this RUN's conclusion, and a night whose only bad
    # job was a shard that hit its timeout concludes `cancelled`, which the
    # decider passes over as "proves nothing". A failed job here makes the run
    # conclude `failure`, so a red night always blocks.
    ghapi.annotate("error", "Nightly report",
                   "the nightly full run is red" + (" (drill)" if drill else "")
                   + (" (runner fault after unacquired retry)" if runner_fault else "")
                   + ("; and it could not be fully reported" if failures else "; reported"))
    sys.exit(1)


if __name__ == "__main__":
    main()
