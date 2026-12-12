# Contributing

Pull requests are welcome. CI runs `node --test checks/*.test.mjs` and
`node checks/skill-commands.mjs`, and both must pass. A human merges every pull request.

This repository has a monthly pool on Slop: https://slop.cash/projects/toon-plugins

## What gets merged

From 22 November 2026 we merge only pull requests that close an open issue labelled
`slop-wanted`. The same rule applies in `toon-protocol/toon` and `toon-protocol/toon_cli`,
which share this pool.

- Find the work here:
  https://github.com/search?q=org%3Atoon-protocol+label%3Aslop-wanted+is%3Aopen&type=issues
- Name the issue in the pull request body with `Closes #<number>`.
- A pull request that closes no `slop-wanted` issue is closed without review, so check before you open one.
- If several pull requests close the same issue, the maintainer merges the one that answers
  it best (for example, the one with docs, or the one built on the library we prefer) and
  closes the others. That choice is the maintainer's, not a race.
- Keep your pull request free of merge conflicts with the default branch. If a maintainer
  asks you to resolve them and you have not done so within 7 days, the pull request is
  closed.
- Want to work on something that is not listed? Open an issue and ask first. Start the
  pull request only after a maintainer adds the `slop-wanted` label.
- Pull requests opened before 22 November 2026 are not affected.

## Submission fee

**Status: off.** This project charges no submission fee: Slopbot posts no pay link on a pull request and adds no `slopbot:fee-needed` label, and no payment is needed before review. If anyone asks you to pay a fee for this repository, do not pay: nobody from this project will send you an address in a comment or a direct message.

## Licence

By submitting a contribution to this repository, you license it under the repository's
[MIT License](LICENSE). You keep the copyright in your contribution.
