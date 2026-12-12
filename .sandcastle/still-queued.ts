// Whether a ready-for-agent issue is still worth a sandbox run: open, still
// carrying the queue label, and with no PR already open for its branch. A
// sweep can queue an issue behind a run that takes up to 170 minutes, and a
// human can close it while it waits; closing keeps the labels, so the label
// alone cannot tell a closed issue from a queued one — state has to be part
// of the recheck (toon-protocol/toon-plugins#99).

export type QueuedIssue = {
  state: string;
  labels: { name: string }[];
};

/**
 * Whether `issue` is still queued for a sandbox run, given whether a PR is
 * already open for its branch. `state` is the `gh issue view --json state`
 * value (`OPEN` / `CLOSED`).
 */
export function stillQueued(issue: QueuedIssue, hasOpenPr: boolean): boolean {
  return (
    issue.state === 'OPEN' &&
    issue.labels.some((l) => l.name === 'ready-for-agent') &&
    !hasOpenPr
  );
}
