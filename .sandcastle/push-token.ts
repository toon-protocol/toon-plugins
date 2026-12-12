// Staging the runner's push credential inside the sandbox, and taking it away
// again. The token is a live GitHub credential with contents write, and agent
// sessions run in the same container after the best-effort pushes, so the file
// must not survive the push it was staged for — including when staging itself
// fails part-way (the `cat` may already have written the token before the
// failure) and including when the removal fails, which is reported rather than
// left silent for the next session to find.

/** Where the fresh token is staged inside the container. Mode 600, deleted after use. */
export const PUSH_TOKEN_PATH = '/tmp/.sandcastle-push-token';

/** The part of a sandbox this needs: run a command, optionally feeding it stdin. */
export interface TokenSandbox {
  exec(
    command: string,
    options?: { stdin?: string }
  ): Promise<{ exitCode: number; stdout: string; stderr: string }>;
}

/**
 * Stage `token` in the sandbox, run `use` (the push), and remove the staged
 * file whatever happens. Returns null when the push and the removal both
 * succeeded, else a message saying what failed. A removal that fails is an
 * error even when the push succeeded: the credential may still be in the
 * container for the agent sessions that follow.
 */
export async function withStagedPushToken(
  sandbox: TokenSandbox,
  token: string,
  use: () => Promise<string | null>
): Promise<string | null> {
  const remove = async (): Promise<string | null> => {
    try {
      const removed = await sandbox.exec(`rm -f ${PUSH_TOKEN_PATH}`);
      return removed.exitCode === 0
        ? null
        : `could not remove the staged push credential from the sandbox (exit ${removed.exitCode}); ` +
            'it may still be readable there';
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return (
        `could not remove the staged push credential from the sandbox (${message}); ` +
        'it may still be readable there'
      );
    }
  };

  let stage: { exitCode: number };
  try {
    stage = await sandbox.exec(`umask 077 && cat > ${PUSH_TOKEN_PATH}`, { stdin: token });
  } catch (err) {
    // The exec itself blew up, but the cat may already have written the
    // token before it did: removal is still attempted, exactly as on a
    // non-zero staging exit.
    const cleanup = await remove();
    const message = err instanceof Error ? err.message : String(err);
    const failed = `failed to stage the push credential (${message})`;
    return cleanup === null ? failed : `${failed}; ${cleanup}`;
  }
  if (stage.exitCode !== 0) {
    const cleanup = await remove();
    const failed = `failed to stage the push credential (exit ${stage.exitCode})`;
    return cleanup === null ? failed : `${failed}; ${cleanup}`;
  }

  let error: string | null;
  try {
    error = await use();
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  const cleanup = await remove();
  if (cleanup !== null) return error === null ? cleanup : `${error}; ${cleanup}`;
  return error;
}
