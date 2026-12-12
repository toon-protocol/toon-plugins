// Where the fresh push token is staged inside the sandbox container, and the
// shell command that stages it.
//
// The token is written over stdin, so it never appears in argv or in a log
// line. The staging must not follow a pre-planted entry at the path: agent
// sessions run in the container before the push, so one (e.g. under prompt
// injection from issue text) could plant `ln -s /tmp/keep TOKEN_PATH` first.
// The old `umask 077 && cat > TOKEN_PATH` followed the symlink, so the token
// landed in the target and survived the `rm -f TOKEN_PATH` cleanup — the
// following review/gate-fix session could then read the persisted
// push-capable token. A pre-existing mode-0666 file likewise kept its mode
// during the push window. (toon-protocol/toon-plugins#84)
//
// The first fix (`rm -f` + `set -C` noclobber redirect) still did not fail
// closed for every replanted entry: a FIFO planted in the window between
// the `rm` and the redirect makes `cat > TOKEN_PATH` block opening it for
// writing instead of failing — verified in both sh (dash) and bash, the
// redirect hangs until a reader appears — so the push hangs rather than
// failing closed as the comment promised. A planted directory fails and a
// symlink fails, but a FIFO does not.
//
// The staging command therefore removes any planted entry first, then
// creates the file with `dd ... conv=excl` instead of a shell redirect:
// `dd` opens the destination O_CREAT|O_EXCL, so the open fails with EEXIST
// — fast, without following anything — for every replanted entry type
// (FIFO, symlink including a dangling one, directory, regular file), and
// there is no shell redirect left that could block on open. `umask 077`
// gives the fresh file mode 600. If `dd` itself is absent the staging
// fails (exit 127) and the push is refused, never staged — still
// fail-closed, just louder.

/** Where the fresh token is staged inside the container. Mode 600, deleted after use. */
export const TOKEN_PATH = '/tmp/.sandcastle-push-token';

/** Shell command that stages the push token at `path` (default TOKEN_PATH). */
export function stagePushTokenCommand(path: string = TOKEN_PATH): string {
  return `rm -f ${path} && umask 077 && dd of=${path} conv=excl status=none`;
}
