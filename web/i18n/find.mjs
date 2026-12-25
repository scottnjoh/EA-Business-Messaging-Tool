/**
 * Finds the app's English texts in the source code, for the French version (docs/LANGUAGES.md).
 *
 * Used twice: while building, to turn each text into a look-up (i18n/plugin.mjs), and by the
 * test that checks every text has its French (src/test/french.test.ts). The screens themselves
 * stay in plain English.
 */
import { parseSync } from 'vite';

const TEXT_ATTRS = new Set(['aria-label', 'aria-description', 'title', 'placeholder', 'alt', 'label', 'sub', 'hint', 'note', 'text', 'error', 'aria-roledescription']);
const LETTERS = /\p{L}{2,}/u;
/** A text on its own in code: starts with a capital, or reads like a sentence. */
const LOOKS_LIKE_TEXT = /^[“"(]?\p{Lu}[\p{Ll}\p{Lu}]*(?:[\s'’,.…:?!)”+{-]|$)|^e\.g\. |^\d-\p{L}+ |\p{L}{2,}[ ,]+\p{L}{2,}.*\s/u;
const isNode = (x) => !!x && typeof x === 'object' && typeof x.type === 'string';

function kids(n) {
  const out = [];
  for (const k in n) {
    if (k === 'type' || k === 'start' || k === 'end') continue;
    const v = n[k];
    if (Array.isArray(v)) { for (const x of v) if (isNode(x)) out.push(x); } else if (isNode(v)) out.push(v);
  }
  return out;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

/** JSX rules for spaces: lines are trimmed and joined with one space. */
export function jsxText(raw) {
  const lines = raw.replace(/&(\w+);/g, (all, name) => ENTITIES[name] ?? all).split(/\r?\n/);
  if (lines.length === 1) return lines[0];
  return lines.map((l, i) => (i === 0 ? l.trimEnd() : i === lines.length - 1 ? l.trimStart() : l.trim())).filter((l, i, a) => l.trim() || (l && (i === 0 || i === a.length - 1))).join(' ');
}

/** Holds words or a value, unlike an icon or an input. */
const saysSomething = (n) => n.children.some((x) => (x.type === 'JSXText' ? !!x.value.trim() : x.type === 'JSXExpressionContainer' ? x.expression.type !== 'JSXEmptyExpression' : x.type === 'JSXElement' && saysSomething(x)));
const hasJsx = (n) => n.type.startsWith('JSX') || kids(n).some(hasJsx);
const inner = (n) => { while (/^(TSAsExpression|TSNonNullExpression|ParenthesizedExpression|TSSatisfiesExpression)$/.test(n.type)) n = n.expression; return n; };

/**
 * Every text of a file. `sure`: certainly shown to people. Otherwise it only looks like it.
 *   { kind: 'string'|'template'|'jsx'|'attr'|'plural'|'mark', key, start, end, holes: [[start, end]], sure }
 */
export function findTexts(code, file) {
  const { program, errors } = parseSync(file, code, { lang: file.endsWith('x') ? 'tsx' : 'ts' });
  if (errors?.length) throw new Error(`${file}: ${errors[0].message}`);
  const found = [];
  const add = (f) => found.push(f);

  const template = (n) => {
    let key = '';
    n.quasis.forEach((q, i) => { key += q.value.cooked + (i < n.expressions.length ? `{${i}}` : ''); });
    return key;
  };
  const isTextTemplate = (n) => n.quasis.some((q) => LETTERS.test(q.value.cooked));

  /** An expression whose value is shown: its literals are texts. */
  function shown(e, sure) {
    const n = inner(e);
    if (n.type === 'Literal' && typeof n.value === 'string') {
      if (LETTERS.test(n.value)) add({ kind: 'string', key: n.value, start: n.start, end: n.end, holes: [], sure });
      return;
    }
    if (n.type === 'TemplateLiteral') {
      if (isTextTemplate(n)) add({ kind: 'template', key: template(n), start: n.start, end: n.end, holes: n.expressions.map((x) => [x.start, x.end]), sure });
      n.expressions.forEach((x) => shown(x, sure));
      return;
    }
    if (n.type === 'ConditionalExpression') { walk(n.test, n); shown(n.consequent, sure); shown(n.alternate, sure); return; }
    if (n.type === 'LogicalExpression') { if (n.operator === '&&') walk(n.left, n); else shown(n.left, sure); shown(n.right, sure); return; }
    if (n.type === 'BinaryExpression' && n.operator === '+') { shown(n.left, sure); shown(n.right, sure); return; }
    walk(n, e);
  }

  function children(el) {
    const cs = el.children.filter((c) => !(c.type === 'JSXText' && !jsxText(c.value)) && !(c.type === 'JSXExpressionContainer' && c.expression.type === 'JSXEmptyExpression'));
    const wordy = (c) => c.type === 'JSXText' && LETTERS.test(c.value);
    let a = cs.findIndex(wordy);
    if (a >= 0) {
      let b = cs.length - 1;
      while (!wordy(cs[b])) b--;
      // A value right beside the words belongs to the sentence; an icon does not.
      const joins = (c, side) => {
        if (!c) return false;
        if (c.type === 'JSXText') return true;
        if ((side === 'before' ? cs[cs.indexOf(c) + 1] : cs[cs.indexOf(c) - 1])?.type !== 'JSXText') return false;
        if (c.type === 'JSXExpressionContainer') return !hasJsx(c.expression);
        return c.type === 'JSXElement' && saysSomething(c);
      };
      while (a > 0 && joins(cs[a - 1], 'before')) a--;
      while (b < cs.length - 1 && joins(cs[b + 1], 'after')) b++;
      let key = '';
      const holes = [];
      for (const c of cs.slice(a, b + 1)) {
        if (c.type === 'JSXText') key += jsxText(c.value);
        else if (c.type === 'JSXExpressionContainer' && inner(c.expression).type === 'Literal' && typeof inner(c.expression).value === 'string') key += inner(c.expression).value;
        else { key += `{${holes.length}}`; holes.push(c.type === 'JSXExpressionContainer' ? [c.expression.start, c.expression.end] : [c.start, c.end]); }
      }
      add({ kind: 'jsx', key, start: cs[a].start, end: cs[b].end, holes, sure: true });
    }
    for (const c of cs) {
      if (c.type === 'JSXExpressionContainer') {
        const e = inner(c.expression);
        // {'words'} beside other words is already part of the sentence.
        if (!(a >= 0 && e.type === 'Literal')) shown(c.expression, true);
      } else if (c.type !== 'JSXText') walk(c, el);
    }
  }

  function walk(n, parent) {
    switch (n.type) {
      case 'ImportDeclaration': case 'ExportAllDeclaration': return;
      case 'JSXElement': case 'JSXFragment':
        if (n.openingElement) n.openingElement.attributes.forEach((x) => walk(x, n));
        children(n);
        return;
      case 'JSXAttribute': {
        const name = n.name.type === 'JSXNamespacedName' ? '' : n.name.name;
        const v = n.value;
        if (!v) return;
        const sure = TEXT_ATTRS.has(name);
        if (v.type === 'Literal') {
          if (LETTERS.test(v.value) && (sure || (LOOKS_LIKE_TEXT.test(v.value) && !/^(className|style|d|viewBox|key|id|type|href|to)$/.test(name)))) add({ kind: 'attr', key: v.value, start: v.start, end: v.end, holes: [], sure });
          return;
        }
        if (sure && v.type === 'JSXExpressionContainer') { shown(v.expression, true); return; }
        if (name === 'className') return;
        walk(v, n);
        return;
      }
      case 'CallExpression': {
        const callee = n.callee.type === 'Identifier' ? n.callee.name : '';
        if (callee === 'tr' && n.arguments[0]?.type === 'Literal') { add({ kind: 'mark', key: n.arguments[0].value, start: n.start, end: n.start, holes: [], sure: true }); return; }
        if (callee === 'plural') {
          walk(n.arguments[0], n);
          const [, one, many] = n.arguments;
          if (one?.type === 'Literal') add({ kind: 'plural', key: many?.type === 'Literal' ? `${one.value}|${many.value}` : one.value, start: n.start, end: n.start, holes: [], sure: true });
          return;
        }
        if (n.callee.type === 'MemberExpression' && /^(getElementById|querySelector|querySelectorAll|addEventListener|removeEventListener|getItem|setItem|removeItem|startsWith|endsWith|includes|split|join|rpc|warn|log|error|info)$/.test(n.callee.property.name ?? '')) {
          walk(n.callee.object, n);
          n.arguments.filter((x) => !['Literal', 'TemplateLiteral'].includes(x.type)).forEach((x) => walk(x, n));
          return;
        }
        break;
      }
      case 'BinaryExpression':
        if (n.operator !== '+') { for (const x of [n.left, n.right]) if (inner(x).type !== 'Literal') walk(x, n); return; }
        break;
      case 'SwitchCase': n.consequent.forEach((x) => walk(x, n)); return;
      case 'TaggedTemplateExpression': return;
      case 'Property': if (n.computed) walk(n.key, n); walk(n.value, n); return;
      case 'MemberExpression': walk(n.object, n); if (n.computed && n.property.type !== 'Literal') walk(n.property, n); return;
      case 'TemplateLiteral': {
        const key = template(n);
        if (isTextTemplate(n) && (LOOKS_LIKE_TEXT.test(key) || /\{\d+\}[^/{}]* \p{L}{2,}/u.test(key))) { shown(n, false); return; }
        break;
      }
      case 'Literal':
        if (typeof n.value === 'string' && LETTERS.test(n.value) && LOOKS_LIKE_TEXT.test(n.value)) add({ kind: 'string', key: n.value, start: n.start, end: n.end, holes: [], sure: false });
        return;
      default:
        if (n.type.startsWith('TS') && !/^TS(As|NonNull|Satisfies)|^TSTypeAssertion/.test(n.type)) return;
    }
    for (const k of kids(n)) walk(k, n);
  }
  walk(program, null);
  return found;
}
