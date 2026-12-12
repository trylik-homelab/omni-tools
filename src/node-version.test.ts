import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(__dirname, '..');
const read = (file: string) =>
  fs.readFileSync(path.join(repoRoot, file), 'utf8');

// .nvmrc is the one place to change the Node major. A Dockerfile FROM cannot
// read it, so this test catches the places that have to follow by hand.
describe('Node version', () => {
  const major = read('.nvmrc').trim();

  it('.nvmrc holds a bare major', () => {
    expect(major).toMatch(/^\d+$/);
  });

  it('the Docker build stage uses an exact version of the same major', () => {
    const tag = read('Dockerfile').match(/^FROM node:(\S+)/m)?.[1];
    expect(tag).toMatch(new RegExp(`^${major}\\.\\d+\\.\\d+`));
  });

  it('package.json engines agree', () => {
    const { engines } = JSON.parse(read('package.json'));
    expect(engines.node).toBe(`>=${major}.0.0`);
  });

  it('workflows read .nvmrc instead of naming a version', () => {
    const dir = '.github/workflows';
    for (const file of fs.readdirSync(path.join(repoRoot, dir))) {
      const workflow = read(`${dir}/${file}`);
      const steps = workflow.match(/uses: actions\/setup-node@/g) ?? [];
      const pins = workflow.match(/node-version-file: \.nvmrc/g) ?? [];
      expect(workflow, file).not.toMatch(/node-version:/);
      expect(pins.length, file).toBe(steps.length);
    }
  });
});
