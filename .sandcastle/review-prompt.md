/mattpocock-skills:code-review {{BASE_BRANCH}} — the spec is {{ISSUE_URL}}

You are running AFK in a sandbox, on branch `{{BRANCH}}`, reviewing work another session
committed for issue #{{ISSUE_NUMBER}}. Nobody will answer a question, so do not ask one:
the fixed point is `{{BASE_BRANCH}}`, and the spec is the issue above (read it with
`gh issue view {{ISSUE_NUMBER}} --comments`).

Once both review axes have reported:

1. Fix every finding that is in the issue's scope, and commit the fixes to `{{BRANCH}}`,
   referencing `#{{ISSUE_NUMBER}}`. Don't redesign the change, and don't fix things the
   issue didn't ask for.
2. Don't push. The runner does that.
3. End with the review a human merger should read, inside tags:

<review-summary>
**Spec:** whether each acceptance criterion is met, one line each.
**Standards:** what you fixed, and anything left that a human should look at.
</review-summary>

Then output <promise>COMPLETE</promise>.

`GH_TOKEN` inside the sandbox is a GitHub App installation token minted once when the
run started, and it expires one hour after it was minted. If `gh issue view` answers
401, the token has expired: record that inside `<review-summary>`, under **Spec:**
(for example, "could not read the issue — `gh issue view` answered 401, the token
expired"), so the human merger knows spec verification did not run. The runner still
proceeds to the gate and opens the PR with whatever summary you wrote, so the summary
is what carries the reason to the merger.
