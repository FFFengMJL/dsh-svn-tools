/**
 * Regression check for the responsive diff layout (M4).
 *
 * Static-renders `SidesView` / `DiffView` through the client test seam:
 *   1. the layout policy: wide pane → side-by-side, narrow pane → inline, an
 *      explicit toolbar pick wins in both directions, no side data → text;
 *   2. inline renders ONE cell per physical line: equal lines stay neutral, a
 *      replaced line becomes a "-" row then a "+" row (unified-diff order),
 *      pure adds/deletes keep their own sign and line number;
 *   3. the per-block adopt menu (采用左侧/右侧/都保留) survives in inline mode,
 *      so narrowing the pane never takes the merge actions away;
 *   4. the inline header is a single full-width row instead of two 50% heads;
 *   5. side-by-side still renders two cells per row and is the wide default;
 *   6. DiffView offers 左右/内联/文本 and falls back to plain text for binary
 *      or unreadable sides (no layout switcher there).
 *
 * Usage:  node scripts/verify-inline-diff.mjs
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
if (!seam || typeof seam.SidesView !== 'function' || typeof seam.DiffView !== 'function') {
  console.error('lib/client.js does not expose SidesView/DiffView on its test seam');
  process.exit(2);
}

const h = (type, props) => React.createElement(type, props);
let failures = 0;
function check(cond, label, detail) {
  if (cond) console.log('  ok  ' + label);
  else { failures++; console.error('  FAIL ' + label + (detail === undefined ? '' : ' — ' + detail)); }
}
const count = (html, needle) => html.split(needle).length - 1;

// ---------------------------------------------------------- 1) layout policy
console.log('layout policy');
const pick = seam.chooseDiffLayout;
check(pick('auto', false, true) === 'sides', 'wide pane defaults to side-by-side');
check(pick('auto', true, true) === 'inline', 'narrow pane defaults to inline');
check(pick('sides', true, true) === 'sides', 'an explicit 左右 pick survives a narrow pane');
check(pick('inline', false, true) === 'inline', 'an explicit 内联 pick survives a wide pane');
check(pick('text', false, true) === 'text', 'an explicit 文本 pick is honoured');
check(pick('auto', false, false) === 'text', 'no readable sides always falls back to text');
check(pick('inline', true, false) === 'text', 'inline without side data still falls back to text');

// ------------------------------------------------------------- 2) inline body
console.log('inline body');
const sides = {
  leftLabel: '版本库 (BASE)',
  rightLabel: '工作副本',
  leftMissing: false,
  rightMissing: false,
  pairs: [
    { left: { no: 1, text: 'same' }, right: { no: 1, text: 'same' }, modified: false },
    { left: { no: 2, text: 'old' }, right: { no: 2, text: 'new' }, modified: true },
    { left: null, right: { no: 3, text: 'added' }, modified: false },
    { left: { no: 4, text: 'gone' }, right: null, modified: false },
  ],
};
const inlineHtml = renderToStaticMarkup(h(seam.SidesView, {
  sides, layout: 'inline', onChoose() {},
}));
check(count(inlineHtml, 'dsh-svn-cell') === 5, 'one cell per physical line (5 rows for 4 pairs)', count(inlineHtml, 'dsh-svn-cell'));
check(count(inlineHtml, 'class="dsh-svn-line"') === 5, 'one flex row per physical line');
check(inlineHtml.includes('dsh-svn-sign'), 'lines carry a sign gutter');
check(/dsh-svn-sign">-/.test(inlineHtml), 'the repository line of a replacement gets "-"');
check(/dsh-svn-sign">\+/.test(inlineHtml), 'the working-copy line of a replacement gets "+"');
check(count(inlineHtml, 'dsh-svn-cell wide del') === 2, 'two deleted rows (replacement + pure delete)', count(inlineHtml, 'dsh-svn-cell wide del'));
check(count(inlineHtml, 'dsh-svn-cell wide add') === 2, 'two added rows (replacement + pure add)', count(inlineHtml, 'dsh-svn-cell wide add'));
check(!inlineHtml.includes('dsh-svn-cell wide del add'), 'a replacement is split, never one row with both tones');
check(inlineHtml.includes('采用左侧') && inlineHtml.includes('采用右侧'), 'the adopt menu stays available in inline mode');
check(inlineHtml.includes('都保留·左先') || inlineHtml.includes('都保留'), 'merge-both options stay available');
check(count(inlineHtml, 'class="dsh-svn-sidehead') === 1, 'inline uses a single full-width header', count(inlineHtml, 'class="dsh-svn-sidehead'));
check(inlineHtml.includes('→'), 'the header shows repository → working copy');
check(inlineHtml.includes('>same<'), 'unchanged lines still render their text');

// ------------------------------------------------------ 3) side-by-side body
console.log('side-by-side body');
const sidesHtml = renderToStaticMarkup(h(seam.SidesView, {
  sides, layout: 'sides', onChoose() {},
}));
check(count(sidesHtml, 'dsh-svn-cell') === 8, 'two cells per pair (8 for 4 pairs)', count(sidesHtml, 'dsh-svn-cell'));
check(count(sidesHtml, 'class="dsh-svn-line"') === 4, 'one flex row per pair');
check(count(sidesHtml, 'class="dsh-svn-sidehead') === 2, 'side-by-side keeps two 50% headers');
check(sidesHtml.includes('dsh-svn-sidehead r'), 'the right header keeps its divider class');
check(!sidesHtml.includes('dsh-svn-cell wide'), 'side-by-side never uses the wide inline cell');

// ------------------------------------------------------------- 4) DiffView
console.log('DiffView');
const diffProps = {
  path: '/wc/a.js', revision: '9', diff: '@@ -1 +1 @@\n-old\n+new', sides, onBack() {}, onChoose() {}, offlineNote: '',
};
const diffHtml = renderToStaticMarkup(h(seam.DiffView, diffProps));
check(diffHtml.includes('dsh-svn-lvseg'), 'the layout switcher is offered when sides exist');
check(diffHtml.includes('>左右<') && diffHtml.includes('>内联<') && diffHtml.includes('>文本<'), 'all three layouts are labelled');
check(diffHtml.includes('dsh-svn-cell'), 'a wide default renders the side-by-side body');
check(!diffHtml.includes('<pre'), 'the wide default does not fall back to raw text');

const binaryHtml = renderToStaticMarkup(h(seam.DiffView, Object.assign({}, diffProps, {
  sides: { binary: true },
  diff: 'Cannot display: file marked as a binary type.',
})));
check(binaryHtml.includes('<pre'), 'a binary diff renders as text');
check(!binaryHtml.includes('dsh-svn-lvseg'), 'binary diffs offer no layout switcher');

const unavailableHtml = renderToStaticMarkup(h(seam.DiffView, Object.assign({}, diffProps, {
  sides: { unavailable: true },
})));
check(unavailableHtml.includes('对比不完整'), 'an unreadable side explains itself');
check(!unavailableHtml.includes('dsh-svn-lvseg'), 'unreadable sides offer no layout switcher');

// ---------------------------------------------------------------- 5) styles
console.log('styles');
check(code.includes('.dsh-svn-cell.wide{width:100%;border-left:0}'), 'the wide inline cell is styled');
check(code.includes('.dsh-svn-sign{'), 'the sign gutter is styled');
check(code.includes('.dsh-svn-lvseg .dsh-svn-mini.on{'), 'the active layout button is highlighted');

if (failures > 0) {
  console.error(`\n${failures} CHECK(S) FAILED`);
  process.exit(1);
}
console.log('\nALL INLINE-DIFF CHECKS PASSED');
