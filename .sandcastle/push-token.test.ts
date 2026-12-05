import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { TOKEN_PATH, stagePushTokenCommand } from './push-token.ts';

const TOKEN = 'ghp_FAKETOKENFORTESTS';

function runStaging(tokenPath: string, setup: (tokenPath: string, keepPath: string) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-token-test-'));
  const tp = path.join(dir, 'token');
  const keep = path.join(dir, 'keep');
  setup(tp, keep);
  try {
    const r = spawnSync('sh', ['-c', stagePushTokenCommand(tp)], { input: TOKEN, encoding: 'utf8' });
    const stat = fs.existsSync(tp) ? fs.statSync(tp) : null;
    return {
      exit: r.status,
      isFile: stat?.isFile() ?? false,
      isSymlink: (() => {
        try {
          return fs.lstatSync(tp).isSymbolicLink();
        } catch {
          return false;
        }
      })(),
      mode: stat ? stat.mode & 0o777 : null,
      content: stat?.isFile() ? fs.readFileSync(tp, 'utf8') : null,
      keepContent: fs.existsSync(keep) ? fs.readFileSync(keep, 'utf8') : null,
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Run the staging command with an entry planted in the window between the
// `rm -f` and the file creation: insert the plant step after the command's
// first `&&`, so the entry exists exactly when the creator opens the path.
// spawnSync's timeout turns a hang (the failure mode this guards) into a
// test failure instead of hanging the suite.
function runStagingWindow(plant: (tp: string, keep: string, target: string) => string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-token-test-'));
  const tp = path.join(dir, 'token');
  const keep = path.join(dir, 'keep');
  const target = path.join(dir, 'target');
  fs.writeFileSync(keep, '');
  const cmd = stagePushTokenCommand(tp).replace(' && ', ` && ${plant(tp, keep, target)} && `);
  try {
    const r = spawnSync('sh', ['-c', cmd], { input: TOKEN, encoding: 'utf8', timeout: 5000 });
    let state = 'gone';
    try {
      const s = fs.lstatSync(tp);
      state = s.isFIFO() ? 'fifo' : s.isSymbolicLink() ? 'symlink' : s.isDirectory() ? 'dir' : 'file';
    } catch {
      // gone
    }
    return {
      exit: r.status,
      timedOut: r.error !== undefined,
      state,
      keepContent: fs.readFileSync(keep, 'utf8'),
      targetExists: fs.existsSync(target),
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('stage command removes any planted entry and creates exclusively', () => {
  const cmd = stagePushTokenCommand();
  assert.match(cmd, /rm -f \/tmp\/\.sandcastle-push-token/);
  assert.match(cmd, /umask 077/);
  assert.match(cmd, /dd of=\/tmp\/\.sandcastle-push-token conv=excl/);
  assert.doesNotMatch(cmd, /cat >/);
  assert.equal(
    stagePushTokenCommand('/tmp/custom-path'),
    'rm -f /tmp/custom-path && umask 077 && dd of=/tmp/custom-path conv=excl status=none'
  );
});

test('a pre-planted symlink does not receive the token (toon-plugins#84)', () => {
  const res = runStaging(TOKEN_PATH, (tp, keep) => {
    fs.writeFileSync(keep, '');
    fs.symlinkSync(keep, tp);
  });
  assert.equal(res.exit, 0);
  assert.equal(res.isSymlink, false);
  assert.equal(res.isFile, true);
  assert.equal(res.mode, 0o600);
  assert.equal(res.content, TOKEN);
  // The symlink target stays empty: the token was not written through the link.
  assert.equal(res.keepContent, '');
});

test('a pre-existing mode-0666 file is replaced with a mode-0600 one', () => {
  const res = runStaging(TOKEN_PATH, (tp) => {
    fs.writeFileSync(tp, 'old-content');
    fs.chmodSync(tp, 0o666);
  });
  assert.equal(res.exit, 0);
  assert.equal(res.mode, 0o600);
  assert.equal(res.content, TOKEN);
});

test('a FIFO replanted mid-staging fails closed instead of hanging', () => {
  // The review finding on #87: `set -C && cat > path` blocks opening a
  // planted FIFO for writing instead of failing, so the push hung. The
  // exclusive-create open must fail fast with the FIFO still in place.
  const res = runStagingWindow((tp) => `mkfifo ${tp}`);
  assert.equal(res.timedOut, false);
  assert.notEqual(res.exit, 0);
  assert.equal(res.state, 'fifo');
  assert.equal(res.keepContent, '');
});

test('a symlink replanted mid-staging fails closed without following it', () => {
  const res = runStagingWindow((tp, keep) => `ln -s ${keep} ${tp}`);
  assert.equal(res.timedOut, false);
  assert.notEqual(res.exit, 0);
  assert.equal(res.state, 'symlink');
  assert.equal(res.keepContent, '');
});

test('a dangling symlink replanted mid-staging fails closed without creating its target', () => {
  const res = runStagingWindow((tp, _keep, target) => `ln -s ${target} ${tp}`);
  assert.equal(res.timedOut, false);
  assert.notEqual(res.exit, 0);
  assert.equal(res.state, 'symlink');
  assert.equal(res.targetExists, false);
});
