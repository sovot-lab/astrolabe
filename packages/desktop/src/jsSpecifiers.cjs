// @ts-check
'use strict';

/**
 * Finds the module specifiers a script loads. A small tokenizer, so comments, strings, templates,
 * and regular expressions cannot hide or fake an import.
 */

/** @typedef {{ t: 'id' | 'str' | 'dyn' | 'punc' | 're', v: string }} Token */
/** @typedef {{ spec: string, kind: 'import' | 'require' }} Specifier */

const IDENT = /#?[$_\\\u200C\u200D\p{ID_Continue}]+/uy;
const PUNCT = /\.\.\.|\+\+|--|[^\s]/y;
const REGEX = /\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\//y;
const BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const CONTROL = new Set(['if', 'while', 'for', 'with']);
const ESCAPES = /** @type {Record<string, string>} */ ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' });

/** @param {string} body */
function cook(body) {
  return body.replace(/\\(?:x([0-9a-fA-F]{2})|u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|(\r\n|[\n\r\u2028\u2029])|([\s\S]))/g, (_m, x, ub, u, eol, c) => {
    if (eol) return '';
    if (c !== undefined) return ESCAPES[c] ?? c;
    return String.fromCodePoint(Math.min(parseInt(x ?? ub ?? u, 16), 0x10ffff));
  });
}

/** @param {string} text @returns {Token[] | null} null when a string, template, or comment never ends */
function tokenize(text) {
  /** @type {Token[]} */
  const out = [];
  /** @type {Array<'{' | 'template'>} */
  const braces = [];
  /** @type {boolean[]} */
  const parens = [];
  let controlClosed = false;
  let i = text.startsWith('#!') ? Math.max(0, text.indexOf('\n')) : 0;

  /** Reads template text from i; true when it ends or opens a substitution. @param {boolean} first */
  const template = (first) => {
    const start = i;
    while (i < text.length) {
      if (text[i] === '\\') i += 2;
      else if (text[i] === '`') {
        if (first) out.push({ t: 'str', v: cook(text.slice(start, i)) });
        i++;
        return true;
      } else if (text[i] === '$' && text[i + 1] === '{') {
        if (first) out.push({ t: 'dyn', v: cook(text.slice(start, i)) });
        braces.push('template');
        i += 2;
        out.push({ t: 'punc', v: '${' });
        return true;
      } else i++;
    }
    return false;
  };

  const regexAllowed = () => {
    const prev = out[out.length - 1];
    if (!prev) return true;
    if (prev.t === 'id') return BEFORE_REGEX.has(prev.v) && out[out.length - 2]?.v !== '.';
    if (prev.t !== 'punc') return false;
    if (prev.v === ')') return controlClosed;
    return prev.v !== ']' && prev.v !== '++' && prev.v !== '--';
  };

  while (i < text.length) {
    const c = text[i];
    if (/\s/.test(c)) {
      i++;
    } else if (c === '/' && text[i + 1] === '/') {
      const end = text.slice(i).search(/[\n\r\u2028\u2029]/);
      i = end < 0 ? text.length : i + end;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) return null;
      i = end + 2;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? (text[j + 1] === '\r' ? 3 : 2) : 1;
      if (text[j] !== c) return null;
      out.push({ t: 'str', v: cook(text.slice(i + 1, j)) });
      i = j + 1;
    } else if (c === '`') {
      i++;
      if (!template(true)) return null;
    } else if (c === '}' && braces[braces.length - 1] === 'template') {
      braces.pop();
      i++;
      if (!template(false)) return null;
    } else {
      REGEX.lastIndex = i;
      if (c === '/' && regexAllowed() && REGEX.test(text)) {
        out.push({ t: 're', v: '' });
        i = REGEX.lastIndex;
        continue;
      }
      IDENT.lastIndex = i;
      const id = IDENT.exec(text);
      if (id) {
        out.push({ t: 'id', v: id[0] });
        i = IDENT.lastIndex;
        continue;
      }
      PUNCT.lastIndex = i;
      const p = /** @type {RegExpExecArray} */ (PUNCT.exec(text))[0];
      if (p === '{') braces.push('{');
      else if (p === '}') braces.pop();
      else if (p === '(') parens.push(CONTROL.has(out[out.length - 1]?.v ?? ''));
      else if (p === ')') controlClosed = parens.pop() ?? false;
      out.push({ t: 'punc', v: p });
      i = PUNCT.lastIndex;
    }
  }
  return out;
}

/** Index of the ')' closing the '(' at open. @param {Token[]} tokens @param {number} open */
function closing(tokens, open) {
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    if (tokens[i].t !== 'punc') continue;
    if (tokens[i].v === '(') depth++;
    else if (tokens[i].v === ')' && --depth === 0) return i;
  }
  return tokens.length;
}

/**
 * @param {string} text
 * @returns {{ specifiers: Specifier[], dynamic: Array<'import' | 'require'>, unreadable: boolean }}
 *   dynamic lists import() and require() calls whose target is computed at run time.
 */
function findSpecifiers(text) {
  /** @type {Specifier[]} */
  const specifiers = [];
  /** @type {Array<'import' | 'require'>} */
  const dynamic = [];
  const tokens = tokenize(text);
  if (!tokens) return { specifiers, dynamic, unreadable: true };
  const at = (/** @type {number} */ i) => tokens[i]?.v;
  const isPunc = (/** @type {number} */ i, /** @type {string} */ v) => tokens[i]?.t === 'punc' && tokens[i].v === v;

  const requires = new Set(['require']);
  for (let i = 2; i < tokens.length; i++) {
    if (tokens[i].v === 'createRequire' && isPunc(i + 1, '(') && isPunc(i - 1, '=') && tokens[i - 2].t === 'id') requires.add(tokens[i - 2].v);
  }

  /** @param {number} open @param {'import' | 'require'} kind */
  const call = (open, kind) => {
    const arg = tokens[open + 1];
    if (!arg || isPunc(open + 1, ')')) return;
    if (arg.t === 'str' && (isPunc(open + 2, ')') || isPunc(open + 2, ','))) specifiers.push({ spec: arg.v, kind });
    // A '{' after the parentheses is a method or function definition, not a call.
    else if (!isPunc(closing(tokens, open) + 1, '{')) dynamic.push(kind);
  };

  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].t !== 'id') continue;
    const word = tokens[i].v;
    const member = isPunc(i - 1, '.');
    if (word === 'createRequire' && isPunc(i + 1, '(')) {
      const end = closing(tokens, i + 1);
      if (isPunc(end + 1, '(')) call(end + 1, 'require');
    } else if (member && !(word === 'require' && at(i - 2) === 'module')) {
      continue;
    } else if (word === 'import') {
      if (tokens[i + 1]?.t === 'str') specifiers.push({ spec: tokens[i + 1].v, kind: 'import' });
      else if (isPunc(i + 1, '(')) call(i + 1, 'import');
    } else if (word === 'from' && tokens[i + 1]?.t === 'str') {
      specifiers.push({ spec: tokens[i + 1].v, kind: 'import' });
    } else if (requires.has(word) && isPunc(i + 1, '(')) {
      call(i + 1, 'require');
    }
  }
  return { specifiers, dynamic, unreadable: false };
}

module.exports = { findSpecifiers };
