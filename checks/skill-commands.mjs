// Fails when a skill names a command, or a flag of one, that its client's lowest supported
// version does not have.
//
// A named command is an inline code span, or a line of a code block, that starts with the
// binary. That rule began as toon_cli's `named_commands` (tests/skill.rs), but this check
// reads more than it does: it blanks fenced code blocks before reading inline spans, joins a
// line that ends in `\` with the next, reads each command between shell operators on its own
// (a `toon-client send` after a pipe is checked too), and checks the
// long flags a command passes as well as its words.
//
// Run from the repository root: `node checks/skill-commands.mjs`. It fetches each client
// at the low end of the range its sending skill's frontmatter states (toon from the
// toon_cli release, toon-client from npm) and runs `--help` on every command the skills
// name. It needs network access, curl, tar and npm.
//
// WHAT IT IS ALLOWED TO RUN
// -------------------------
// This check executes code it downloads, and the AFK factory runs it inside a sandbox
// that holds a GitHub write token and a Claude credential. So:
//
//   - It runs only bytes this repository pins. A toon_cli archive must match the SHA-256
//     in checks/client-pins.json. toon-client installs with `npm ci` from the lockfile in
//     checks/clients/toon-client-<version>/, which pins every package by integrity hash.
//     A version with no pin fails the check; it is never fetched on trust.
//   - It runs them with an environment of PATH and an empty HOME, nothing else, so a
//     token in the caller's environment is not handed to them.
//
// WHEN A SKILL'S LOWER BOUND MOVES, add the pin in the same change:
//
//   toon         gh api repos/toon-protocol/toon_cli/releases/tags/v<version> \
//                  --jq '.assets[] | [.name, .digest] | @tsv'
//                and copy both linux archive digests into checks/client-pins.json.
//   toon-client  copy checks/clients/toon-client-<old>/package.json to
//                checks/clients/toon-client-<version>/, set the version, and run
//                `npm install --package-lock-only --ignore-scripts` there.

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { arch, platform, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The directory this file is in: where the pins and lockfiles live. */
const CHECKS = dirname(fileURLToPath(import.meta.url));

/**
 * The plugins that are a client's: the binary its skills may name, and the sending skill
 * whose frontmatter key holds the supported range. Any other plugin may name no binary.
 */
export const CLIENTS = {
  'toon-cli': { binary: 'toon', sendingSkill: 'sending-with-toon-cli', rangeKey: 'toon_cli' },
  'toon-client': { binary: 'toon-client', sendingSkill: 'sending-with-toon-client', rangeKey: 'toon-client' },
};

/**
 * Every command a skill file names, as its command path: an inline code span that
 * starts with `<binary> `, and a line of a code block that does. The path is the
 * leading plain words; a value (`<placeholder>`, `g.toon.relay`) or a flag ends it.
 *
 * @param {string} text
 * @param {string} binary
 * @returns {string[][]}
 */
export function namedCommands(text, binary) {
  return namedInvocations(text, binary).map(commandPath);
}

/**
 * Every long flag each named command passes, with its command path: `--flag` words after
 * the binary in the same span or line. A flag's value, a placeholder or a short flag is not
 * one.
 *
 * @param {string} text
 * @param {string} binary
 * @returns {{ command: string[], flag: string }[]}
 */
export function namedFlags(text, binary) {
  return namedInvocations(text, binary).flatMap((rest) => {
    const command = commandPath(rest);
    const flags = rest
      .split(/\s+/)
      .map((word) => word.match(/^(--[a-z][a-z0-9-]*)(?:=.*|[.,:]+)?$/)?.[1])
      .filter((flag) => flag !== undefined && flag !== '--help');
    return [...new Set(flags)].map((flag) => ({ command, flag }));
  });
}

/**
 * The text after `<binary> ` of every command the skill names: an inline code span, or a line
 * of a code block, that starts with it, and every later command in that span or code-block
 * line that does, after a pipe, `&&`, `||`, `;`, `&`, `(`, `$(` or `)`. Each runs up to the next
 * shell operator: what follows a pipe or `&&` belongs to the next program, which is read on
 * its own. A line ending in `\` is read together with the line after it.
 *
 * A line outside a fenced code block counts only when it starts with the binary, as before:
 * prose is not split at shell operators.
 *
 * @param {string} text
 * @param {string} binary
 * @returns {string[]}
 */
function namedInvocations(text, binary) {
  const prefix = `${binary} `;
  const inCode = [...inlineSpans(outsideCodeBlocks(text)), ...joinContinuations(insideCodeBlocks(text))];
  const prose = joinContinuations(outsideCodeBlocks(text)).map((line) => line.trimStart());
  return [...inCode.map(withoutComment).flatMap(shellCommands), ...prose]
    .filter((command) => command.startsWith(prefix))
    .map((command) => ownWords(command.slice(prefix.length)));
}

/**
 * A shell span or line without its comment: from a `#` that starts a word outside quotes to
 * the end, which the shell does not run, so no command or flag in it is the skill's.
 *
 * @param {string} line
 */
function withoutComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quote === null && char === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
    if (quote !== "'" && char === '\\') i += 1;
    else if (quote === null && (char === "'" || char === '"')) quote = char;
    else if (char === quote) quote = null;
  }
  return line;
}

/**
 * The commands of a shell span or line, split at `|`, `||`, `&&`, `&`, `;`, `(`, `$(` and `)`,
 * each without its leading space or a leading `do`, `then`, `else`, `!` or `time`.
 *
 * @param {string} line
 * @returns {string[]}
 */
function shellCommands(line) {
  return line
    .split(/\|\||&&|\$\(|[|&;()]/)
    .map((command) => command.trimStart().replace(/^(?:(?:do|then|else|time|!)\s+)+/, ''));
}

/**
 * The contents of the inline code spans of `text`, as CommonMark reads them: a run of n
 * backticks opens a span that only a run of exactly n closes, so ``` ``toon x`` ``` is one
 * span, and one leading and trailing space is stripped from a span that has both.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function inlineSpans(text) {
  const spans = [];
  const runs = /`+/g;
  let open = null;
  for (let run = runs.exec(text); run !== null; run = runs.exec(text)) {
    if (open === null) {
      open = run;
    } else if (run[0].length === open[0].length) {
      const body = text.slice(open.index + open[0].length, run.index).replace(/\n/g, ' ');
      spans.push(/^ .* $/.test(body) && body.trim() !== '' ? body.slice(1, -1) : body);
      open = null;
    }
  }
  return spans;
}

/**
 * The lines of `text`, with each line that ends in `\` joined to the line after it.
 *
 * @param {string} text
 * @returns {string[]}
 */
function joinContinuations(text) {
  const lines = [];
  let pending = null;
  for (const line of text.split('\n')) {
    const joined = pending === null ? line : `${pending} ${line.trimStart()}`;
    if (/\\\s*$/.test(joined)) {
      pending = joined.replace(/\s*\\\s*$/, '');
    } else {
      lines.push(joined);
      pending = null;
    }
  }
  if (pending !== null) lines.push(pending);
  return lines;
}

/**
 * The words of `rest` that are the command's own: those before a pipe, `&`, `;`, `)`, a
 * bare `--` or a shell comment. After `--` a word is an argument even when it looks like a
 * flag, and from a word that starts with an unquoted `#` to the end of the line the shell
 * reads a comment, so `toon send x # use --bogus` names no flag.
 *
 * @param {string} rest
 */
function ownWords(rest) {
  const words = [];
  let quote = null;
  for (const word of rest.split(/\s+/).filter(Boolean)) {
    if (quote === null && word.startsWith('#')) break;
    quote = quoteAfter(word, quote);
    if (word === '--') break;
    const operator = word.search(/[|&;)]/);
    if (operator === -1) {
      words.push(word);
      continue;
    }
    if (operator > 0) words.push(word.slice(0, operator));
    break;
  }
  return words.join(' ');
}

/**
 * The quote still open after `word`, given the one open before it: `'` or `"`, or null.
 *
 * @param {string} word
 * @param {string | null} open
 */
function quoteAfter(word, open) {
  let quote = open;
  for (let i = 0; i < word.length; i += 1) {
    const char = word[i];
    if (quote !== "'" && char === '\\') i += 1;
    else if (quote === null && (char === "'" || char === '"')) quote = char;
    else if (char === quote) quote = null;
  }
  return quote;
}

/**
 * `text` with the lines of its fenced code blocks, fences included, left empty, so it keeps
 * its line count: a backtick inside a code block (an `awk` or shell script) is not an inline
 * code span's, and counting it would pair every later span's backticks wrongly, so no later
 * span would be checked. A fence is indented at most three spaces, as in CommonMark; four or
 * more make an indented code block, which holds no fence.
 *
 * @param {string} text
 */
export function outsideCodeBlocks(text) {
  return splitCodeBlocks(text).outside;
}

/**
 * `text` with every line outside its fenced code blocks, and the fences themselves, left
 * empty: the code-block lines, each in its place.
 *
 * @param {string} text
 */
export function insideCodeBlocks(text) {
  return splitCodeBlocks(text).inside;
}

/** @param {string} text */
function splitCodeBlocks(text) {
  let fence = null;
  const inside = [];
  const outside = [];
  for (const line of text.split('\n')) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (fence === null && marker !== undefined) {
      fence = marker;
    } else if (fence !== null) {
      if (marker !== undefined && marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) {
        fence = null;
      } else {
        inside.push(line);
        outside.push('');
        continue;
      }
    } else {
      inside.push('');
      outside.push(line);
      continue;
    }
    inside.push('');
    outside.push('');
  }
  return { inside: inside.join('\n'), outside: outside.join('\n') };
}

/** @param {string} rest */
function commandPath(rest) {
  const path = [];
  for (const word of rest.split(/\s+/).filter(Boolean)) {
    if (!/^[a-z-]+$/.test(word) || word.startsWith('-')) break;
    path.push(word);
  }
  return path;
}

/**
 * The lowest version a skill supports: the `>=` bound of the range under `rangeKey` in
 * its frontmatter, as `major.minor.patch`.
 *
 * @param {string} skill the text of a SKILL.md
 * @param {string} rangeKey
 * @returns {string}
 */
export function lowestVersion(skill, rangeKey) {
  const frontmatter = skill.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
  const line = frontmatter.split('\n').find((l) => l.startsWith(`${rangeKey}:`));
  if (line === undefined) throw new Error(`The skill's frontmatter has no \`${rangeKey}\` key.`);
  const range = line.slice(rangeKey.length + 1).trim().replace(/^["']|["']$/g, '');
  const bound = range.match(/>=\s*(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?/);
  if (bound === null) throw new Error(`The range \`${range}\` under \`${rangeKey}\` has no lower bound.`);
  return [bound[1], bound[2] ?? '0', bound[3] ?? '0', ...(bound[4] === undefined ? [] : [bound[4]]), ...(bound[5] === undefined ? [] : [bound[5]]), ...(bound[6] === undefined ? [] : [bound[6]]), ...(bound[7] === undefined ? [] : [bound[7]]), ...(bound[8] === undefined ? [] : [bound[8]]), ...(bound[9] === undefined ? [] : [bound[9]]), ...(bound[10] === undefined ? [] : [bound[10]]), ...(bound[11] === undefined ? [] : [bound[11]]), ...(bound[12] === undefined ? [] : [bound[12]]), ...(bound[13] === undefined ? [] : [bound[13]]), ...(bound[14] === undefined ? [] : [bound[14]]), ...(bound[15] === undefined ? [] : [bound[15]]), ...(bound[16] === undefined ? [] : [bound[16]]), ...(bound[17] === undefined ? [] : [bound[17]]), ...(bound[18] === undefined ? [] : [bound[18]]), ...(bound[19] === undefined ? [] : [bound[19]]), ...(bound[20] === undefined ? [] : [bound[20]]), ...(bound[21] === undefined ? [] : [bound[21]]), ...(bound[22] === undefined ? [] : [bound[22]]), ...(bound[23] === undefined ? [] : [bound[23]]), ...(bound[24] === undefined ? [] : [bound[24]]), ...(bound[25] === undefined ? [] : [bound[25]]), ...(bound[26] === undefined ? [] : [bound[26]]), ...(bound[27] === undefined ? [] : [bound[27]]), ...(bound[28] === undefined ? [] : [bound[28]]), ...(bound[29] === undefined ? [] : [bound[29]]), ...(bound[30] === undefined ? [] : [bound[30]]), ...(bound[31] === undefined ? [] : [bound[31]]), ...(bound[32] === undefined ? [] : [bound[32]]), ...(bound[33] === undefined ? [] : [bound[33]]), ...(bound[34] === undefined ? [] : [bound[34]]), ...(bound[35] === undefined ? [] : [bound[35]]), ...(bound[36] === undefined ? [] : [bound[36]]), ...(bound[37] === undefined ? [] : [bound[37]]), ...(bound[38] === undefined ? [] : [bound[38]]), ...(bound[39] === undefined ? [] : [bound[39]]), ...(bound[40] === undefined ? [] : [bound[40]]), ...(bound[41] === undefined ? [] : [bound[41]]), ...(bound[42] === undefined ? [] : [bound[42]]), ...(bound[43] === undefined ? [] : [bound[43]]), ...(bound[44] === undefined ? [] : [bound[44]]), ...(bound[45] === undefined ? [] : [bound[45]]), ...(bound[46] === undefined ? [] : [bound[46]]), ...(bound[47] === undefined ? [] : [bound[47]]), ...(bound[48] === undefined ? [] : [bound[48]]), ...(bound[49] === undefined ? [] : [bound[49]]), ...(bound[50] === undefined ? [] : [bound[50]]), ...(bound[51] === undefined ? [] : [bound[51]]), ...(bound[52] === undefined ? [] : [bound[52]]), ...(bound[53] === undefined ? [] : [bound[53]]), ...(bound[54] === undefined ? [] : [bound[54]]), ...(bound[55] === undefined ? [] : [bound[55]]), ...(bound[56] === undefined ? [] : [bound[56]]), ...(bound[57] === undefined ? [] : [bound[57]]), ...(bound[58] === undefined ? [] : [bound[58]]), ...(bound[59] === undefined ? [] : [bound[59]]), ...(bound[60] === undefined ? [] : [bound[60]]), ...(bound[61] === undefined ? [] : [bound[61]]), ...(bound[62] === undefined ? [] : [bound[62]]), ...(bound[63] === undefined ? [] : [bound[63]]), ...(bound[64] === undefined ? [] : [bound[64]]), ...(bound[65] === undefined ? [] : [bound[65]]), ...(bound[66] === undefined ? [] : [bound[66]]), ...(bound[67] === undefined ? [] : [bound[67]]), ...(bound[68] === undefined ? [] : [bound[68]]), ...(bound[69] === undefined ? [] : [bound[69]]), ...(bound[70] === undefined ? [] : [bound[70]]), ...(bound[71] === undefined ? [] : [bound[71]]), ...(bound[72] === undefined ? [] : [bound[72]]), ...(bound[73] === undefined ? [] : [bound[73]]), ...(bound[74] === undefined ? [] : [bound[74]]), ...(bound[75] === undefined ? [] : [bound[75]]), ...(bound[76] === undefined ? [] : [bound[76]]), ...(bound[77] === undefined ? [] : [bound[77]]), ...(bound[78] === undefined ? [] : [bound[78]]), ...(bound[79] === undefined ? [] : [bound[79]]), ...(bound[80] === undefined ? [] : [bound[80]]), ...(bound[81] === undefined ? [] : [bound[81]]), ...(bound[82] === undefined ? [] : [bound[82]]), ...(bound[83] === undefined ? [] : [bound[83]]), ...(bound[84] === undefined ? [] : [bound[84]]), ...(bound[85] === undefined ? [] : [bound[85]]), ...(bound[86] === undefined ? [] : [bound[86]]), ...(bound[87] === undefined ? [] : [bound[87]]), ...(bound[88] === undefined ? [] : [bound[88]]), ...(bound[89] === undefined ? [] : [bound[89]]), ...(bound[90] === undefined ? [] : [bound[90]]), ...(bound[91] === undefined ? [] : [bound[91]]), ...(bound[92] === undefined ? [] : [bound[92]]), ...(bound[93] === undefined ? [] : [bound[93]]), ...(bound[94] === undefined ? [] : [bound[94]]), ...(bound[95] === undefined ? [] : [bound[95]]), ...(bound[96] === undefined ? [] : [bound[96]]), ...(bound[97] === undefined ? [] : [bound[97]]), ...(bound[98] === undefined ? [] : [bound[98]]), ...(bound[99] === undefined ? [] : [bound[99]]), ...(bound[100] === undefined ? [] : [bound[100]]), ...(bound[101] === undefined ? [] : [bound[101]]), ...(bound[102] === undefined ? [] : [bound[102]]), ...(bound[103] === undefined ? [] : [bound[103]]), ...(bound[104] === undefined ? [] : [bound[104]]), ...(bound[105] === undefined ? [] : [bound[105]]), ...(bound[106] === undefined ? [] : [bound[106]]), ...(bound[107] === undefined ? [] : [bound[107]]), ...(bound[108] === undefined ? [] : [bound[108]]), ...(bound[109] === undefined ? [] : [bound[109]]), ...(bound[110] === undefined ? [] : [bound[110]]), ...(bound[111] === undefined ? [] : [bound[111]]), ...(bound[112] === undefined ? [] : [bound[112]]), ...(bound[113] === undefined ? [] : [bound[113]]), ...(bound[114] === undefined ? [] : [bound[114]]), ...(bound[115] === undefined ? [] : [bound[115]]), ...(bound[116] === undefined ? [] : [bound[116]]), ...(bound[117] === undefined ? [] : [bound[117]]), ...(bound[118] === undefined ? [] : [bound[118]]), ...(bound[119] === undefined ? [] : [bound[119]]), ...(bound[120] === undefined ? [] : [bound[120]]), ...(bound[121] === undefined ? [] : [bound[121]]), ...(bound[122] === undefined ? [] : [bound[122]]), ...(bound[123] === undefined ? [] : [bound[123]]), ...(bound[124] === undefined ? [] : [bound[124]]), ...(bound[125] === undefined ? [] : [bound[125]]), ...(bound[126] === undefined ? [] : [bound[126]]), ...(bound[127] === undefined ? [] : [bound[127]]), ...(bound[128] === undefined ? [] : [bound[128]]), ...(bound[129] === undefined ? [] : [bound[129]]), ...(bound[130] === undefined ? [] : [bound[130]]), ...(bound[131] === undefined ? [] : [bound[131]]), ...(bound[132] === undefined ? [] : [bound[132]]), ...(bound[133] === undefined ? [] : [bound[133]]), ...(bound[134] === undefined ? [] : [bound[134]]), ...(bound[135] === undefined ? [] : [bound[135]]), ...(bound[136] === undefined ? [] : [bound[136]]), ...(bound[137] === undefined ? [] : [bound[137]]), ...(bound[138] === undefined ? [] : [bound[138]]), ...(bound[139] === undefined ? [] : [bound[139]]), ...(bound[140] === undefined ? [] : [bound[140]]), ...(bound[141] === undefined ? [] : [bound[141]]), ...(bound[142] === undefined ? [] : [bound[142]]), ...(bound[143] === undefined ? [] : [bound[143]]), ...(bound[144] === undefined ? [] : [bound[144]]), ...(bound[145] === undefined ? [] : [bound[145]]), ...(bound[146] === undefined ? [] : [bound[146]]), ...(bound[147] === undefined ? [] : [bound[147]]), ...(bound[148] === undefined ? [] : [bound[148]]), ...(bound[149] === undefined ? [] : [bound[149]]), ...(bound[150] === undefined ? [] : [bound[150]]), ...(bound[151] === undefined ? [] : [bound[151]]), ...(bound[152] === undefined ? [] : [bound[152]]), ...(bound[153] === undefined ? [] : [bound[153]]), ...(bound[154] === undefined ? [] : [bound[154]]), ...(bound[155] === undefined ? [] : [bound[155]]), ...(bound[156] === undefined ? [] : [bound[156]]), ...(bound[157] === undefined ? [] : [bound[157]]), ...(bound[158] === undefined ? [] : [bound[158]]), ...(bound[159] === undefined ? [] : [bound[159]]), ...(bound[160] === undefined ? [] : [bound[160]]), ...(bound[161] === undefined ? [] : [bound[161]]), ...(bound[162] === undefined ? [] : [bound[162]]), ...(bound[163] === undefined ? [] : [bound[163]]), ...(bound[164] === undefined ? [] : [bound[164]]), ...(bound[165] === undefined ? [] : [bound[165]]), ...(bound[166] === undefined ? [] : [bound[166]]), ...(bound[167] === undefined ? [] : [bound[167]]), ...(bound[168] === undefined ? [] : [bound[168]]), ...(bound[169] === undefined ? [] : [bound[169]]), ...(bound[170] === undefined ? [] : [bound[170]]), ...(bound[171] === undefined ? [] : [bound[171]]), ...(bound[172] === undefined ? [] : [bound[172]]), ...(bound[173] === undefined ? [] : [bound[173]]), ...(bound[174] === undefined ? [] : [bound[174]]), ...(bound[175] === undefined ? [] : [bound[175]]), ...(bound[176] === undefined ? [] : [bound[176]]), ...(bound[177] === undefined ? [] : [bound[177]]), ...(bound[178] === undefined ? [] : [bound[178]]), ...(bound[179] === undefined ? [] : [bound[179]]), ...(bound[180] === undefined ? [] : [bound[180]]), ...(bound[181] === undefined ? [] : [bound[181]]), ...(bound[182] === undefined ? [] : [bound[182]]), ...(bound[183] === undefined ? [] : [bound[183]]), ...(bound[184] === undefined ? [] : [bound[184]]), ...(bound[185] === undefined ? [] : [bound[185]]), ...(bound[186] === undefined ? [] : [bound[186]]), ...(bound[187] === undefined ? [] : [bound[187]]), ...(bound[188] === undefined ? [] : [bound[188]]), ...(bound[189] === undefined ? [] : [bound[189]]), ...(bound[190] === undefined ? [] : [bound[190]]), ...(bound[191] === undefined ? [] : [bound[191]]), ...(bound[192] === undefined ? [] : [bound[192]]), ...(bound[193] === undefined ? [] : [bound[193]]), ...(bound[194] === undefined ? [] : [bound[194]]), ...(bound[195] === undefined ? [] : [bound[195]]), ...(bound[196] === undefined ? [] : [bound[196]]), ...(bound[197] === undefined ? [] : [bound[197]]), ...(bound[198] === undefined ? [] : [bound[198]]), ...(bound[199] === undefined ? [] : [bound[199]]), ...(bound[200] === undefined ? [] : [bound[200]]), ...(bound[201] === undefined ? [] : [bound[201]]), ...(bound[202] === undefined ? [] : [bound[202]]), ...(bound[203] === undefined ? [] : [bound[203]]), ...(bound[204] === undefined ? [] : [bound[204]]), ...(bound[205] === undefined ? [] : [bound[205]]), ...(bound[206] === undefined ? [] : [bound[206]]), ...(bound[207] === undefined ? [] : [bound[207]]), ...(bound[208] === undefined ? [] : [bound[208]]), ...(bound[209] === undefined ? [] : [bound[209]]), ...(bound[210] === undefined ? [] : [bound[210]]), ...(bound[211] === undefined ? [] : [bound[211]]), ...(bound[212] === undefined ? [] : [bound[212]]), ...(bound[213] === undefined ? [] : [bound[213]]), ...(bound[214] === undefined ? [] : [bound[214]]), ...(bound[215] === undefined ? [] : [bound[215]]), ...(bound[216] === undefined ? [] : [bound[216]]), ...(bound[217] === undefined ? [] : [bound[217]]), ...(bound[218] === undefined ? [] : [bound[218]]), ...(bound[219] === undefined ? [] : [bound[219]]), ...(bound[220] === undefined ? [] : [bound[220]]), ...(bound[221] === undefined ? [] : [bound[221]]), ...(bound[222] === undefined ? [] : [bound[222]]), ...(bound[223] === undefined ? [] : [bound[223]]), ...(bound[224] === undefined ? [] : [bound[224]]), ...(bound[225] === undefined ? [] : [bound[225]]), ...(bound[226] === undefined ? [] : [bound[226]]), ...(bound[227] === undefined ? [] : [bound[227]]), ...(bound[228] === undefined ? [] : [bound[228]]), ...(bound[229] === undefined ? [] : [bound[229]]), ...(bound[230] === undefined ? [] : [bound[230]]), ...(bound[231] === undefined ? [] : [bound[231]]), ...(bound[232] === undefined ? [] : [bound[232]]), ...(bound[233] === undefined ? [] : [bound[233]]), ...(bound[234] === undefined ? [] : [bound[234]]), ...(bound[235] === undefined ? [] : [bound[235]]), ...(bound[236] === undefined ? [] : [bound[236]]), ...(bound[237] === undefined ? [] : [bound[237]]), ...(bound[238] === undefined ? [] : [bound[238]]), ...(bound[239] === undefined ? [] : [bound[239]]), ...(bound[240] === undefined ? [] : [bound[240]]), ...(bound[241] === undefined ? [] : [bound[241]]), ...(bound[242] === undefined ? [] : [bound[242]]), ...(bound[243] === undefined ? [] : [bound[243]]), ...(bound[244] === undefined ? [] : [bound[244]]), ...(bound[245] === undefined ? [] : [bound[245]]), ...(bound[246] === undefined ? [] : [bound[246]]), ...(bound[247] === undefined ? [] : [bound[247]]), ...(bound[248] === undefined ? [] : [bound[248]]), ...(bound[249] === undefined ? [] : [bound[249]]), ...(bound[250] === undefined ? [] : [bound[250]]), ...(bound[251] === undefined ? [] : [bound[251]]), ...(bound[252] === undefined ? [] : [bound[252]]), ...(bound[253] === undefined ? [] : [bound[253]]), ...(bound[254] === undefined ? [] : [bound[254]]), ...(bound[255] === undefined ? [] : [bound[255]]), ...(bound[256] === undefined ? [] : [bound[256]]), ...(bound[257] === undefined ? [] : [bound[257]]), ...(bound[258] === undefined ? [] : [bound[258]]), ...(bound[259] === undefined ? [] : [bound[259]]), ...(bound[260] === undefined ? [] : [bound[260]]), ...(bound[261] === undefined ? [] : [bound[261]]), ...(bound[262] === undefined ? [] : [bound[262]]), ...(bound[263] === undefined ? [] : [bound[263]]), ...(bound[264] === undefined ? [] : [bound[264]]), ...(bound[265] === undefined ? [] : [bound[265]]), ...(bound[266] === undefined ? [] : [bound[266]]), ...(bound[267] === undefined ? [] : [bound[267]]), ...(bound[268] === undefined ? [] : [bound[268]]), ...(bound[269] === undefined ? [] : [bound[269]]), ...(bound[270] === undefined ? [] : [bound[270]]), ...(bound[271] === undefined ? [] : [bound[271]]), ...(bound[272] === undefined ? [] : [bound[272]]), ...(bound[273] === undefined ? [] : [bound[273]]), ...(bound[274] === undefined ? [] : [bound[274]]), ...(bound[275] === undefined ? [] : [bound[275]]), ...(bound[276] === undefined ? [] : [bound[276]]), ...(bound[277] === undefined ? [] : [bound[277]]), ...(bound[278] === undefined ? [] : [bound[278]]), ...(bound[279] === undefined ? [] : [bound[279]]), ...(bound[280] === undefined ? [] : [bound[280]]), ...(bound[281] === undefined ? [] : [bound[281]]), ...(bound[282] === undefined ? [] : [bound[282]]), ...(bound[283] === undefined ? [] : [bound[283]]), ...(bound[284] === undefined ? [] : [bound[284]]), ...(bound[285] === undefined ? [] : [bound[285]]), ...(bound[286] === undefined ? [] : [bound[286]]), ...(bound[287] === undefined ? [] : [bound[287]]), ...(bound[288] === undefined ? [] : [bound[288]]), ...(bound[289] === undefined ? [] : [bound[289]]), ...(bound[290] === undefined ? [] : [bound[290]]), ...(bound[291] === undefined ? [] : [bound[291]]), ...(bound[292] === undefined ? [] : [bound[292]]), ...(bound[293] === undefined ? [] : [bound[293]]), ...(bound[294] === undefined ? [] : [bound[294]]), ...(bound[295] === undefined ? [] : [bound[295]]), ...(bound[296] === undefined ? [] : [bound[296]]), ...(bound[297] === undefined ? [] : [bound[297]]), ...(bound[298] === undefined ? [] : [bound[298]]), ...(bound[299] === undefined ? [] : [bound[299]]), ...(bound[300] === undefined ? [] : [bound[300]]), ...(bound[301] === undefined ? [] : [bound[301]]), ...(bound[302] === undefined ? [] : [bound[302]]), ...(bound[303] === undefined ? [] : [bound[303]]), ...(bound[304] === undefined ? [] : [bound[304]]), ...(bound[305] === undefined ? [] : [bound[305]]), ...(bound[306] === undefined ? [] : [bound[306]]), ...(bound[307] === undefined ? [] : [bound[307]]), ...(bound[308] === undefined ? [] : [bound[308]]), ...(bound[309] === undefined ? [] : [bound[309]]), ...(bound[310] === undefined ? [] : [bound[310]]), ...(bound[311] === undefined ? [] : [bound[311]]), ...(bound[312] === undefined ? [] : [bound[312]]), ...(bound[313] === undefined ? [] : [bound[313]]), ...(bound[314] === undefined ? [] : [bound[314]]), ...(bound[315] === undefined ? [] : [bound[315]]), ...(bound[316] === undefined ? [] : [bound[316]]), ...(bound[317] === undefined ? [] : [bound[317]]), ...(bound[318] === undefined ? [] : [bound[318]]), ...(bound[319] === undefined ? [] : [bound[319]]), ...(bound[320] === undefined ? [] : [bound[320]]), ...(bound[321] === undefined ? [] : [bound[321]]), ...(bound[322] === undefined ? [] : [bound[322]]), ...(bound[323] === undefined ? [] : [bound[323]]), ...(bound[324] === undefined ? [] : [bound[324]]), ...(bound[325] === undefined ? [] : [bound[325]]), ...(bound[326] === undefined ? [] : [bound[326]]), ...(bound[327] === undefined ? [] : [bound[327]]), ...(bound[328] === undefined ? [] : [bound[328]]), ...(bound[329] === undefined ? [] : [bound[329]]), ...(bound[330] === undefined ? [] : [bound[330]]), ...(bound[331] === undefined ? [] : [bound[331]]), ...(bound[332] === undefined ? [] : [bound[332]]), ...(bound[333] === undefined ? [] : [bound[333]]), ...(bound[334] === undefined ? [] : [bound[334]]), ...(bound[335] === undefined ? [] : [bound[335]]), ...(bound[336] === undefined ? [] : [bound[336]]), ...(bound[337] === undefined ? [] : [bound[337]]), ...(bound[338] === undefined ? [] : [bound[338]]), ...(bound[339] === undefined ? [] : [bound[339]]), ...(bound[340] === undefined ? [] : [bound[340]]), ...(bound[341] === undefined ? [] : [bound[341]]), ...(bound[342] === undefined ? [] : [bound[342]]), ...(bound[343] === undefined ? [] : [bound[343]]), ...(bound[344] === undefined ? [] : [bound[344]]), ...(bound[345] === undefined ? [] : [bound[345]]), ...(bound[346] === undefined ? [] : [bound[346]]), ...(bound[347] === undefined ? [] : [bound[347]]), ...(bound[348] === undefined ? [] : [bound[348]]), ...(bound[349] === undefined ? [] : [bound[349]]), ...(bound[350] === undefined ? [] : [bound[350]]), ...(bound[351] === undefined ? [] : [bound[351]]), ...(bound[352] === undefined ? [] : [bound[352]]), ...(bound[353] === undefined ? [] : [bound[353]]), ...(bound[354] === undefined ? [] : [bound[354]]), ...(bound[355] === undefined ? [] : [bound[355]]), ...(bound[356] === undefined ? [] : [bound[356]]), ...(bound[357] === undefined ? [] : [bound[357]]), ...(bound[358] === undefined ? [] : [bound[358]]), ...(bound[359] === undefined ? [] : [bound[359]]), ...(bound[360] === undefined ? [] : [bound[360]]), ...(bound[361] === undefined ? [] : [bound[361]]), ...(bound[362] === undefined ? [] : [bound[362]]), ...(bound[363] === undefined ? [] : [bound[363]]), ...(bound[364] === undefined ? [] : [bound[364]]), ...(bound[365] === undefined ? [] : [bound[365]]), ...(bound[366] === undefined ? [] : [bound[366]]), ...(bound[367] === undefined ? [] : [bound[367]]), ...(bound[368] === undefined ? [] : [bound[368]]), ...(bound[369] === undefined ? [] : [bound[369]]), ...(bound[370] === undefined ? [] : [bound[370]]), ...(bound[371] === undefined ? [] : [bound[371]]), ...(bound[372] === undefined ? [] : [bound[372]]), ...(bound[373] === undefined ? [] : [bound[373]]), ...(bound[374] === undefined ? [] : [bound[374]]), ...(bound[375] === undefined ? [] : [bound[375]]), ...(bound[376] === undefined ? [] : [bound[376]]), ...(bound[377] === undefined ? [] : [bound[377]]), ...(bound[378] === undefined ? [] : [bound[378]]), ...(bound[379] === undefined ? [] : [bound[379]]), ...(bound[380] === undefined ? [] : [bound[380]]), ...(bound[381] === undefined ? [] : [bound[381]]), ...(bound[382] === undefined ? [] : [bound[382]]), ...(bound[383] === undefined ? [] : [bound[383]]), ...(bound[384] === undefined ? [] : [bound[384]]), ...(bound[385] === undefined ? [] : [bound[385]]), ...(bound[386] === undefined ? [] : [bound[386]]), ...(bound[387] === undefined ? [] : [bound[387]]), ...(bound[388] === undefined ? [] : [bound[388]]), ...(bound[389] === undefined ? [] : [bound[389]]), ...(bound[390] === undefined ? [] : [bound[390]]), ...(bound[391] === undefined ? [] : [bound[391]]), ...(bound[392] === undefined ? [] : [bound[392]]), ...(bound[393] === undefined ? [] : [bound[393]]), ...(bound[394] === undefined ? [] : [bound[394]]), ...(bound[395] === undefined ? [] : [bound[395]]), ...(bound[396] === undefined ? [] : [bound[396]]), ...(bound[397] === undefined ? [] : [bound[397]]), ...(bound[398] === undefined ? [] : [bound[398]]), ...(bound[399] === undefined ? [] : [bound[399]]), ...(bound[400] === undefined ? [] : [bound[400]]), ...(bound[401] === undefined ? [] : [bound[401]]), ...(bound[402] === undefined ? [] : [bound[402]]), ...(bound[403] === undefined ? [] : [bound[403]]), ...(bound[404] === undefined ? [] : [bound[404]]), ...(bound[405] === undefined ? [] : [bound[405]]), ...(bound[406] === undefined ? [] : [bound[406]]), ...(bound[407] === undefined ? [] : [bound[407]]), ...(bound[408] === undefined ? [] : [bound[408]]), ...(bound[409] === undefined ? [] : [bound[409]]), ...(bound[410] === undefined ? [] : [bound[410]]), ...(bound[411] === undefined ? [] : [bound[411]]), ...(bound[412] === undefined ? [] : [bound[412]]), ...(bound[413] === undefined ? [] : [bound[413]]), ...(bound[414] === undefined ? [] : [bound[414]]), ...(bound[415] === undefined ? [] : [bound[415]]), ...(bound[416] === undefined ? [] : [bound[416]]), ...(bound[417] === undefined ? [] : [bound[417]]), ...(bound[418] === undefined ? [] : [bound[418]]), ...(bound[419] === undefined ? [] : [bound[419]]), ...(bound[420] === undefined ? [] : [bound[420]]), ...(bound[421] === undefined ? [] : [bound[421]]), ...(bound[422] === undefined ? [] : [bound[422]]), ...(bound[423] === undefined ? [] : [bound[423]]), ...(bound[424] === undefined ? [] : [bound[424]]), ...(bound[425] === undefined ? [] : [bound[425]]), ...(bound[426] === undefined ? [] : [bound[426]]), ...(bound[427] === undefined ? [] : [bound[427]]), ...(bound[428] === undefined ? [] : [bound[428]]), ...(bound[429] === undefined ? [] : [bound[429]]), ...(bound[430] === undefined ? [] : [bound[430]]), ...(bound[431] === undefined ? [] : [bound[431]]), ...(bound[432] === undefined ? [] : [bound[432]]), ...(bound[433] === undefined ? [] : [bound[433]]), ...(bound[434] === undefined ? [] : [bound[434]]), ...(bound[435] === undefined ? [] : [bound[435]]), ...(bound[436] === undefined ? [] : [bound[436]]), ...(bound[437] === undefined ? [] : [bound[437]]), ...(bound[438] === undefined ? [] : [bound[438]]), ...(bound[439] === undefined ? [] : [bound[439]]), ...(bound[440] === undefined ? [] : [bound[440]]), ...(bound[441] === undefined ? [] : [bound[441]]), ...(bound[442] === undefined ? [] : [bound[442]]), ...(bound[443] === undefined ? [] : [bound[443]]), ...(bound[444] === undefined ? [] : [bound[444]]), ...(bound[445] === undefined ? [] : [bound[445]]), ...(bound[446] === undefined ? [] : [bound[446]]), ...(bound[447] === undefined ? [] : [bound[447]]), ...(bound[448] === undefined ? [] : [bound[448]]), ...(bound[449] === undefined ? [] : [bound[449]]), ...(bound[450] === undefined ? [] : [bound[450]]), ...(bound[451] === undefined ? [] : [bound[451]]), ...(bound[452] === undefined ? [] : [bound[452]]), ...(bound[453] === undefined ? [] : [bound[453]]), ...(bound[454] === undefined ? [] : [bound[454]]), ...(bound[455] === undefined ? [] : [bound[455]]), ...(bound[456] === undefined ? [] : [bound[456]]), ...(bound[457] === undefined ? [] : [bound[457]]), ...(bound[458] === undefined ? [] : [bound[458]]), ...(bound[459] === undefined ? [] : [bound[459]]), ...(bound[460] === undefined ? [] : [bound[460]]), ...(bound[461] === undefined ? [] : [bound[461]]), ...(bound[462] === undefined ? [] : [bound[462]]), ...(bound[463] === undefined ? [] : [bound[463]]), ...(bound[464] === undefined ? [] : [bound[464]]), ...(bound[465] === undefined ? [] : [bound[465]]), ...(bound[466] === undefined ? [] : [bound[466]]), ...(bound[467] === undefined ? [] : [bound[467]]), ...(bound[468] === undefined ? [] : [bound[468]]), ...(bound[469] === undefined ? [] : [bound[469]]), ...(bound[470] === undefined ? [] : [bound[470]]), ...(bound[471] === undefined ? [] : [bound[471]]), ...(bound[472] === undefined ? [] : [bound[472]]), ...(bound[473] === undefined ? [] : [bound[473]]), ...(bound[474] === undefined ? [] : [bound[474]])].join('.');
}

/**
 * @typedef {(binary: string, version: string, path: string[]) =>
 *   Promise<{ exitCode: number, stdout: string, stderr: string }>} RunHelp
 *   Runs `<binary> <path...> --help` at that version.
 */

/**
 * The lowest client version a client plugin's sending skill says it supports.
 *
 * @param {string} root the repository root
 * @param {keyof typeof CLIENTS} plugin
 * @returns {string}
 */
export function lowestSupportedVersion(root, plugin) {
  const { sendingSkill, rangeKey } = CLIENTS[plugin];
  const skillFile = join(root, 'plugins', plugin, 'skills', sendingSkill, 'SKILL.md');
  return lowestVersion(readFileSync(skillFile, 'utf8'), rangeKey);
}

/**
 * Every problem with the commands the skills under `root/plugins` name, one line each.
 * No problems means the check passes.
 *
 * @param {string} root
 * @param {RunHelp} runHelp
 * @returns {Promise<string[]>}
 */
export async function checkRepo(root, runHelp) {
  const problems = [];
  for (const plugin of readdirSync(join(root, 'plugins')).sort()) {
    const files = skillFiles(root, plugin).map((path) => ({
      path,
      text: readFileSync(join(root, path), 'utf8'),
    }));
    for (const [owner, client] of Object.entries(CLIENTS)) {
      const named = files.flatMap(({ path, text }) =>
        namedCommands(text, client.binary).map((command) => ({ path, command })),
      );
      const flags = files.flatMap(({ path, text }) =>
        namedFlags(text, client.binary).map((named) => ({ path, ...named })),
      );
      if (owner === plugin) {
        if (named.length === 0) continue;
        const version = lowestSupportedVersion(root, plugin);
        problems.push(...(await checkCommands(client.binary, version, named, flags, runHelp)));
      } else {
        for (const { path, command } of named) {
          problems.push(
            `${path}: names \`${[client.binary, ...command].join(' ')}\`, but only ${owner} skills` +
              ` may name \`${client.binary}\` commands`,
          );
        }
      }
    }
  }
  return problems;
}

/**
 * The named commands that `binary` at `version` lacks, and the flags those commands lack.
 *
 * A command exists when `--help` on it exits 0 and each of its words is named by its own help
 * wherever the command before it lists subcommands. A client that answers `--help` on an
 * unknown subcommand with its parent's help, exiting 0 (toon-client 5.0 does for
 * `channel <anything>`), has not shown that subcommand. Under a command that lists none, the
 * next word is an argument (`toon add echo`), and so is every word after it.
 *
 * A flag exists when the command's help, or the binary's own help for global options, names it.
 *
 * @param {string} binary
 * @param {string} version
 * @param {{ path: string, command: string[] }[]} named
 * @param {{ path: string, command: string[], flag: string }[]} flags
 * @param {RunHelp} runHelp
 */
async function checkCommands(binary, version, named, flags, runHelp) {
  /** @param {string[]} command */
  const commandLine = (command) => [binary, ...command].join(' ');
  const help = new Map();
  /** @param {string[]} command */
  const helpFor = async (command) => {
    const line = commandLine(command);
    if (!help.has(line)) help.set(line, await runHelp(binary, version, command));
    return help.get(line);
  };
  const problems = [];
  const reported = new Set();
  for (const { path, command } of named) {
    const line = commandLine(command);
    const { exitCode, stderr } = await helpFor(command);
    if (exitCode !== 0) {
      reported.add(line);
      problems.push(
        `${path}: \`${line}\` is not a command of ${binary} ${version}` +
          ` (\`${line} --help\` exited ${exitCode}): ${stderr.trim().split('\n')[0]}`,
      );
      continue;
    }
    for (let i = 0; i < command.length; i++) {
      const parent = command.slice(0, i);
      if (!listsSubcommands((await helpFor(parent)).stdout, commandLine(parent))) break;
      const own = command.slice(0, i + 1);
      if (namesWord((await helpFor(own)).stdout, command[i])) continue;
      reported.add(line);
      problems.push(
        `${path}: \`${line}\` is not a command of ${binary} ${version}` +
          ` (\`${commandLine(own)} --help\` does not name \`${command[i]}\`)`,
      );
      break;
    }
  }
  for (const { path, command, flag } of flags) {
    const line = commandLine(command);
    if (reported.has(line)) continue;
    if (namesWord((await helpFor(command)).stdout, flag)) continue;
    if (command.length > 0 && namesWord((await helpFor([])).stdout, flag)) continue;
    const consulted =
      command.length > 0 ? `neither \`${line} --help\` nor \`${binary} --help\` names it` : `\`${binary} --help\` does not name it`;
    problems.push(`${path}: \`${line} ${flag}\` is not a flag of ${binary} ${version} (${consulted})`);
  }
  return problems;
}

/**
 * Whether `help`, the help of `commandLine`, lists subcommands: a clap `Commands:` section, or
 * a usage line offering a choice of words after the command (`channel open|close|status`).
 *
 * @param {string} help
 * @param {string} commandLine
 */
function listsSubcommands(help, commandLine) {
  if (/^Commands:/m.test(help)) return true;
  return new RegExp(`${escapeRegExp(commandLine)} [a-z-]+(?: <[^>]+>)?\\|[a-z-]+`).test(help);
}

/**
 * Whether `help` names `word` as a whole word: not as part of a longer command or flag.
 *
 * @param {string} help
 * @param {string} word
 */
function namesWord(help, word) {
  return new RegExp(`(^|[^\\w-])${escapeRegExp(word)}(?![\\w-])`).test(help);
}

/** @param {string} text `text` as a regular expression that matches it literally. */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Every Markdown file of every skill in a plugin, relative to the repository root: each
 * `SKILL.md` and the references beside it.
 *
 * @param {string} root
 * @param {string} plugin
 * @returns {string[]}
 */
function skillFiles(root, plugin) {
  const skills = join('plugins', plugin, 'skills');
  if (!existsSync(join(root, skills))) return [];
  return readdirSync(join(root, skills), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const dir = join(skills, entry.name);
      const references = existsSync(join(root, dir, 'references'))
        ? readdirSync(join(root, dir, 'references')).map((name) => join(dir, 'references', name))
        : [];
      return [join(dir, 'SKILL.md'), ...references].filter((path) => existsSync(join(root, path)));
    })
    .sort();
}

/**
 * The release asset that carries `toon` for the host this check runs on, as the
 * `<os>-<arch>` part of the asset name. `toon_cli` publishes one archive per
 * platform, so a host that downloads the Linux archive on macOS gets a binary
 * the host cannot run.
 *
 * @param {string} os the `os.platform()` value
 * @param {string} cpu the `os.arch()` value
 * @returns {string} the `<os>-<arch>` part, for example `linux-x86_64`
 */
export function releasePlatform(os = platform(), cpu = arch()) {
  const arm = cpu === 'arm64';
  if (os === 'linux') return arm ? 'linux-aarch64' : 'linux-x86_64';
  if (os === 'darwin') {
    if (!arm) {
      throw new Error(
        'toon publishes no release asset for macOS on x86_64. ' +
          'Run this check on Apple Silicon, or on Linux, where toon is published.',
      );
    }
    return 'macos-aarch64';
  }
  throw new Error(
    `toon publishes no release asset for ${os}. ` +
      'Run this check on Linux or on Apple Silicon macOS, where toon is published.',
  );
}

/**
 * The SHA-256 this repository pins for a toon_cli release archive. Throws when there is
 * none, so an unpinned archive is never downloaded and run.
 *
 * @param {{ toon?: Record<string, Record<string, string>> }} pins the parsed client-pins.json
 * @param {string} version
 * @param {string} asset the archive's file name
 * @returns {string}
 */
export function pinnedSha256(pins, version, asset) {
  const sha256 = pins.toon?.[version]?.[asset];
  if (sha256 === undefined) {
    throw new Error(
      `checks/client-pins.json has no SHA-256 for ${asset}. Add the digest GitHub reports for` +
        ` that asset of toon_cli v${version} (see the top of checks/skill-commands.mjs).`,
    );
  }
  if (!/^[0-9a-f]{64}$/.test(sha256)) {
    throw new Error(`checks/client-pins.json: the entry for ${asset} is not a SHA-256.`);
  }
  return sha256;
}

/**
 * The directory holding the committed package.json and package-lock.json for a
 * toon-client version. Throws when there is none, or when its lockfile pins another
 * version, so toon-client is never installed from an unpinned tree.
 *
 * @param {string} checks the `checks` directory
 * @param {string} version
 * @returns {string}
 */
export function lockedClient(checks, version) {
  const dir = join(checks, 'clients', `toon-client-${version}`);
  const lockfile = join(dir, 'package-lock.json');
  if (!existsSync(lockfile) || !existsSync(join(dir, 'package.json'))) {
    throw new Error(
      `checks/clients has no lockfile for toon-client ${version}. Add` +
        ` checks/clients/toon-client-${version}/ (see the top of checks/skill-commands.mjs).`,
    );
  }
  const lock = JSON.parse(readFileSync(lockfile, 'utf8'));
  const locked = lock.packages?.['node_modules/@toon-protocol/client']?.version;
  if (locked !== version) {
    throw new Error(
      `${lockfile} pins @toon-protocol/client ${locked}, not ${version}` +
        ' (see the top of checks/skill-commands.mjs).',
    );
  }
  return dir;
}

/**
 * The whole environment a downloaded client runs with: the caller's PATH (toon-client's
 * launcher finds `node` on it) and an empty HOME. Every other variable is withheld,
 * tokens included.
 *
 * @param {string} home an empty directory
 * @param {Record<string, string | undefined>} [hostEnv]
 * @returns {Record<string, string>}
 */
export function clientEnv(home, hostEnv = process.env) {
  return { PATH: hostEnv.PATH ?? '', HOME: home };
}

/** Installs each client version once, into a temporary directory, and runs it there. */
function realBinaries() {
  const pins = JSON.parse(readFileSync(join(CHECKS, 'client-pins.json'), 'utf8'));
  /** @type {Map<string, string>} */
  const installed = new Map();
  /** @type {(binary: string, version: string) => string} */
  const install = (binary, version) => {
    const dir = mkdtempSync(join(tmpdir(), `${binary}-${version}-`));
    if (binary === 'toon') {
      const target = `toon-v${version}-${releasePlatform()}`;
      const url = `https://github.com/toon-protocol/toon_cli/releases/download/v${version}/${target}.tar.gz`;
      const tarball = join(dir, `${target}.tar.gz`);
      // The expected hash comes from this repository, not from the release being checked.
      const expected = pinnedSha256(pins, version, `${target}.tar.gz`);
      execFileSync('curl', ['-fsSL', '-o', tarball, url]);
      const actual = createHash('sha256').update(readFileSync(tarball)).digest('hex');
      if (actual !== expected) throw new Error(`${url} has SHA-256 ${actual}, not the pinned ${expected}.`);
      execFileSync('tar', ['xzf', tarball, '-C', dir]);
      return join(dir, target, 'toon');
    }
    if (binary === 'toon-client') {
      // `npm ci` installs exactly the committed lockfile and fails on any integrity mismatch.
      // --ignore-scripts: the gate runs `--help`, so no package needs to run code at install time.
      const locked = lockedClient(CHECKS, version);
      for (const file of ['package.json', 'package-lock.json']) copyFileSync(join(locked, file), join(dir, file));
      // npm itself keeps the caller's environment (~/.npmrc, npm_config_*) on purpose: it only
      // downloads, and with --ignore-scripts no package code runs. Only the client runs bare.
      execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], {
        cwd: dir,
        stdio: ['ignore', 'ignore', 'inherit'],
      });
      return join(dir, 'node_modules', '.bin', 'toon-client');
    }
    throw new Error(`No way to install ${binary}.`);
  };
  /** @type {RunHelp} */
  return async (binary, version, path) => {
    const key = `${binary}@${version}`;
    let command = installed.get(key);
    if (command === undefined) {
      console.error(`Installing ${key}...`);
      command = install(binary, version);
      installed.set(key, command);
    }
    // A fresh, empty HOME for every run, removed afterwards, so nothing one run writes reaches the next.
    const home = mkdtempSync(join(tmpdir(), 'skill-commands-home-'));
    try {
      const run = spawnSync(command, [...path, '--help'], { encoding: 'utf8', env: clientEnv(home) });
      if (run.error) throw run.error;
      return { exitCode: run.status ?? 1, stdout: run.stdout, stderr: run.stderr };
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = await checkRepo(process.cwd(), realBinaries());
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) {
    console.error(`\n${problems.length} command(s) or flag(s) in the skills fail the check.`);
    process.exit(1);
  }
  console.error('Every command and flag the skills name exists in its client\'s lowest supported version.');
}
