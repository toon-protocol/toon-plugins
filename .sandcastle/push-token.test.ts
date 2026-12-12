import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PUSH_TOKEN_PATH, withStagedPushToken } from './push-token.ts';

/** A sandbox that records its commands and fails the ones named. */
const fakeSandbox = (failing: (command: string) => boolean) => {
  const commands: string[] = [];
  return {
    commands,
    exec: async (command: string) => {
      commands.push(command);
      return { exitCode: failing(command) ? 1 : 0, stdout: '', stderr: '' };
    },
  };
};

test('a staging failure still removes the token file the cat may have written', async () => {
  const sandbox = fakeSandbox((command) => command.includes('cat >'));
  let used = false;
  const error = await withStagedPushToken(sandbox, 'secret', async () => {
    used = true;
    return null;
  });
  assert.match(error!, /failed to stage/);
  assert.equal(used, false);
  assert.deepEqual(sandbox.commands, [
    `umask 077 && cat > ${PUSH_TOKEN_PATH}`,
    `rm -f ${PUSH_TOKEN_PATH}`,
  ]);
});

test('a staging exec that throws still removes the token file it may have written', async () => {
  const commands: string[] = [];
  const sandbox = {
    exec: async (command: string) => {
      commands.push(command);
      if (command.includes('cat >')) throw new Error('exec blew up');
      return { exitCode: 0, stdout: '', stderr: '' };
    },
  };
  let used = false;
  const error = await withStagedPushToken(sandbox, 'secret', async () => {
    used = true;
    return null;
  });
  assert.match(error!, /failed to stage.*exec blew up/);
  assert.equal(used, false);
  assert.deepEqual(commands, [`umask 077 && cat > ${PUSH_TOKEN_PATH}`, `rm -f ${PUSH_TOKEN_PATH}`]);
});

test('the token file is removed after a successful push', async () => {
  const sandbox = fakeSandbox(() => false);
  const error = await withStagedPushToken(sandbox, 'secret', async () => null);
  assert.equal(error, null);
  assert.equal(sandbox.commands.at(-1), `rm -f ${PUSH_TOKEN_PATH}`);
});

test('a removal that fails is an error even when the push succeeded', async () => {
  const sandbox = fakeSandbox((command) => command.startsWith('rm '));
  const error = await withStagedPushToken(sandbox, 'secret', async () => null);
  assert.match(error!, /could not remove the staged push credential/);
});

test('a push that throws still removes the token file', async () => {
  const sandbox = fakeSandbox(() => false);
  const error = await withStagedPushToken(sandbox, 'secret', async () => {
    throw new Error('push blew up');
  });
  assert.equal(error, 'push blew up');
  assert.equal(sandbox.commands.at(-1), `rm -f ${PUSH_TOKEN_PATH}`);
});
