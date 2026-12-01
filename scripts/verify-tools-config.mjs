/**
 * Regression check for the `tools` setting (all | core | off).
 *
 * The panel talks to `/svn/api/*`, which is completely independent of the
 * agent-tool registrations, so the setting must only change how many `svn_*`
 * tools the plugin registers:
 *   - `all`  → every tool (33 today);
 *   - `core` → the panel's core workflow (10 tools: status/info/diff/log/
 *              blame/cat/add/revert/update/commit) — the documented default;
 *   - `off`  → none, while the HTTP route still registers.
 *
 * Usage:  node scripts/verify-tools-config.mjs
 * Exit code 0 = all checks passed.
 */
import { apply } from '../lib/index.js';

/** Register the plugin against a fake ctx and return the tool names it added. */
function registerWith(entryConfig) {
  const names = [];
  let route = null;
  apply({
    tools: { register(def) { names.push(def.name); } },
    webServer: { register(o) { route = o; } },
    sessions: { get: () => ({ header: { cwd: process.cwd() } }) },
    agents: {},
    llm: {},
    effect(fn) { return fn(); },
    // No settings service: the entry config is the whole source (0.2.x shape).
    inject() { return { dispose: () => {} }; },
    get() { return undefined; },
  }, entryConfig);
  return { names, route };
}

const CORE = [
  'svn_status', 'svn_info', 'svn_diff', 'svn_log', 'svn_blame',
  'svn_cat', 'svn_add', 'svn_revert', 'svn_update', 'svn_commit',
];

let failures = 0;
function check(cond, label, detail) {
  if (cond) console.log('  ok  ' + label);
  else { failures++; console.error('  FAIL ' + label + (detail === undefined ? '' : ' — ' + detail)); }
}

const all = registerWith({ tools: 'all' });
await new Promise((r) => setTimeout(r, 300));

check(all.names.length === 33, 'tools: all registers every tool', String(all.names.length));
check(all.names.includes('svn_relocate') && all.names.includes('svn_changelist'),
  'tools: all includes the extended tools');

const core = registerWith({ tools: 'core' });
await new Promise((r) => setTimeout(r, 300));
check(core.names.length === CORE.length, 'tools: core registers exactly the core set', String(core.names.length));
check(CORE.every((n) => core.names.includes(n)), 'tools: core contains every core tool');
check(!core.names.includes('svn_relocate') && !core.names.includes('svn_mergeinfo'),
  'tools: core leaves the extended tools out', core.names.filter((n) => !CORE.includes(n)).join(','));
check(core.route && typeof core.route.handler === 'function',
  'tools: core still registers the /svn/api route');

const off = registerWith({ tools: 'off' });
await new Promise((r) => setTimeout(r, 300));
check(off.names.length === 0, 'tools: off registers no agent tools', String(off.names.length));
check(off.route && typeof off.route.handler === 'function',
  'tools: off still registers the /svn/api route');

// No explicit setting: the documented default is `core`.
const fallback = registerWith({});
await new Promise((r) => setTimeout(r, 300));
check(fallback.names.length === CORE.length, 'an unset tools setting defaults to core', String(fallback.names.length));

if (failures > 0) {
  console.error(`\n${failures} CHECK(S) FAILED`);
  process.exit(1);
}
console.log('\nALL TOOLS-CONFIG CHECKS PASSED');
