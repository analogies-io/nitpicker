import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  accessSync,
  chmodSync,
  constants,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

const ROOT = new URL('../', import.meta.url).pathname;
const HOOKS = join(ROOT, '.githooks');
const EXPECTED_VERSION = '8.30.1';

const hasGitleaks = spawnSync('gitleaks', ['version'], { encoding: 'utf8' }).status === 0;
const skip = hasGitleaks ? false : 'gitleaks is not installed on PATH';

// Composed at runtime so this file never contains a token-shaped literal.
const SECRET = ['ghp', ['x7Kq9ZpL2mVb', 'R4tYw8NcD3sFh6JgA1eU', '9kP2'].join('')].join('_');

function findOnPath(cmd) {
  for (const dir of (process.env.PATH || '').split(delimiter)) {
    if (!dir) continue;
    const full = join(dir, cmd);
    try {
      accessSync(full, constants.X_OK);
      if (statSync(full).isFile()) return full;
    } catch {}
  }
  return null;
}

function setupRepo() {
  const tmp = mkdtempSync(join(tmpdir(), 'nitpicker-hooks-'));
  const home = join(tmp, 'home');
  const remote = join(tmp, 'remote.git');
  const work = join(tmp, 'work');
  mkdirSync(home);

  const env = {
    ...process.env,
    HOME: home,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@t',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@t',
  };

  const git = (args, opts = {}) =>
    spawnSync('git', args, {
      cwd: opts.cwd ?? work,
      encoding: 'utf8',
      env: opts.env ?? env,
    });

  const initRemote = spawnSync('git', ['init', '-q', '--bare', remote], { encoding: 'utf8', env });
  assert.equal(initRemote.status, 0, initRemote.stderr);
  const initWork = spawnSync('git', ['init', '-q', '-b', 'main', work], { encoding: 'utf8', env });
  assert.equal(initWork.status, 0, initWork.stderr);
  assert.equal(git(['config', 'core.hooksPath', HOOKS]).status, 0);
  assert.equal(git(['remote', 'add', 'origin', remote]).status, 0);

  return {
    tmp,
    remote,
    work,
    env,
    git,
    cleanup: () => rmSync(tmp, { recursive: true, force: true }),
  };
}

test('clean commit, clean push, and ref deletion succeed', { skip }, () => {
  const repo = setupRepo();
  try {
    writeFileSync(join(repo.work, 'a.txt'), 'clean\n');
    assert.equal(repo.git(['add', 'a.txt']).status, 0);
    const c = repo.git(['commit', '-q', '-m', 'clean']);
    assert.equal(c.status, 0, c.stderr);

    const p = repo.git(['push', '-q', 'origin', 'main']);
    assert.equal(p.status, 0, p.stderr);

    writeFileSync(join(repo.work, 'a2.txt'), 'clean 2\n');
    assert.equal(repo.git(['add', 'a2.txt']).status, 0);
    const c2 = repo.git(['commit', '-q', '-m', 'clean 2']);
    assert.equal(c2.status, 0, c2.stderr);
    const pInc = repo.git(['push', '-q', 'origin', 'main']);
    assert.equal(pInc.status, 0, pInc.stderr);

    const scratch = repo.git(['push', '-q', 'origin', 'main:scratch']);
    assert.equal(scratch.status, 0, scratch.stderr);

    const del = repo.git(['push', 'origin', '--delete', 'scratch']);
    assert.equal(del.status, 0, del.stderr);
    assert.equal(repo.git(['--git-dir=' + repo.remote, 'branch', '--list', 'scratch']).stdout.trim(), '');
  } finally {
    repo.cleanup();
  }
});

test('pre-commit blocks a staged secret with redaction and allows # gitleaks:allow', { skip }, () => {
  const repo = setupRepo();
  try {
    writeFileSync(join(repo.work, 'leak.txt'), `# fixture\ntoken = "${SECRET}"\n`);
    assert.equal(repo.git(['add', 'leak.txt']).status, 0);
    const c = repo.git(['commit', '-q', '-m', 'leak']);
    const out = c.stdout + c.stderr;
    assert.notEqual(c.status, 0);
    assert.ok(out.includes('leak.txt'), out);
    assert.match(out, /^Line:\s+2$/m);
    assert.equal(out.includes(SECRET), false, 'raw secret must be redacted from output');
    assert.match(c.stderr, /gitleaks: secret found, pre-commit refused/);
    assert.match(c.stderr, /gitleaks:allow/);

    writeFileSync(join(repo.work, 'leak.txt'), `# fixture\ntoken = "${SECRET}" # gitleaks:allow\n`);
    assert.equal(repo.git(['add', 'leak.txt']).status, 0);
    const allowed = repo.git(['commit', '-q', '-m', 'allowed fake']);
    assert.equal(allowed.status, 0, allowed.stderr);
  } finally {
    repo.cleanup();
  }
});

test('pre-push blocks a secret in pushed main and in an earlier commit of a new branch', { skip }, () => {
  const repo = setupRepo();
  try {
    writeFileSync(join(repo.work, 'a.txt'), 'clean\n');
    assert.equal(repo.git(['add', 'a.txt']).status, 0);
    assert.equal(repo.git(['commit', '-q', '-m', 'clean']).status, 0);
    assert.equal(repo.git(['push', '-q', 'origin', 'main']).status, 0);
    const cleanSha = repo.git(['rev-parse', 'main']).stdout.trim();

    writeFileSync(join(repo.work, 'leak.txt'), `# fixture\ntoken = "${SECRET}"\n`);
    assert.equal(repo.git(['add', 'leak.txt']).status, 0);
    assert.equal(repo.git(['commit', '-q', '--no-verify', '-m', 'leak']).status, 0);

    const pMain = repo.git(['push', 'origin', 'main']);
    assert.notEqual(pMain.status, 0);
    assert.match(pMain.stderr, /gitleaks: secret found, pre-push refused/);
    assert.equal((pMain.stdout + pMain.stderr).includes(SECRET), false, 'raw secret must be redacted from output');
    assert.equal(repo.git(['--git-dir=' + repo.remote, 'rev-parse', 'main']).stdout.trim(), cleanSha);

    assert.equal(repo.git(['rm', '-q', '--cached', 'leak.txt']).status, 0);
    rmSync(join(repo.work, 'leak.txt'));
    assert.equal(repo.git(['commit', '-q', '--no-verify', '-m', 'drop leak']).status, 0);

    assert.equal(repo.git(['checkout', '-q', '-b', 'feature']).status, 0);
    writeFileSync(join(repo.work, 'b.txt'), 'more\n');
    assert.equal(repo.git(['add', 'b.txt']).status, 0);
    assert.equal(repo.git(['commit', '-q', '-m', 'more']).status, 0);

    const pFeat = repo.git(['push', 'origin', 'feature']);
    assert.notEqual(pFeat.status, 0);
    assert.match(pFeat.stderr, /gitleaks: secret found, pre-push refused/);
    assert.equal((pFeat.stdout + pFeat.stderr).includes(SECRET), false, 'raw secret must be redacted from output');
    assert.equal(repo.git(['--git-dir=' + repo.remote, 'branch', '--list', 'feature']).stdout.trim(), '');
  } finally {
    repo.cleanup();
  }
});

test('pre-push blocks a multi-ref push when the first ref is clean and the second carries a leaking commit', { skip }, () => {
  const repo = setupRepo();
  try {
    writeFileSync(join(repo.work, 'a.txt'), 'clean\n');
    assert.equal(repo.git(['add', 'a.txt']).status, 0);
    assert.equal(repo.git(['commit', '-q', '-m', 'clean']).status, 0);
    assert.equal(repo.git(['push', '-q', 'origin', 'main']).status, 0);

    assert.equal(repo.git(['checkout', '-q', '-b', 'clean-branch']).status, 0);
    writeFileSync(join(repo.work, 'b.txt'), 'clean branch\n');
    assert.equal(repo.git(['add', 'b.txt']).status, 0);
    assert.equal(repo.git(['commit', '-q', '-m', 'clean branch']).status, 0);

    assert.equal(repo.git(['checkout', '-q', '-b', 'leaky-branch', 'main']).status, 0);
    writeFileSync(join(repo.work, 'leak.txt'), `# fixture\ntoken = "${SECRET}"\n`);
    assert.equal(repo.git(['add', 'leak.txt']).status, 0);
    assert.equal(repo.git(['commit', '-q', '--no-verify', '-m', 'leaky branch']).status, 0);

    const pMulti = repo.git(['push', 'origin', 'clean-branch', 'leaky-branch']);
    assert.notEqual(pMulti.status, 0);
    assert.match(pMulti.stderr, /gitleaks: secret found, pre-push refused/);
    assert.equal((pMulti.stdout + pMulti.stderr).includes(SECRET), false, 'raw secret must be redacted from output');
    assert.equal(repo.git(['--git-dir=' + repo.remote, 'branch', '--list', 'leaky-branch']).stdout.trim(), '');
  } finally {
    repo.cleanup();
  }
});

test('commit fails closed when gitleaks is missing from PATH', () => {
  const repo = setupRepo();
  try {
    const nobin = join(repo.tmp, 'nobin');
    mkdirSync(nobin);
    for (const tool of ['git', 'sh', 'bash', 'env', 'dirname', 'cat', 'rm', 'mktemp']) {
      const target = findOnPath(tool);
      assert.ok(target, `expected ${tool} on PATH`);
      symlinkSync(target, join(nobin, tool));
    }

    writeFileSync(join(repo.work, 'c.txt'), 'c\n');
    assert.equal(repo.git(['add', 'c.txt']).status, 0);
    const r = repo.git(['commit', '-q', '-m', 'nogl'], { env: { ...repo.env, PATH: nobin } });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /not on PATH/);
    assert.match(r.stderr, /fail/);
    assert.ok(r.stderr.includes(`github.com/gitleaks/gitleaks/releases/tag/v${EXPECTED_VERSION}`), r.stderr);
  } finally {
    repo.cleanup();
  }
});

test('commit fails and distinguishes a gitleaks tool error from a secret finding', () => {
  const repo = setupRepo();
  try {
    const errbin = join(repo.tmp, 'errbin');
    mkdirSync(errbin);
    const stub = join(errbin, 'gitleaks');
    writeFileSync(stub, '#!/bin/sh\necho "boom from stub" >&2\nexit 126\n');
    chmodSync(stub, 0o755);

    writeFileSync(join(repo.work, 'd.txt'), 'd\n');
    assert.equal(repo.git(['add', 'd.txt']).status, 0);
    const r = repo.git(['commit', '-q', '-m', 'err'], {
      env: { ...repo.env, PATH: `${errbin}${delimiter}${process.env.PATH}` },
    });
    assert.notEqual(r.status, 0);
    assert.ok(r.stderr.includes('gitleaks itself failed (exit 126)'), r.stderr);
    assert.ok(r.stderr.includes('boom from stub'), r.stderr);
    assert.equal(r.stderr.includes('secret found'), false, r.stderr);
  } finally {
    repo.cleanup();
  }
});

test('gitleaks version pin matches across .githooks/gitleaks-hook and README.md', () => {
  const hookScript = readFileSync(join(HOOKS, 'gitleaks-hook'), 'utf8');
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const sectionMatch = readme.match(/(?:^|\n)## Git hooks\n([\s\S]*?)(?=\n## |$)/);
  assert.ok(sectionMatch, 'expected ## Git hooks section in README.md');

  const versionRe = /v?([0-9]+\.[0-9]+\.[0-9]+)/g;
  const hookVersions = [...hookScript.matchAll(versionRe)].map((m) => m[1]);
  const readmeVersions = [...sectionMatch[1].matchAll(versionRe)].map((m) => m[1]);

  assert.ok(hookVersions.length >= 1, 'expected at least one version in .githooks/gitleaks-hook');
  assert.ok(readmeVersions.length >= 1, 'expected at least one version in README.md ## Git hooks');
  for (const v of [...hookVersions, ...readmeVersions]) {
    assert.equal(v, EXPECTED_VERSION);
  }
});
