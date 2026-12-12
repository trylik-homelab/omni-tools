#!/usr/bin/env python3
"""Make the escalate label take effect the moment it is added (HOMEL-516).

ci-path reads the PR's labels when a run starts. A label added afterwards
would otherwise wait for the next push. This re-runs the browser-test workflow
for the PR's current head so it re-decides, now as long.

It lives in its own workflow on purpose. If the browser-test workflow itself
listened for `labeled`, every unrelated label would start a run whose jobs are
all skipped, and a skipped check on the same commit reads as passing, hiding
a red one.
"""
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "_lib"))
import ghapi  # noqa: E402


def main():
    token = os.environ["GH_TOKEN"]
    repo = os.environ["GITHUB_REPOSITORY"]
    workflow = os.environ["CI_WORKFLOW"]
    wanted = os.environ.get("ESCALATE_LABEL", "ci:long")
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    label = (event.get("label") or {}).get("name")
    if label != wanted:
        ghapi.summary(f"Label `{label}` is not `{wanted}`; nothing to do.")
        return
    sha = event["pull_request"]["head"]["sha"]
    runs = ghapi.gh(
        "GET", f"/repos/{repo}/actions/workflows/{ghapi.quote(workflow)}/runs"
        f"?head_sha={sha}&event=pull_request&per_page=5", token)["workflow_runs"]
    if not runs:
        ghapi.summary(f"No `{workflow}` run for {sha[:7]} yet; the next one will see the label.")
        return
    run = runs[0]
    if run["status"] != "completed":
        ghapi.gh("POST", f"/repos/{repo}/actions/runs/{run['id']}/cancel", token)
        for _ in range(60):
            time.sleep(3)
            run = ghapi.gh("GET", f"/repos/{repo}/actions/runs/{run['id']}", token)
            if run["status"] == "completed":
                break
        else:
            ghapi.annotate("error", "Escalate", f"run {run['id']} did not stop within 3 min; re-run it by hand")
            sys.exit(1)
    ghapi.gh("POST", f"/repos/{repo}/actions/runs/{run['id']}/rerun", token)
    ghapi.summary(f"Re-running `{workflow}` for {sha[:7]} on the long path: {run['html_url']}")


if __name__ == "__main__":
    main()
