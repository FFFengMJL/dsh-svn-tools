/**
 * Regression check for the `ignore-on-commit` changelist (M7).
 *
 * A file in the `ignore-on-commit` changelist must stay out of
 * 「提交全部变更」 and the AI log scope, while still being committable when the
 * user ticks it explicitly. The panel hides that section by default and shows
 * it (with a warning label) only when 「显示 ignore-on-commit」 is checked.
 *
 * Part A pins the pure helpers (changelist bucketing, committable / explicit
 * target lists), Part B static-renders the changelist-first tree layout, and
 * Part C renders the commit form toggle plus its counters.
 *
 * Usage:  node scripts/verify-ignore-on-commit.mjs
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
if (!seam || typeof seam.buildChangelistGroups !== 'function' || typeof seam.isIgnoredForCommit !== 'function') {
  console.error('lib/client.js does not expose the ignore-on-commit helpers on its test seam');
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
console.log('ignore-on-commit detection');
check(seam.IGNORE_ON_COMMIT === 'ignore-on-commit', 'the conventional changelist name is used');
check(seam.isIgnoredForCommit({ path: '/wc/a.js', changelist: 'ignore-on-commit' }) === true, 'the exact changelist matches');
check(seam.isIgnoredForCommit({ path: '/wc/a.js', changelist: 'ignore-on-commit2' }) === false, 'a longer name does not match');
check(seam.isIgnoredForCommit({ path: '/wc/a.js' }) === false, 'an entry without a changelist does not match');
check(seam.isIgnoredForCommit(null) === false, 'a missing entry does not match');

console.log('changelist bucketing');
const mixed = [
  { path: '/wc/src/a.js', status: 'M', changelist: 'feature-x' },
  { path: '/wc/src/deep/b.js', status: 'M', changelist: 'feature-x' },
  { path: '/wc/docs/c.md', status: 'M', changelist: 'ignore-on-commit' },
  { path: '/wc/root.js', status: 'M' },
  { path: '/wc/zz.js', status: 'M', changelist: 'alpha' },
];
const groups = seam.buildChangelistGroups(mixed);
check(groups.length === 4, 'four buckets are built', groups.length);
check(groups.map((g) => g.name).join(',') === 'alpha,feature-x,ignore-on-commit,',
  'named lists sort alphabetically, ignore-on-commit before the unnamed bucket', groups.map((g) => g.name).join(','));
check(groups[2].ignored === true && groups[0].ignored === false, 'only ignore-on-commit is flagged');
check(groups[2].label === 'ignore-on-commit（暂不提交）', 'the ignored bucket carries the warning label', groups[2].label);
check(groups[3].label === '无变更列表', 'the unnamed bucket is labelled', groups[3].label);
check(groups[1].entries.length === 2, 'entries land in their own bucket');
const single = seam.buildChangelistGroups([{ path: '/wc/a.js', status: 'M' }]);
check(single.length === 1 && single[0].name === '', 'no changelists at all means one unnamed bucket');

console.log('committable paths (提交全部变更 scope)');
const hostEntries = [
  { path: '/wc/src/a.js', status: 'M', changelist: 'feature-x' },
  { path: '/wc/src/b.js', status: 'M' },
  { path: '/wc/docs/c.md', status: 'M', changelist: 'ignore-on-commit' },
  { path: '/wc/new.txt', status: '?' },
  { path: '/wc/gone.txt', status: '!' },
  { path: '/other/x.js', status: 'M', _wc: '/other' },
];
const committable = seam.committablePaths(hostEntries, '/wc', true);
check(committable.indexOf('/wc/docs/c.md') === -1, 'ignore-on-commit members are never committed by commit-all');
check(committable.indexOf('/wc/new.txt') !== -1, 'unversioned files are included while shown');
check(committable.indexOf('/other/x.js') === -1, 'another working copy is out of scope');
check(seam.committablePaths(hostEntries, '/wc', false).indexOf('/wc/new.txt') === -1,
  'unversioned files are excluded while hidden');

console.log('explicit target list');
const explicit = seam.explicitCommitPaths(hostEntries, '/wc', { showUnv: true, autoAdd: true, autoDelete: true });
check(explicit.indexOf('/wc/docs/c.md') === -1, 'the ignored member is skipped by default');
check(explicit.indexOf('/wc/new.txt') !== -1 && explicit.indexOf('/wc/gone.txt') !== -1,
  'addable and deletable entries stay in the list');
check(seam.explicitCommitPaths(hostEntries, '/wc', { showUnv: true, autoAdd: false }).indexOf('/wc/new.txt') === -1,
  "with auto-add off the unversioned entry is left out (svn would abort on an explicit '?' target)");
check(seam.explicitCommitPaths(hostEntries, '/wc', { showUnv: true, autoDelete: false }).indexOf('/wc/gone.txt') === -1,
  'with auto-delete off the missing entry is left out');
const withIgnored = seam.explicitCommitPaths(hostEntries, '/wc', { showUnv: true, skipIgnored: false });
check(withIgnored.indexOf('/wc/docs/c.md') !== -1, 'an explicit selection may still commit the ignored member');

console.log('commit scope plan');
const planEntries = [
  { path: '/wc/src/a.js', status: 'M' },
  { path: '/wc/src/b.js', status: 'M', changelist: 'feature-x' },
  { path: '/wc/ign.js', status: 'M', changelist: 'ignore-on-commit' },
  { path: '/wc/new.txt', status: '?' },
  { path: '/wc/gone.txt', status: '!' },
];
const planSettings = { autoAddUnversioned: true, autoDeleteMissing: true };
const plan = seam.commitScopePlan({
  entries: planEntries, activeWc: '/wc', showUnv: true, commitAll: true, settings: planSettings,
});
check(Array.isArray(plan.paths), 'commit-all degrades to an explicit list when an ignored file exists');
check(plan.paths.indexOf('/wc/ign.js') === -1, 'the explicit list drops the ignored file');
check(plan.includeUnversioned === undefined, 'the degraded scope does not also ask for --include-unversioned');
check(plan.paths.indexOf('/wc/new.txt') !== -1, 'auto-add on keeps the unversioned file in the explicit list');
check(plan.paths.indexOf('/wc/gone.txt') !== -1, 'auto-delete on keeps the missing file in the explicit list');
const planNoAuto = seam.commitScopePlan({
  entries: planEntries, activeWc: '/wc', showUnv: true, commitAll: true,
  settings: { autoAddUnversioned: false, autoDeleteMissing: false },
});
check(planNoAuto.paths.indexOf('/wc/new.txt') === -1,
  'autoAddUnversioned=false reaches the degraded scope (setting key is wired)');
check(planNoAuto.paths.indexOf('/wc/gone.txt') === -1,
  'autoDeleteMissing=false reaches the degraded scope (setting key is wired)');
const planHidden = seam.commitScopePlan({
  entries: planEntries, activeWc: '/wc', showUnv: false, commitAll: true, settings: planSettings,
});
check(planHidden.paths.indexOf('/wc/new.txt') === -1, 'showUnv=false also drops the unversioned file');
const plainPlan = seam.commitScopePlan({
  entries: planEntries.filter((e) => e.changelist !== 'ignore-on-commit'),
  activeWc: '/wc', showUnv: true, commitAll: true, settings: planSettings,
});
check(plainPlan.paths === undefined, 'without an ignored file commit-all stays target-less');
check(plainPlan.includeUnversioned === undefined, 'a target-less commit needs no include flag');
const plainHidden = seam.commitScopePlan({
  entries: planEntries.filter((e) => e.changelist !== 'ignore-on-commit'),
  activeWc: '/wc', showUnv: false, commitAll: true, settings: planSettings,
});
check(plainHidden.includeUnversioned === false, 'a target-less commit excludes unversioned files when hidden');
const foreignPlan = seam.commitScopePlan({
  entries: [
    { path: '/other/x.js', status: 'M', changelist: 'ignore-on-commit', _wc: '/other' },
    { path: '/wc/a.js', status: 'M' },
  ],
  activeWc: '/wc', showUnv: true, commitAll: true, settings: planSettings,
});
check(foreignPlan.paths === undefined, 'an ignored file in another working copy does not degrade this scope');
const selectedPlan = seam.commitScopePlan({
  entries: planEntries, activeWc: '/wc', showUnv: true, commitAll: false,
  sel: { '/wc/ign.js': true, '/wc/src/a.js': false }, settings: planSettings,
});
check(selectedPlan.paths.length === 1 && selectedPlan.paths[0] === '/wc/ign.js',
  'an explicitly selected ignored file is committed on its own', selectedPlan.paths);
const emptyPlan = seam.commitScopePlan({
  entries: planEntries, activeWc: '/wc', showUnv: true, commitAll: false, sel: {}, settings: planSettings,
});
check(emptyPlan.paths === undefined, 'an empty explicit selection keeps paths undefined');
check(seam.commitScopePlan({ commitAll: true }).paths === undefined, 'the helper tolerates a bare input object');

// ------------------------------------------------------------ B) layout
const entries = [
  { path: '/wc/src/a.js', status: 'M', changelist: 'feature-x' },
  { path: '/wc/src/deep/b.js', status: 'M', changelist: 'feature-x' },
  { path: '/wc/docs/c.md', status: 'M', changelist: 'ignore-on-commit' },
  { path: '/wc/root.js', status: 'M' },
];
const base = {
  entries, rawEntries: entries, rawCount: entries.length, summary: { M: 4 }, sel: {},
  busy: false, failed: null, loaded: true, activeWc: '/wc', grouped: false,
  onDiff() {}, onToggle() {}, onGroupCheck() {}, onAdd() {}, onRevert() {}, onDelete() {},
  onBlame() {}, onResolve() {}, onIgnore() {}, onBatchDelete() {}, onBatchRevert() {},
  onChangelist() {}, writesOff: false, writeHint: '',
};
const render = (props) => renderToStaticMarkup(h(seam.ChangesView, Object.assign({}, base, props)));

console.log('changelist-first tree layout');
const html = render({});
check(count(html, 'dsh-svn-clgroup') === 3, 'each changelist gets its own section header', count(html, 'dsh-svn-clgroup'));
check(/dsh-svn-clgroup ignored/.test(html), 'the ignore-on-commit section is flagged');
check(html.includes('ignore-on-commit（暂不提交）'), 'the ignored section says it is not committed');
check(html.includes('无变更列表'), 'files without a changelist get their own section');
check(count(html, 'dsh-svn-dirrow') >= 2, 'each section renders its own directory tree');
check(html.includes('dsh-svn-row ignored'), 'ignored files carry a muted row class');
check(html.indexOf('feature-x') < html.indexOf('ignore-on-commit（暂不提交）'),
  'named lists come before ignore-on-commit');
check(html.indexOf('ignore-on-commit（暂不提交）') < html.indexOf('无变更列表'),
  'the unnamed bucket comes last');
const namedOnly = render({ entries: entries.filter((e) => e.changelist === 'feature-x') });
check(!namedOnly.includes('dsh-svn-clgroup'), 'a single changelist needs no section header');

// ------------------------------------------------------------ C) commit form
const commitEntries = [
  { path: '/wc/src/a.js', status: 'M', changelist: 'feature-x' },
  { path: '/wc/src/b.js', status: 'M' },
];
const commitBase = {
  entries: commitEntries, sel: {}, msg: 'log', busy: false, commitAll: true,
  showUnv: true, showIgnore: false, ignoredCount: 1, hiddenUnvCount: 0,
  failed: null, loaded: true, wcLabel: null, aiBusy: false, writesOff: false, writeHint: '',
  onMsg() {}, onCommitAll() {}, onToggleShowUnv() {}, onToggleShowIgnore() {},
  onAiGenerate() {}, onCommit() {},
};
const renderCommit = (props) => renderToStaticMarkup(h(seam.CommitView, Object.assign({}, commitBase, props)));

console.log('commit form');
const commitHtml = renderCommit({});
check(commitHtml.includes('显示 ignore-on-commit'), 'the list toggle is offered next to the unversioned one');
check(commitHtml.includes('将提交全部 2 个变更'), 'commit-all counts only the committable files');
check(commitHtml.includes('1 个 ignore-on-commit 文件不会提交'), 'the hint names what commit-all skips');
check(count(commitHtml, 'checked') === 2, 'commit-all and unversioned are ticked, ignore-on-commit is not',
  count(commitHtml, 'checked'));
const shownHtml = renderCommit({ showIgnore: true });
check(count(shownHtml, 'checked') === 3, 'the toggle reflects an explicitly shown section', count(shownHtml, 'checked'));
const emptyHtml = renderCommit({ entries: [], ignoredCount: 2 });
check(emptyHtml.includes('没有可提交的变更（另有 2 个 ignore-on-commit 文件已隐藏'),
  'an empty committable list explains the hidden section', emptyHtml);
check(/dsh-svn-actbtn primary"/.test(emptyHtml) && /disabled=""/.test(emptyHtml),
  'the submit button is disabled when nothing is committable');
const hiddenRows = render({ entries: [], rawEntries: [], rawCount: 2, hiddenIgnored: 2 });
check(hiddenRows.includes('2 个 ignore-on-commit 文件已隐藏'),
  'an empty list points at the hidden ignore-on-commit section');

if (failures > 0) {
  console.error(`\n${failures} CHECK(S) FAILED`);
  process.exit(1);
}
console.log('\nALL IGNORE-ON-COMMIT CHECKS PASSED');
