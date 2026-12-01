/**
 * Regression check for the changelist surface (M3): host command + dialog.
 *
 * Part A drives the real `svn changelist` path against a throwaway local
 * repository (svnadmin), so set/list/remove are proven end to end instead of
 * being pinned to a mock:
 *   1. `set` assigns a versioned file to a named list and creates the list;
 *   2. `list` reads membership back from `svn status --xml`;
 *   3. moving a second file into the same list adds it;
 *   4. `remove` takes files out and the list disappears when empty;
 *   5. a missing name / an unversioned path are rejected, not silently ignored.
 *
 * Part B static-renders `ChangelistModal` through the client test seam:
 *   6. an empty selection explains what to do and disables the actions;
 *   7. a selection enables create/move, lists existing changelists with counts;
 *   8. read-only mode greys the actions out with a 只读 hint;
 *   9. ineligible selected files (unversioned/missing/conflict) are reported;
 *  10. the backend error is shown in the dialog;
 *  11. the changes toolbar offers the 变更列表 entry point.
 *
 * Usage:  node scripts/verify-changelist.mjs
 * Exit code 0 = all checks passed.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';

import { __test } from '../lib/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let failures = 0;
function check(cond, label, detail) {
  if (cond) console.log('  ok  ' + label);
  else { failures++; console.error('  FAIL ' + label + (detail === undefined ? '' : ' — ' + detail)); }
}
function svn(cwd, args) {
  return execFileSync('svn', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

// --------------------------------------------------------- A) host command
console.log('host: svn changelist set/list/remove against a local repository');
const tmp = mkdtempSync(path.join(os.tmpdir(), 'dsh-svn-cl-'));
const repo = path.join(tmp, 'repo');
const wc = path.join(tmp, 'wc');
try {
  execFileSync('svnadmin', ['create', repo], { stdio: 'ignore' });
  const url = 'file://' + repo.replace(/\\/g, '/');
  execFileSync('svn', ['checkout', url, wc], { stdio: 'ignore' });
  writeFileSync(path.join(wc, 'a.txt'), 'a\n');
  writeFileSync(path.join(wc, 'b.txt'), 'b\n');
  svn(wc, ['add', 'a.txt', 'b.txt']);
  svn(wc, ['commit', '-m', 'init']);

  await __test.svnChangelist(wc, { action: 'set', name: 'feat', paths: ['a.txt'] });
  let listed = await __test.svnChangelist(wc, { action: 'list' });
  const feat = (listed.changelists || []).find((c) => c.name === 'feat');
  check(!!feat, 'set creates the named changelist');
  check(!!feat && feat.paths.some((p) => /a\.txt$/.test(p)), 'list reads the assigned file back', feat && feat.paths.join(','));

  await __test.svnChangelist(wc, { action: 'set', name: 'feat', paths: ['b.txt'] });
  listed = await __test.svnChangelist(wc, { action: 'list' });
  const feat2 = (listed.changelists || []).find((c) => c.name === 'feat');
  check(!!feat2 && feat2.paths.length === 2, 'moving a second file into the same list adds it', feat2 && feat2.paths.length);

  await __test.svnChangelist(wc, { action: 'remove', paths: ['a.txt', 'b.txt'] });
  listed = await __test.svnChangelist(wc, { action: 'list' });
  check((listed.changelists || []).every((c) => c.name !== 'feat'), 'remove empties the list and it disappears');

  let rejected = false;
  try { await __test.svnChangelist(wc, { action: 'set', paths: ['a.txt'] }); } catch { rejected = true; }
  check(rejected, 'set without a name is rejected');

  writeFileSync(path.join(wc, 'unversioned.txt'), 'x\n');
  rejected = false;
  try { await __test.svnChangelist(wc, { action: 'set', name: 'nope', paths: ['unversioned.txt'] }); } catch { rejected = true; }
  check(rejected, 'an unversioned file is rejected by svn (not silently ignored)');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

// ------------------------------------------------------- B) dialog states
console.log('client: ChangelistModal states');
let React;
let renderToStaticMarkup;
const candidates = [path.resolve(here, '../../../node_modules'), path.resolve(here, '..')];
let lastError;
for (const root of candidates) {
  try {
    const req = createRequire(path.join(root, 'noop.js'));
    React = req('react');
    renderToStaticMarkup = req('react-dom/server').renderToStaticMarkup;
    break;
  } catch (error) { lastError = error; }
}
if (!React || !renderToStaticMarkup) {
  console.error('react/react-dom/server not resolvable — run with NODE_PATH=<dsh>/node_modules');
  console.error(lastError && lastError.message);
  process.exit(2);
}

const store = new Map();
globalThis.window = {
  __ModuleLoader__: null,
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  },
  alert() {}, confirm: () => true, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout,
};
globalThis.document = {
  getElementById: () => null,
  createElement: () => ({ style: {}, remove() {}, appendChild() {} }),
  head: { appendChild() {} },
  querySelector: () => null,
  querySelectorAll: () => [],
};
let bundled;
globalThis.window.__ModuleLoader__ = { load: (m) => { bundled = m; } };
const code = readFileSync(path.join(here, '../lib/client.js'), 'utf8');
new Function('require', 'module', 'exports', 'window', code)(
  (id) => (id === 'react' ? React : createRequire(path.join(candidates[0], 'noop.js'))(id)),
  { exports: {} },
  {},
  globalThis.window,
);
if (!bundled) {
  console.error('lib/client.js did not register with window.__ModuleLoader__');
  process.exit(2);
}
bundled.factory((id) => (id === 'react' ? React : createRequire(path.join(candidates[0], 'noop.js'))(id)));
const seam = globalThis.window.__dshSvnToolsTest;
if (!seam || typeof seam.ChangelistModal !== 'function') {
  console.error('lib/client.js does not expose ChangelistModal on its test seam');
  process.exit(2);
}

const h = (type, props) => React.createElement(type, props);
const renderModal = (props) => renderToStaticMarkup(h(seam.ChangelistModal, Object.assign({
  changelists: [], selected: [], totalSelected: 0, busy: false, readOnly: false, error: null,
  onMove() {}, onRemove() {}, onRefresh() {}, onCancel() {},
}, props)));

const noSelection = renderModal({ changelists: [{ name: 'feat', paths: ['/x/a.txt'] }] });
check(noSelection.includes('先在变更列表勾选文件'), 'an empty selection explains what to do');
check(noSelection.includes('disabled'), 'create/move actions start disabled');
check(noSelection.includes('feat') && noSelection.includes('1 个文件'), 'existing changelists render with their file count');

const withSelection = renderModal({
  changelists: [{ name: 'feat', paths: ['/x/a.txt', '/x/b.txt'] }, { name: 'ui', paths: [] }],
  selected: ['/x/a.txt'], totalSelected: 1,
});
check(withSelection.includes('已勾选 1 个可调整的文件'), 'a selection is summarised');
check(withSelection.includes('移入所选') && withSelection.includes('创建并移入'), 'move/create are offered');
const button = (html, label) => (html.match(new RegExp('<button[^>]*>' + label + '</button>')) || [''])[0];
check(/disabled/.test(button(withSelection, '创建并移入')), 'create stays disabled until a name is typed');
check(!/disabled/.test(button(withSelection, '移入所选')), 'moving into an existing changelist is enabled when files are selected');
check(/disabled/.test(button(noSelection, '移入所选')), 'moving into an existing changelist is disabled without a selection');

const readOnly = renderModal({ changelists: [], selected: ['/x/a.txt'], totalSelected: 1, readOnly: true });
check(readOnly.includes('只读模式'), 'read-only mode explains itself');
check(/disabled/.test(readOnly), 'read-only mode greys the actions out');

const skipped = renderModal({ changelists: [], selected: [], totalSelected: 3 });
check(skipped.includes('都不可加入变更列表'), 'only ineligible files are reported as such');

const withSkips = renderModal({ selected: ['/x/a.txt'], totalSelected: 3 });
check(withSkips.includes('另有 2 个未版本化/缺失/冲突文件'), 'eligible + skipped counts are both reported');

const withError = renderModal({ error: 'svn: E155009: a.txt is not under version control' });
check(withError.includes('E155009'), 'the backend error is shown in the dialog');
check(withError.includes('dsh-svn-tone-error'), 'the error is rendered in the error tone');

// The changes toolbar must offer the entry point.
const changesHtml = renderToStaticMarkup(h(seam.ChangesView, {
  entries: [{ path: '/x/a.txt', status: 'M' }], rawEntries: [{ path: '/x/a.txt', status: 'M' }], rawCount: 1,
  summary: { M: 1 }, sel: { '/x/a.txt': true }, busy: false, failed: null, loaded: true,
  activeWc: null, grouped: false,
  onDiff() {}, onToggle() {}, onGroupCheck() {}, onAdd() {}, onRevert() {}, onDelete() {},
  onBlame() {}, onResolve() {}, onIgnore() {}, onBatchDelete() {}, onBatchRevert() {},
  onChangelist() {}, writesOff: false, writeHint: '',
}));
check(changesHtml.includes('变更列表'), 'the changes toolbar shows the 变更列表 entry point');

// Read-only wiring: set/remove are writes, list is a read.
check(seam.WRITE_METHODS.changelist === 1, 'WRITE_METHODS marks changelist as a write');
check(seam.blockMethod('read-only', 'changelist', { action: 'set' }) !== undefined, 'read-only mode blocks changelist set');
check(seam.blockMethod('read-only', 'changelist', { action: 'remove' }) !== undefined, 'read-only mode blocks changelist remove');
check(seam.blockMethod('read-only', 'changelist', { action: 'list' }) === undefined, 'read-only mode still lists changelists');
check(seam.blockMethod('read-only', 'changelist') !== undefined, 'a changelist call without an action is treated as a write');
check(seam.blockMethod('offline', 'changelist', { action: 'list' }) === undefined, 'offline mode allows changelist list');
check(seam.blockMethod('offline', 'changelist', { action: 'set' }) === undefined, 'offline mode allows changelist set (local operation)');

// Host fence mirrors the client: the same call would otherwise work in the UI
// and be rejected by /svn/api with a stale bundle.
check(__test.apiReadOnlyBlocked('changelist', { action: 'list' }) === false, 'host allows changelist list in read-only mode');
check(__test.apiReadOnlyBlocked('changelist', { action: 'set' }) === true, 'host rejects changelist set in read-only mode');
check(__test.apiReadOnlyBlocked('commit', {}) === true, 'host still rejects other writes in read-only mode');
check(__test.unescapeXmlText('a&amp;b&lt;c&gt;&quot;q&quot;&apos;s&apos;') === 'a&b<c>"q"\'s\'', 'XML-escaped names are restored');

if (failures > 0) {
  console.error(`\n${failures} CHECK(S) FAILED`);
  process.exit(1);
}
console.log('\nALL CHANGELIST CHECKS PASSED');
