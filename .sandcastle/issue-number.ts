/**
 * Canonical form of a SANDCASTLE_ISSUE_NUMBER value.
 *
 * `0123` and `123` are the same GitHub issue, but the runner builds the branch
 * name from the raw value (`sandcastle/issue-0123`) while the duplicate-PR guard
 * in ready-issues.ts checks `sandcastle/issue-123` (its `number` comes from
 * GraphQL, so it is already numeric). The guard therefore misses the existing
 * branch/PR and a second PR can be opened for the same issue. Canonicalizing
 * once, at parse time, makes the branch name, the prompt, and the `Closes #N`
 * reference all derive from the same value.
 *
 * `0` is not an issue number: it passes the digit check but only fails later,
 * when `gh issue view 0` runs. Values that do not survive a round-trip
 * through Number (past Number.MAX_SAFE_INTEGER) are rejected for the same
 * reason — a silently wrong number is worse than a loud failure.
 */
export function canonicalIssueNumber(raw: string | undefined): string {
  const value = raw?.trim();
  if (!value || !/^\d+$/.test(value)) {
    throw new Error(
      'SANDCASTLE_ISSUE_NUMBER must be set to a numeric issue number ' +
        `(got: ${JSON.stringify(raw)}).`
    );
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new Error(
      `SANDCASTLE_ISSUE_NUMBER must be a positive issue number (got: ${JSON.stringify(raw)}).`
    );
  }
  return String(n);
}
