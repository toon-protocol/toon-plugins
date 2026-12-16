// Fails when a marketplace entry cannot be installed under the name it lists.
//
// Nothing else in CI reads `.claude-plugin/marketplace.json` or a plugin's
// `plugin.json`, so renaming a plugin in one file but not the other, pointing
// an entry at a directory that no longer exists, or adding a plugin directory
// without listing it all passed CI and only failed for whoever tried to
// install it. Claude Code's marketplace rules are that the entry `name` and
// the `name` in the plugin's own `plugin.json` stay the same (the entry name
// is the install id, the manifest name prefixes the plugin's skills), and a
// relative `source` is resolved from the marketplace root, the directory
// holding `.claude-plugin/`.
//
// Remote sources are not fetched here, so only their shape is checked: a
// `github` source must name an `owner/repo`, and a `sha` pin must be a full
// commit SHA. A local source must exist, and every directory under `plugins/`
// that carries a `plugin.json` must be listed, so a new plugin cannot land
// unlisted and uninstallable.
//
// Run from the repository root: `node checks/plugin-manifests.mjs`.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The parsed JSON at `path`, or undefined after recording why it is not. */
function readJson(path, label, problems) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    problems.push(`${label}: not valid JSON (${error.message})`);
    return undefined;
  }
}

/**
 * Every problem with the marketplace entries under `root`, one line each.
 * No problems means every listed plugin can be installed under its name.
 *
 * @param {string} root the repository root
 * @returns {string[]}
 */
export function pluginManifestProblems(root) {
  const marketplacePath = join(root, '.claude-plugin', 'marketplace.json');
  if (!existsSync(marketplacePath)) {
    return ['.claude-plugin/marketplace.json: missing, so no plugin here can be installed'];
  }

  const problems = [];
  const marketplace = readJson(marketplacePath, '.claude-plugin/marketplace.json', problems);
  if (marketplace === undefined) return problems;
  if (!Array.isArray(marketplace.plugins)) {
    return ['.claude-plugin/marketplace.json: `plugins` is not an array of entries'];
  }

  const seen = new Set();
  const listed = new Set();
  for (const entry of marketplace.plugins) {
    const name = entry?.name;
    if (typeof name !== 'string' || name === '') {
      problems.push('.claude-plugin/marketplace.json: an entry has no `name`');
      continue;
    }
    if (seen.has(name)) {
      problems.push(`.claude-plugin/marketplace.json: \`${name}\` is listed more than once`);
    }
    seen.add(name);

    const source = entry.source;
    if (typeof source === 'string') {
      if (source.split('/').includes('..')) {
        problems.push(
          `.claude-plugin/marketplace.json: \`${name}\` has source \`${source}\`, ` +
            'which climbs out of the marketplace root',
        );
        continue;
      }
      listed.add(source.replace(/^\.\//, '').replace(/\/$/, ''));
      const dir = join(root, source);
      if (!existsSync(dir) || !statSync(dir).isDirectory()) {
        problems.push(
          `.claude-plugin/marketplace.json: \`${name}\` has source \`${source}\`, ` +
            'which is not a directory in this repository',
        );
        continue;
      }
      const manifestPath = join(dir, '.claude-plugin', 'plugin.json');
      if (!existsSync(manifestPath)) continue; // A manifest is optional; the entry names it.
      const label = `${source.replace(/^\.\//, '')}/.claude-plugin/plugin.json`;
      const manifest = readJson(manifestPath, label, problems);
      if (manifest !== undefined && manifest.name !== name) {
        problems.push(
          `${label}: names the plugin \`${manifest.name}\`, but the marketplace ` +
            `lists it as \`${name}\`, so it cannot be installed under both names`,
        );
      }
    } else if (source !== null && typeof source === 'object' && source.source === 'github') {
      if (!/^[^/\s]+\/[^/\s]+$/.test(source.repo ?? '')) {
        problems.push(
          `.claude-plugin/marketplace.json: \`${name}\` has a github source ` +
            `whose repo \`${source.repo}\` is not \`owner/repo\``,
        );
      }
      if (source.sha !== undefined && !/^[0-9a-f]{40}$/i.test(source.sha)) {
        problems.push(
          `.claude-plugin/marketplace.json: \`${name}\` is pinned to \`${source.sha}\`, ` +
            'which is not a full commit SHA',
        );
      }
    } else if (source === undefined) {
      problems.push(`.claude-plugin/marketplace.json: \`${name}\` has no \`source\``);
    }
    // Any other remote source shape is left to Claude Code to judge.
  }

  const pluginsDir = join(root, 'plugins');
  if (existsSync(pluginsDir)) {
    for (const entry of readdirSync(pluginsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (!existsSync(join(pluginsDir, entry.name, '.claude-plugin', 'plugin.json'))) continue;
      if (!listed.has(`plugins/${entry.name}`)) {
        problems.push(
          `plugins/${entry.name}: carries a plugin.json but no marketplace entry ` +
            'lists it, so it cannot be installed',
        );
      }
    }
  }

  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = pluginManifestProblems(process.cwd());
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) {
    const noun = problems.length === 1 ? 'entry' : 'entries';
    console.error(`\n${problems.length} marketplace ${noun} cannot be installed as listed.`);
    process.exit(1);
  }
  console.error('Every marketplace entry names a plugin that exists under that name.');
}
