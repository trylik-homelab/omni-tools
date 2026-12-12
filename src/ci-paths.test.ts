import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface CiPathsConfig {
  version: number;
  long: Array<{ glob: string; why: string }>;
  browser: {
    specs: string[];
    smoke: string[];
    shards: number;
  };
  nightly: {
    workflow: string;
    maxAgeHours: number;
  };
  escalateLabel: string;
}

const repoRoot = path.resolve(__dirname, '..');
const configPath = path.join(repoRoot, '.github', 'ci-paths.json');

describe('.github/ci-paths.json', () => {
  const config = JSON.parse(
    fs.readFileSync(configPath, 'utf8')
  ) as CiPathsConfig;

  it('uses schema version 1 and standard nightly/escalate settings', () => {
    expect(config.version).toBe(1);
    expect(config.nightly.workflow).toBe('e2e.yml');
    expect(config.nightly.maxAgeHours).toBe(48);
    expect(config.escalateLabel).toBe('ci:long');
    expect(config.browser.shards).toBeGreaterThanOrEqual(1);
  });

  it('has a non-empty smoke set whose files all exist on disk', () => {
    expect(config.browser.smoke.length).toBeGreaterThan(0);
    for (const spec of config.browser.smoke) {
      expect(fs.existsSync(path.join(repoRoot, spec))).toBe(true);
    }
  });

  it('covers key forced-long areas with non-empty reasons', () => {
    const globs = config.long.map((rule) => rule.glob);
    for (const rule of config.long) {
      expect(rule.glob.trim().length).toBeGreaterThan(0);
      expect(rule.why.trim().length).toBeGreaterThan(0);
    }
    for (const required of [
      'package.json',
      'package-lock.json',
      'Dockerfile',
      'vite.config.*',
      'playwright.config.*',
      'src/components/**',
      'src/i18n/**',
      'public/locales/**'
    ]) {
      expect(globs).toContain(required);
    }
  });

  it('includes browser spec globs covering src e2e specs', () => {
    expect(config.browser.specs).toContain('src/**/*.e2e.spec.ts');
    expect(config.browser.specs).toContain('src/**/*.e2e.ts');
  });
});
