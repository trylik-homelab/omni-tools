#!/usr/bin/env node
// Summarise one Playwright shard for the merge job (HOMEL-516).
//
// Shards run as separate jobs, and the cheapest channel between jobs that
// costs no artifact storage (the org quota fills up, and an upload must never
// be a gate) is a notice annotation: the merge job reads it back through the
// check-runs API. So the payload is kept small and single-line.
//
// "Every test runs exactly once" is checked without shipping every test id:
// each shard reports how many tests it ran and the sum of their id hashes,
// plus the same two numbers for the whole selection. The merge job adds the
// shards up and compares.
//
// Dependency projects (HOMEL-552) break that sum: Playwright shards only the
// top-level projects and then runs every dependency project (the usual login
// `setup` project) WHOLE in each shard that has a test needing it. The JSON
// report does not say which projects are dependencies (config.projects has no
// `dependencies`), so the workflow names them in DEPENDENCY_PROJECTS. Their
// tests are left out of `ran`/`selection` and reported per project instead,
// for e2e-merge to check "whole or not at all" in every shard.
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

const [reportPath, listPath] = process.argv.slice(2);
const shard = process.env.SHARD_INDEX ?? "1";
const total = process.env.SHARD_TOTAL ?? "1";
const MASK = (1n << 64n) - 1n;
const dependencyProjects = new Set(
  (process.env.DEPENDENCY_PROJECTS ?? "").split(/[\s,]+/).filter(Boolean),
);
const isDependency = (test) => dependencyProjects.has(test.projectName ?? "");

function walk(suites, visit) {
  for (const suite of suites ?? []) {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) visit(spec, test);
    }
    walk(suite.suites, visit);
  }
}

function idHash(spec, test) {
  const digest = createHash("sha256").update(`${spec.id}|${test.projectName ?? ""}`).digest("hex");
  return BigInt(`0x${digest.slice(0, 16)}`);
}

function fingerprint(json, keep = (test) => !isDependency(test)) {
  let count = 0;
  let sum = 0n;
  walk(json.suites, (spec, test) => {
    if (!keep(test)) return;
    count += 1;
    sum = (sum + idHash(spec, test)) & MASK;
  });
  return { count, sum: sum.toString(16) };
}

function load(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { loadError: `${path}: ${error.message}` };
  }
}

function filesFingerprint(json) {
  // Adopt ENERGY-139's requested-vs-listed guard, with exact repo-relative
  // names instead of suffix matching (two directories can contain a.spec.ts).
  // spec.file is relative to config.rootDir, including in nested projects.
  const root = json.config?.rootDir;
  const workspace = process.env.GITHUB_WORKSPACE;
  if (!root || !isAbsolute(root) || !workspace || !isAbsolute(workspace)) {
    throw new Error("spec selection needs config.rootDir and GITHUB_WORKSPACE");
  }
  const files = new Set();
  walk(json.suites, (spec) => {
    if (typeof spec.file !== "string" || !spec.file) throw new Error("listed test has no file");
    const name = relative(workspace, resolve(root, spec.file)).split(sep).join("/");
    if (!name || name === ".." || name.startsWith("../") || isAbsolute(name)) {
      throw new Error("listed spec is outside GITHUB_WORKSPACE");
    }
    files.add(name);
  });
  return { count: files.size, sha256: createHash("sha256").update([...files].sort(byCodeUnit).join("\n")).digest("hex") };
}

// Plain code-unit order: identical to the default sort, so fingerprints keep their value.
function byCodeUnit(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

const result = { shard: Number(shard), of: Number(total) };
const report = load(reportPath);
const list = load(listPath);

if (report.loadError || list.loadError) {
  // No report means the runner died before it could say anything. Say so:
  // the merge job treats a shard without numbers as a failure.
  result.error = (report.loadError ?? list.loadError).slice(0, 300);
} else {
  const buckets = { expected: 0, unexpected: 0, flaky: 0, skipped: 0 };
  const flaky = [];
  const failed = [];
  walk(report.suites, (spec, test) => {
    buckets[test.status] = (buckets[test.status] ?? 0) + 1;
    const name = `${spec.file} › ${spec.title}`.slice(0, 140);
    if (test.status === "flaky" && flaky.length < 10) flaky.push(name);
    if (test.status === "unexpected" && failed.length < 10) failed.push(name);
  });
  Object.assign(result, buckets, {
    ran: fingerprint(report),
    selection: fingerprint(list),
    flakyTests: flaky,
    failedTests: failed,
    durationMs: Math.round(report.stats?.duration ?? 0),
  });
  if (dependencyProjects.size) {
    result.dependencies = Object.fromEntries(
      [...dependencyProjects].sort(byCodeUnit).map((name) => {
        const inProject = (test) => (test.projectName ?? "") === name;
        return [name, { ran: fingerprint(report, inProject), selection: fingerprint(list, inProject) }];
      }),
    );
  }
  try {
    result.files = filesFingerprint(list);
  } catch (error) {
    // Long runs don't need a requested file set; short runs fail closed in
    // e2e-merge if this evidence is absent. Always keep the test counts.
    result.filesError = error.message;
  }
}

const line = JSON.stringify(result);
// Workflow-command escaping: an unescaped newline or % truncates the message.
const escaped = line.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
console.log(`::notice title=e2e-shard-result::${escaped}`);

// HOMEL-952 / FAKT-194: expose keep_evidence so workflows can upload traces on
// flaky-but-green runs (trace: retain-on-failure). Callers without these
// outputs keep working — composite outputs are optional.
const flakyCount = Number(result.flaky ?? 0);
const unexpectedCount = Number(result.unexpected ?? 0);
const keepEvidence = result.error || flakyCount > 0 || unexpectedCount > 0 ? "true" : "false";
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `keep_evidence=${keepEvidence}\nflaky=${Number.isFinite(flakyCount) ? flakyCount : 0}\n`,
  );
}

if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = result.error
    ? [`**Shard ${shard}/${total}: no usable report** — ${result.error}`]
    : [
        `### Shard ${shard}/${total}`,
        "",
        `${result.expected} passed · ${result.flaky} flaky · ${result.unexpected} failed · ${result.skipped} skipped` +
          ` (${result.ran.count} of ${result.selection.count} selected tests, ${(result.durationMs / 1000).toFixed(0)} s)` +
          Object.entries(result.dependencies ?? {})
            .map(([name, d]) => `; dependency project ${name}: ${d.ran.count} of ${d.selection.count}`)
            .join(""),
        ...result.flakyTests.map((t) => `- flaky: ${t}`),
        ...result.failedTests.map((t) => `- failed: ${t}`),
      ];
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, rows.join("\n") + "\n");
}
