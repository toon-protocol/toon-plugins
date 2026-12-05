// Defanging for the review summary embedded in the PR body.
//
// The runner embeds the review session's `<review-summary>` verbatim in the
// PR body, under the body's own first-line `Closes #N` (see
// agent-implement-issue.ts). On merge, .github/workflows/close-linked-issues.yml
// greps the WHOLE body for a closing keyword followed by an issue number and
// closes every open issue it finds — it has no notion of negation or code
// fences, and the summary is free-form prose about what is met and what is
// left for a human, exactly where a follow-up issue gets mentioned.
//
// So a summary saying "this does not close #45, that remains follow-up" (or
// quoting a `Closes #45` template line inside a fence) closed issue 45 as
// completed when the PR merged. (toon-protocol/toon-plugins#86)
//
// The fix is to defang closing-keyword references in the summary before it is
// embedded: the issue reference after a closing keyword becomes a code span,
// which breaks the workflow's `keyword + whitespace + #N` grep and is not a
// closing reference for GitHub's own parser either. The body's own first-line
// closing reference is NOT passed through here, so it still closes the issue
// the PR implements.
//
// The keyword set mirrors the workflow grep exactly (close[sd]? /
// fix(e[sd])? / resolve[sd]?, case-insensitive, optional colon), including
// its boundary rule (start of text, or a character that is not alphanumeric
// or underscore). A list after one keyword ("closes #45 and #46", "fixes
// #45, #46") is defanged in full, since it is one closing reference to each
// number. Anything else is left untouched: a bare `#N` with no closing
// keyword before it, a keyword with other words between it and the number
// ("closes issue #45", "the fix for #45"), and a reference that is already
// a code span ("closes `#45`") all pass through unchanged.

/**
 * Rewrite every issue reference that follows a closing keyword in `summary`
 * into a code span, so embedding the summary in a PR body cannot close
 * another issue on merge. Idempotent: an already-defanged reference is left
 * alone.
 */
export function defangClosingReferences(summary: string): string {
  return summary.replace(
    /(^|[^A-Za-z0-9_])(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+#\d+(?:\s*,?\s*(?:and|or)?\s*#\d+)*/gi,
    (match) => match.replace(/#\d+/g, (ref) => `\`${ref}\``),
  );
}
