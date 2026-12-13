// Which open PR is the factory's own for a `sandcastle/issue-N` branch?
//
// `gh pr list --head <branch>` matches the branch name only, so a fork PR
// opened from a same-named branch shows up in the list. That fork PR must
// not count as ours: in agent-implement-issue.ts it stalls the ticket
// pre-run (or gets adopted and labelled ready-for-human while our own PR
// creation is skipped), and in ready-issues.ts it makes the ticket look
// like it already has an open PR. The factory's own PR is same-repo
// (`isCrossRepository: false`) and targets the expected base branch.

export interface ListedPr {
  number: number;
  url: string;
  baseRefName: string;
  isCrossRepository: boolean;
}

/** The factory's own PR in a `gh pr list` result, or undefined when there is none. */
export function selectOwnPr(prs: ListedPr[], base: string): ListedPr | undefined {
  return prs.find((pr) => !pr.isCrossRepository && pr.baseRefName === base);
}

/** Whether the factory has its own open PR in a `gh pr list` result. */
export function hasOwnPr(prs: ListedPr[], base: string): boolean {
  return selectOwnPr(prs, base) !== undefined;
}
