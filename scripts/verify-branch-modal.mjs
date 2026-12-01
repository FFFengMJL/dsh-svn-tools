/**
 * Regression check for the branch picker (the branch chip list rework).
 *
 * Static-renders `BranchModal` through the client test seam, so nothing here
 * needs a browser, a server or a real svn checkout:
 *   1. chips show the branch NAME only, while the full URL stays in title and
 *      gets written into the input when a chip is picked;
 *   2. chips are grouped by parent path, with the parent as the group caption —
 *      an unusual layout with several branch roots still reads as sections;
 *   3. the chip of the current URL is marked selected (`.on`);
 *   4. an empty branch list explains what to do instead of rendering nothing;
 *   5. the dialog is the wide variant and the chip row is height-bounded and
 *      scrollable, so a repo with hundreds of branches cannot push the URL
 *      input and the buttons off-screen.
 *
 * Usage:  node scripts/verify-branch-modal.mjs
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

// --- the same minimal browser globals the other client tests install --------
const store = new Map();
globalThis.window = {
  __ModuleLoader__: null,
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
if (!seam || typeof seam.BranchModal !== 'function') {
  console.error('lib/client.js does not expose BranchModal on its test seam');
  process.exit(2);
}

const h = (type, props) => React.createElement(type, props);
let failures = 0;
function check(cond, label, detail) {
  if (cond) console.log('  ok  ' + label);
  else { failures++; console.error('  FAIL ' + label + (detail === undefined ? '' : ' — ' + detail)); }
}

const ROOT = 'https://svn.example.test/repo';
const render = (branches, currentUrl) => renderToStaticMarkup(h(seam.BranchModal, {
  branches,
  currentUrl,
  busy: false,
  onCancel() {},
  onSwitch() {},
}));

// ------------------------------------------------- 1) short labels + tooltip
{
  const branches = [ROOT + '/branches/feature-a', ROOT + '/branches/super/long/feature-b', ROOT + '/trunk'];
  const html = render(branches, '');
  check(html.includes('>feature-a<'), 'a chip shows the branch name only');
  check(html.includes('>feature-b<'), 'a nested branch shows its last segment');
  const fullUrlChip = '>' + ROOT + '/branches/feature-a' + '<';
  check(!html.includes(fullUrlChip), 'no chip label is the full URL');
  check(html.includes('title="' + ROOT + '/branches/feature-a"'), 'the full URL stays available as the chip tooltip');
  check(html.includes('>trunk<'), 'a trunk entry renders as a chip too');
}

// ------------------------------------------------------------- 2) grouping
{
  const html = render([ROOT + '/branches/a', ROOT + '/branches/b', ROOT + '/tags/v1'], '');
  check(html.includes('dsh-svn-clgroup'), 'chips are rendered inside a group');
  check(html.includes('>' + ROOT + '/branches<'), 'the branches parent is the group caption');
  check(html.includes('>' + ROOT + '/tags<'), 'a second branch root becomes its own group');
  check((html.match(/dsh-svn-clgroup-head/g) || []).length === 2, 'one caption per parent path');
  check((html.match(/dsh-svn-clbar/g) || []).length === 2, 'one chip row per parent path');
}

// ------------------------------------------------------- 3) selected chip
{
  const target = ROOT + '/branches/feature-a';
  const html = render([target, ROOT + '/branches/feature-b'], target);
  check(html.includes('dsh-svn-clchip on'), 'the chip of the current URL is marked selected');
  check((html.match(/dsh-svn-clchip on/g) || []).length === 1, 'exactly one chip is selected');
  const other = render([target], ROOT + '/branches/other');
  check(!other.includes('dsh-svn-clchip on'), 'no chip is selected when the current URL is not listed');
}

// -------------------------------------------------------- 4) empty branches
{
  const html = render([], '');
  check(html.includes('没列出远程分支'), 'an empty branch list renders an explanation');
  check(html.includes('svn://host/repo/branches/feature-x') || html.includes('value=""'), 'the URL input is still there');
  check(!html.includes('dsh-svn-clbar'), 'no empty chip row is rendered');
}

// ------------------------------------------- 5) wide dialog + bounded chips
{
  const html = render([ROOT + '/branches/a'], '');
  check(html.includes('dsh-svn-modal wide'), 'the branch dialog uses the wide variant');
  check(html.includes('切换中…') === false, 'not busy renders the normal button label');
  const css = readFileSync(path.join(here, '../lib/client.js'), 'utf8');
  check(/\.dsh-svn-clbar\{[^}]*max-height:26vh[^}]*overflow:auto/.test(css), 'the chip row is height-bounded and scrollable');
  check(/\.dsh-svn-clchip\{[^}]*text-overflow:ellipsis/.test(css), 'a long chip label ellipsizes instead of stretching the dialog');
  check(/\.dsh-svn-modal\.wide\{width:min\(560px,92vw\)\}/.test(css), 'the wide dialog caps its width on narrow screens');
}

if (failures > 0) {
  console.error(`\n${failures} CHECK(S) FAILED`);
  process.exit(1);
}
console.log('\nALL BRANCH-MODAL CHECKS PASSED');
