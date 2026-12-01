/**
 * Regression check for the changed-file tree list (M5).
 *
 * Part A pins the pure helpers (no DOM): path rebasing, directory grouping,
 * directory-first alphabetical order, aggregated counts, and the collapse
 * flattening.
 * Part B static-renders `ChangesView` in the three supported shapes — tree
 * (default), tree with a collapsed directory, flat — plus the multi-working-
 * copy grouping and the empty state, and checks the settings default/schema.
 *
 * Usage:  node scripts/verify-changes-tree.mjs
 * Exit code 0 = all checks passed.
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
let React;
let renderToStaticMarkup;
const candidates = [
  path.resolve(here, '../../../node_modules'),
  path.resolve(here, '..'),
];
let lastError;
for (const root of candidates) {
  try {
    const req = createRequire(path.join(root, 'noop.js'));
    React = req('react');
    renderToStaticMarkup = req('react-dom/server').renderToStaticMarkup;
    break;
  } catch (error) {
    lastError = error;
  }
}
if (!React || !renderToStaticMarkup) {
  console.error('react/react-dom/server not resolvable — run with NODE_PATH=<dsh>/node_modules');
  console.error(lastError && lastError.message);
  process.exit(2);
}

const store = new Map();
globalThis.window = {
  __ModuleLoader__: null,
  __dshSvnToolsSSR: true,
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  },
  alert() {},
  confirm: () => true,
  addEventListener() {},
  removeEventListener() {},
  setTimeout,
  clearTimeout,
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
const requireFrom = (id) => (id === 'react' ? React : createRequire(path.join(candidates[0], 'noop.js'))(id));
bundled.factory(requireFrom);
const seam = globalThis.window.__dshSvnToolsTest;
if (!seam || typeof seam.buildChangeTree !== 'function' || typeof seam.ChangesView !== 'function') {
  console.error('lib/client.js does not expose the tree helpers on its test seam');
  process.exit(2);
}

const h = (type, props) => React.createElement(type, props);
let failures = 0;
function check(cond, label, detail) {
  if (cond) console.log('  ok  ' + label);
  else { failures++; console.error('  FAIL ' + label + (detail === undefined ? '' : ' — ' + detail)); }
}
const count = (html, needle) => html.split(needle).length - 1;

// ------------------------------------------------------------ A) helpers
console.log('path rebasing');
check(seam.relToRoot('/wc/src/a.js', '/wc') === 'src/a.js', 'a path inside the working copy is rebased');
check(seam.relToRoot('/wc/src/a.js', '/wc/') === 'src/a.js', 'a trailing slash on the root is tolerated');
check(seam.relToRoot('/elsewhere/a.js', '/wc') === '/elsewhere/a.js', 'a path outside the root stays absolute');
check(seam.relToRoot('/wc/a.js', null) === '/wc/a.js', 'no root means no rebasing');
check(seam.relToRoot('D:\\wc\\src\\a.js', 'D:\\wc') === 'src/a.js', 'Windows separators are normalized');
check(seam.relToRoot('D:/wc/src/a.js', 'd:\\wc') === 'src/a.js', 'Windows drive letters compare case-insensitively');
check(seam.relToRoot('E:/other/a.js', 'D:/wc') === 'E:/other/a.js', 'a path on another drive stays absolute');
check(seam.relToRoot('D:/wc', 'D:/wc') === '', 'the root itself rebases to the empty path');

console.log('directory tree');
const entries = [
  { path: '/wc/src/b.js', status: 'M' },
  { path: '/wc/README.md', status: 'M' },
  { path: '/wc/src/deep/c.js', status: 'M' },
  { path: '/wc/src/a.js', status: 'A' },
];
const tree = seam.buildChangeTree(entries, '/wc');
check(tree.length === 2, 'top level has the src directory and the root file', tree.length);
check(tree[0].type === 'dir' && tree[0].name === 'src', 'directories come before files');
check(tree[0].count === 3, 'a directory counts all files below it', tree[0].count);
check(tree[0].key === 'src', 'a top-level directory key is just its name');
check(tree[0].children[0].type === 'dir' && tree[0].children[0].key === 'src/deep', 'nested keys concatenate their parents');
check(tree[0].children[1].name === 'a.js' && tree[0].children[2].name === 'b.js', 'files sort alphabetically after directories');
check(tree[1].type === 'file' && tree[1].name === 'README.md', 'a root-level file stays a file');

console.log('collapse flattening');
const expanded = seam.flattenChangeTree(tree, {}, 0);
check(expanded.length === 6, 'expanded rows cover directories and files', expanded.length);
check(expanded[0].kind === 'dir' && expanded[0].depth === 0, 'the root directory is depth 0');
check(expanded[1].kind === 'dir' && expanded[1].depth === 1, 'a nested directory is one level deeper');
check(expanded[2].kind === 'file' && expanded[2].depth === 2, 'a file inside it is two levels deep');
const collapsed = seam.flattenChangeTree(tree, { src: true }, 0);
check(collapsed.length === 2, 'a collapsed directory hides its subtree', collapsed.length);
check(collapsed[0].closed === true, 'the collapsed row is flagged closed');
check(collapsed[1].kind === 'file' && collapsed[1].entry.path === '/wc/README.md', 'siblings of the collapsed directory stay');
const deepCollapsed = seam.flattenChangeTree(tree, { 'src/deep': true }, 0);
check(deepCollapsed.length === 5, 'collapsing only the inner directory keeps its siblings');

console.log('layout setting');
check(seam.listStyleOf(undefined) === 'tree', 'the default layout is a tree');
check(seam.listStyleOf({ listStyle: 'flat' }) === 'flat', 'flat is honoured');
check(seam.listStyleOf({ listStyle: 'nope' }) === 'tree', 'an unknown layout falls back to tree');
check(seam.SETTINGS_DEFAULTS.listStyle === 'tree', 'the client mirrors the tree default');
check(/listStyle: z\.union\(\['tree', 'flat'\]\)/.test(readFileSync(path.join(here, '../lib/index.js'), 'utf8')),
  'the host schema accepts tree|flat');
check(/listStyle: 'tree'/.test(readFileSync(path.join(here, '../lib/index.js'), 'utf8')),
  'the host defaults to tree');

// ------------------------------------------------------- B) ChangesView
console.log('ChangesView');
const base = {
  rawEntries: entries, rawCount: entries.length, summary: { M: 2, A: 1 }, busy: false, failed: null, loaded: true,
  activeWc: '/wc', grouped: false,
  onDiff() {}, onToggle() {}, onGroupCheck() {}, onAdd() {}, onRevert() {}, onDelete() {},
  onBlame() {}, onResolve() {}, onIgnore() {}, onBatchDelete() {}, onBatchRevert() {},
  onChangelist() {}, writesOff: false, writeHint: '',
};
const render = (props) => renderToStaticMarkup(h(seam.ChangesView, Object.assign({ entries, sel: {} }, base, props)));

const treeHtml = render({});
check(treeHtml.includes('dsh-svn-dirrow'), 'the default layout renders directory rows');
check(treeHtml.includes('▾'), 'an expanded directory shows the open chevron');
check(/dsh-svn-dirname">src</.test(treeHtml), 'the directory name is shown');
check(/dsh-svn-dircount">3</.test(treeHtml), 'the directory shows its file count');
check(treeHtml.includes('>a.js<') && treeHtml.includes('>b.js<'), 'tree rows label files by name');
check(!treeHtml.includes('>/wc/src/a.js<'), 'tree rows do not repeat the full path');
check(treeHtml.includes('title="/wc/src/a.js'), 'the full path stays in the tooltip');
check(treeHtml.includes('padding-left:34px'), 'a depth-2 file is indented 34px', (treeHtml.match(/padding-left:\d+px/g) || []).join(' '));
check(treeHtml.includes('dsh-svn-badge A'), 'the status badge survives the tree layout');
check(treeHtml.includes('dsh-svn-check'), 'the checkbox survives the tree layout');
check(treeHtml.includes('变更列表'), 'the changelist entry point survives the tree layout');

const collapsedHtml = render({ collapsedDirs: { src: true } });
check(collapsedHtml.includes('▸'), 'a collapsed directory shows the closed chevron');
check(!collapsedHtml.includes('>a.js<'), 'a collapsed directory hides its files');
check(collapsedHtml.includes('>README.md<'), 'a root-level file is still listed');
check(collapsedHtml.includes('dsh-svn-dirrow closed'), 'the collapsed row is marked closed');

const flatHtml = render({ listStyle: 'flat' });
check(!flatHtml.includes('dsh-svn-dirrow'), 'flat layout has no directory rows');
check(flatHtml.includes('>/wc/src/a.js<'), 'flat layout shows the full path');
check(flatHtml.includes('>/wc/README.md<'), 'flat layout shows every path');

const multiWc = [
  { path: '/one/src/a.js', status: 'M', _wc: '/one', _wcLabel: 'one' },
  { path: '/two/src/b.js', status: 'M', _wc: '/two', _wcLabel: 'two' },
];
const groupedHtml = renderToStaticMarkup(h(seam.ChangesView, Object.assign({}, base, {
  entries: multiWc, rawEntries: multiWc, sel: {}, grouped: true, activeWc: null,
})));
check(count(groupedHtml, 'dsh-svn-wcgroup') === 2, 'each working copy gets its own header', count(groupedHtml, 'dsh-svn-wcgroup'));
check(count(groupedHtml, 'dsh-svn-dirrow') === 2, 'each working copy gets its own tree');
check(groupedHtml.includes('data-dir="/one::src"') && groupedHtml.includes('data-dir="/two::src"'),
  'identical relative directories get per-working-copy keys');
const groupedCollapsed = renderToStaticMarkup(h(seam.ChangesView, Object.assign({}, base, {
  entries: multiWc, rawEntries: multiWc, sel: {}, grouped: true, activeWc: null,
  collapsedDirs: { '/one::src': true },
})));
check(!groupedCollapsed.includes('>a.js<'), 'collapsing one group hides only its files');
check(groupedCollapsed.includes('>b.js<'), 'the other group stays expanded');
check(/dsh-svn-dirrow closed" data-dir="\/one::src"/.test(groupedCollapsed), 'only the collapsed group is flagged closed');
check(groupedCollapsed.includes('title="/two/src/b.js'), 'the expanded group keeps its file paths in tooltips');

const emptyHtml = renderToStaticMarkup(h(seam.ChangesView, Object.assign({}, base, { entries: [], rawEntries: [], rawCount: 0 })));
check(emptyHtml.includes('工作副本干净，没有变更'), 'an empty list keeps its clean message');
check(emptyHtml.includes('dsh-svn-empty'), 'an empty list renders the empty-state container');

if (failures > 0) {
  console.error(`\n${failures} CHECK(S) FAILED`);
  process.exit(1);
}
console.log('\nALL CHANGES-TREE CHECKS PASSED');
