#!/usr/bin/env node
// Zero-dependency bundler: turns games/<slug>/src/ into one self-contained games/<slug>/index.html.
//
//   node shared/tools/inline.mjs games/<slug> [--watch] [--out other.html]
//
// Input: games/<slug>/src/index.html, a normal HTML page that references local files:
//   <link rel="stylesheet" href="styles/main.css">   → inlined as <style>
//   <script src="js/engine.js"></script>             → inlined as <script>
//   <script type="module" src="js/main.js"></script> → ES modules are bundled: each local `import ... from './x.js'`
//                                                       is resolved, wrapped in a function scope and ordered by dependency.
//   <!-- @inline data/schools.json as SCHOOLS -->     → becomes <script>const SCHOOLS = {...};</script>
// All paths, including @inline ones, resolve relative to src/ (use ../data/x.json for games/<slug>/data/).
// Imports become snapshots (`const { a } = __m3`), not live bindings: export objects you mutate,
// never a `let` you reassign later.
// Output is written to games/<slug>/index.html with a generated-file banner.
// Remote URLs (http:, https:, //) are a build error: games must not load anything from the network.

import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const target = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--out');
if (!target) { console.error('usage: node shared/tools/inline.mjs games/<slug> [--watch] [--out file.html]'); process.exit(2); }
const gameDir = path.resolve(target);
const srcDir = path.join(gameDir, 'src');
const entry = path.join(srcDir, 'index.html');
const outAt = args.indexOf('--out');
const outFile = outAt >= 0 ? path.resolve(args[outAt + 1]) : path.join(gameDir, 'index.html');

const isRemote = (u) => /^(https?:)?\/\//i.test(u);
// Normalise to LF: in a CRLF source the import rewrite below starts its match between CR and LF and leaves bare CRs.
const read = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n?/g, '\n');
// Keep `</script>` and `</style>` inside inlined code from closing the tag early.
const safeScript = (s) => s.replace(/<\/script/gi, '<\\/script');
const safeStyle = (s) => s.replace(/<\/style/gi, '<\\/style');

function inlineCss(file, seen = new Set()) {
  if (seen.has(file)) return '';
  seen.add(file);
  const raw = read(file).replace(/@import\s+(?:url\()?['"]([^'"]+)['"]\)?\s*;/g, (m, rel) => {
    if (isRemote(rel)) throw new Error(`remote @import not allowed: ${rel} in ${file}`);
    return inlineCss(path.resolve(path.dirname(file), rel), seen);
  }).replace(/\/\*[\s\S]*?\*\//g, (c) => (/License/i.test(c) ? c + '\n' : ''));
  // Quote-safe CSS formatting trim (preserves strings, url() data URIs, and calc()/media spacing)
  let out = '';
  for (let i = 0; i < raw.length;) {
    const c = raw[i];
    if (c === '"' || c === "'") { const end = skipQuoted(raw, i); out += raw.slice(i, end); i = end; continue; }
    if (c === '/' && raw[i + 1] === '*') { const end = raw.indexOf('*/', i + 2); const e = end < 0 ? raw.length : end + 2; out += raw.slice(i, e); i = e; continue; }
    let j = i;
    while (j < raw.length && raw[j] !== '"' && raw[j] !== "'" && !(raw[j] === '/' && raw[j + 1] === '*')) j++;
    out += raw.slice(i, j)
      .replace(/[ \t]*\n[ \t]*/g, '\n')
      .replace(/[ \t]*([{};])[ \t]*/g, '$1')
      .replace(/([{};])\n+/g, '$1')
      .replace(/;[ \t\n]*\}/g, '}')
      .replace(/,\s+/g, ',')
      .replace(/[ \t]*([>~])[ \t]*/g, '$1')
      .replace(/([a-z0-9-])\s*:\s+/gi, '$1:')
      .replace(/([: ,(])0\.(\d)/g, '$1.$2');
    i = j;
  }
  return out.trim();
}

// Skip a '…' / "…" string or a `…${…}…` template starting at code[i]; returns the index just past it.
function skipQuoted(code, i) {
  const q = code[i];
  for (i++; i < code.length; i++) {
    const c = code[i];
    if (c === '\\') { i++; continue; }
    if (c === q) return i + 1;
    if (q === '`' && c === '$' && code[i + 1] === '{') {
      let depth = 1;
      for (i += 2; i < code.length && depth; i++) {
        const d = code[i];
        if (d === '"' || d === "'" || d === '`') { i = skipQuoted(code, i) - 1; continue; }
        if (d === '{') depth++; else if (d === '}') depth--;
      }
      i--;
    }
  }
  return code.length;
}

// The code with strings, templates and comments blanked (newlines kept), for keyword checks.
function blankLiterals(code) {
  let out = '';
  for (let i = 0; i < code.length;) {
    const c = code[i];
    let end = -1;
    if (c === '"' || c === "'" || c === '`') end = skipQuoted(code, i);
    else if (c === '/' && code[i + 1] === '/') { end = code.indexOf('\n', i); if (end < 0) end = code.length; }
    else if (c === '/' && code[i + 1] === '*') { end = code.indexOf('*/', i + 2); end = end < 0 ? code.length : end + 2; }
    if (end < 0) { out += c; i++; continue; }
    out += code.slice(i, end).replace(/[^\n]/g, ' ');
    i = end;
  }
  return out;
}

// Whole-line // comments, trailing // comments, blank lines, leading indentation, and safe spaces after ,/;
// removed from module code: dead weight in a built page. Strings, templates, and regex literals stay intact.
const REGEX_PREV = new Set(['(', '[', '{', ',', ';', ':', '=', '!', '?', '&', '|', '+', '-', '*', '%', '^', '~', '<', '>', '\n', '']);
const REGEX_KW = /(?:^|[^\w$])(?:return|case|throw|in|of|typeof|void|delete|else|do|yield|await)$/;
function skipRegex(code, i) {
  let inClass = false;
  for (i++; i < code.length; i++) {
    const c = code[i];
    if (c === '\\') { i++; continue; }
    if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) {
      while (i + 1 < code.length && /[a-z]/i.test(code[i + 1])) i++;
      return i + 1;
    } else if (c === '\n') return -1;
  }
  return -1;
}
function compactTemplate(lit) {
  if (/\b(?:gl_FragColor|gl_Position|void main|uniform\s+(?:float|int|vec[234]|mat[234]|sampler2D)|varying\s+(?:float|vec[234])|(?:vec[234]|float)\s+\w+\s*\()/.test(lit)) {
    return lit.replace(/\n[ \t]*\/\/[^\n]*/g, '').replace(/\n[ \t]+/g, '\n').replace(/\n{2,}/g, '\n');
  }
  const isHtml = /<[a-z]/i.test(lit) && !/<pre\b/i.test(lit);
  let out = '`', seg = '';
  const flush = (hasNext, hadPrev) => {
    if (!seg) return;
    if (isHtml) {
      seg = seg.replace(/\n[ \t]+/g, '\n').replace(/>\n+</g, '><').replace(/>\n+/g, '>').replace(/\n+</g, '<');
      if (hasNext) seg = seg.replace(/>\n$/g, '>');
      if (hadPrev) seg = seg.replace(/^\n</g, '<');
    }
    out += seg; seg = '';
  };
  let hadPrev = false;
  for (let i = 1; i < lit.length - 1; i++) {
    const c = lit[i];
    if (c === '\\') { seg += lit.slice(i, i + 2); i++; continue; }
    if (c === '$' && lit[i + 1] === '{') {
      flush(true, hadPrev);
      let d = 1, j = i + 2;
      for (; j < lit.length - 1 && d; j++) {
        const ch = lit[j];
        if (ch === '"' || ch === "'" || ch === '`') { j = skipQuoted(lit, j) - 1; continue; }
        if (ch === '{') d++; else if (ch === '}') d--;
      }
      out += '${' + stripLineComments(lit.slice(i + 2, j - 1)).trim() + '}';
      i = j - 1; hadPrev = true; continue;
    }
    seg += c;
  }
  flush(false, hadPrev);
  return out + '`';
}
function stripLineComments(code) {
  let out = '', lineStart = true, lastTok = '', lineComment = false;
  const pStack = [0], bStack = [], cStack = [null]; // bStack: 'B' (stmt block) | 'E' (expr/obj), cStack: null | 'let'
  const nextNonWs = (k) => {
    while (k < code.length) {
      const ch = code[k];
      if (ch === ' ' || ch === '\t' || ch === '\n') { k++; continue; }
      if (ch === '/' && code[k + 1] === '/') { const nl = code.indexOf('\n', k); k = nl < 0 ? code.length : nl + 1; continue; }
      return k;
    }
    return k;
  };
  const isStmtStart = () => !out || lastTok === ';' || (lastTok === '{' && bStack[bStack.length - 1] !== 'E') || (lastTok === '}' && bStack._lastClosed === 'B') || lastTok === '\n';
  for (let i = 0; i < code.length;) {
    const c = code[i];
    const pDepth = pStack[pStack.length - 1];
    if (c === '\n') {
      if (!lineStart) {
        let drop = false;
        if (!lineComment) {
          const p2 = out.slice(-2);
          const j = nextNonWs(i + 1), nxt = code[j] || '';
          if (nxt === '}' || nxt === ')' || nxt === ']' || nxt === ',' || nxt === ';' || (nxt === '.' && code[j + 1] !== '.')
            || lastTok === ';' || lastTok === '{' || lastTok === ',' || lastTok === '(' || lastTok === '[' || lastTok === '=' || lastTok === ':' || lastTok === '?' || p2 === '&&' || p2 === '||' || p2 === '??' || p2 === '=>') drop = true;
          else if (lastTok === '}') {
            if (/^(?:else|catch|finally)\b/.test(code.slice(j, j + 8))) drop = true;
            else if (bStack._lastClosed === 'B' && /^[A-Za-z_$]/.test(nxt)) drop = true;
          }
        }
        if (!drop) { out += c; lastTok = '\n'; if (pDepth === 0) cStack[cStack.length - 1] = null; }
        lineStart = true; lineComment = false;
      }
      i++; continue;
    }
    if (lineStart && (c === ' ' || c === '\t')) { i++; continue; }
    if (lineStart && c === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i);
      i = nl < 0 ? code.length : nl + 1;
      continue;
    }
    lineStart = false;
    let end = -1;
    if (c === '"' || c === "'" || c === '`') {
      end = skipQuoted(code, i);
      const lit = code.slice(i, end);
      out += c === '`' ? compactTemplate(lit) : lit;
      lastTok = c; i = end; continue;
    }
    if (c === '/' && code[i + 1] === '/') {
      end = code.indexOf('\n', i); if (end < 0) end = code.length;
      out = out.replace(/[ \t]+$/, ''); i = end; continue;
    }
    if (c === '/' && code[i + 1] === '*') {
      end = code.indexOf('*/', i + 2); end = end < 0 ? code.length : end + 2;
      const cm = code.slice(i, end);
      if (/License/i.test(cm)) out += cm;
      else if (cm.includes('\n')) { out += '\n'; lastTok = '\n'; lineStart = true; }
      else out += ' ';
      i = end; continue;
    }
    if (c === '/' && (REGEX_PREV.has(lastTok) || REGEX_KW.test(out.slice(-16).trimEnd()))) {
      end = skipRegex(code, i);
      if (end > 0) { out += code.slice(i, end); lastTok = 'R'; i = end; continue; }
    }
    if (c === ' ' || c === '\t') {
      let j = i;
      while (j < code.length && (code[j] === ' ' || code[j] === '\t')) j++;
      const nxt = code[j] || '', n2 = code.slice(j, j + 2), p2 = out.slice(-2), tail = out.slice(-24);
      const valEnd = /[\w$)\]]/.test(lastTok) && !REGEX_KW.test(tail);
      const dropAfter = lastTok === ',' || lastTok === ';' || lastTok === '(' || lastTok === '[' || lastTok === '{' || lastTok === ':'
        || ((lastTok === ')' || lastTok === ']' || lastTok === '}' || lastTok === '"' || lastTok === "'" || lastTok === '`') && nxt !== '/')
        || (p2 === '&&' && nxt !== '&') || (p2 === '||' && nxt !== '|') || (p2 === '??' && nxt !== '?' && nxt !== '.')
        || p2 === '=>'
        || (lastTok === '=' && nxt !== '=' && nxt !== '>')
        || (lastTok === '?' && nxt !== '.' && nxt !== '?')
        || (lastTok === '+' && nxt !== '+' && nxt !== '=')
        || (lastTok === '-' && nxt !== '-' && nxt !== '=' && nxt !== '>')
        || (lastTok === '*' && nxt !== '*' && nxt !== '/' && nxt !== '=')
        || (lastTok === '/' && nxt !== '/' && nxt !== '*' && nxt !== '=')
        || (lastTok === '%' && nxt !== '=')
        || (lastTok === '^' && nxt !== '=')
        || (lastTok === '|' && nxt !== '|' && nxt !== '=')
        || (lastTok === '&' && nxt !== '&' && nxt !== '=')
        || (lastTok === '<' && nxt !== '<' && nxt !== '=' && nxt !== '!')
        || (lastTok === '>' && nxt !== '>' && nxt !== '=')
        || (/\b(?:return|throw|case)$/.test(tail) && (/[\[{('"`:!~]/.test(nxt) && nxt !== ':' || ((nxt === '-' || nxt === '+') && n2 !== '--' && n2 !== '++')));
      const dropBefore = nxt === ')' || nxt === ']' || nxt === '}' || nxt === ',' || nxt === ';' || nxt === '\n'
        || (nxt === '{' && (lastTok === ')' || lastTok === '>' || /\b(?:const|let|var|of|in|return|else|try|finally|do)$/.test(tail) || /\b(?:class|extends)\s+[\w$]+$/.test(tail)))
        || (nxt === '[' && /\b(?:const|let|var|of|in|return)$/.test(tail))
        || (nxt === '(' && /\b(?:if|for|while|switch|catch|of|in|async|return|throw|typeof|void|delete|case)$/.test(tail))
        || ((nxt === '"' || nxt === "'" || nxt === '`') && /\b(?:case|return|throw|typeof|in|of|else)$/.test(tail))
        || (nxt === '=' && /[\w$)\]}]/.test(lastTok))
        || (n2 === '=>' && /[\w$)]/.test(lastTok))
        || (n2 === '&&' && lastTok !== '&') || (n2 === '||' && lastTok !== '|') || (n2 === '??' && lastTok !== '?')
        || (n2 === '!=' && lastTok !== '!') || (n2 === '==' && lastTok !== '=' && lastTok !== '!' && lastTok !== '<' && lastTok !== '>')
        || ((n2 === '<=' || n2 === '>=') && lastTok !== '<' && lastTok !== '>')
        || (valEnd && nxt === '+' && lastTok !== '+' && !/\d[eE]$/.test(tail))
        || (valEnd && nxt === '-' && lastTok !== '-' && n2 !== '--' && !/\d[eE]$/.test(tail))
        || (valEnd && nxt === '*' && lastTok !== '*' && lastTok !== '/' && n2 !== '**')
        || (valEnd && nxt === '/' && n2 !== '//' && n2 !== '/*')
        || (valEnd && (nxt === '%' || nxt === '^' || (nxt === '|' && lastTok !== '|') || (nxt === '&' && lastTok !== '&')))
        || (valEnd && nxt === '<' && lastTok !== '<')
        || (valEnd && nxt === '>' && lastTok !== '>' && lastTok !== '=' && lastTok !== '-')
        || (nxt === '?' && lastTok !== '?' && n2 !== '?.' && (valEnd || /['"`]/.test(lastTok)))
        || (nxt === ':' && (valEnd || /['"`]/.test(lastTok)));
      if (dropAfter || dropBefore) { i = j; continue; }
      out += ' '; i = j; continue;
    }
    if ((c === 't' && code.startsWith('true', i)) || (c === 'f' && code.startsWith('false', i))) {
      const len = c === 't' ? 4 : 5, pv = out[out.length - 1] || '', af = code[i + len] || '';
      if (!/[\w$.]/.test(pv) && !/[\w$]/.test(af)) {
        const j = nextNonWs(i + len), nw = code[j] || '';
        const ok = nw !== '.' && nw !== '(' && nw !== '[' && !(nw === '?' && code[j + 1] === '.') && code.slice(j, j + 2) !== '**'
          && (nw !== ':' || pv === '?' || /\bcase$/.test(out.slice(-10).trimEnd())) && !/\bnew$/.test(out.slice(-10).trimEnd());
        if (ok) {
          if (/\b(?:return|throw|case|typeof|void|yield|await|else) $/.test(out.slice(-10))) out = out.slice(0, -1);
          const v = c === 't' ? '0' : '1';
          out += '!' + v; lastTok = v; i += len; continue;
        }
      }
    }
    if (c === ',' && lastTok !== ',' && lastTok !== '[') {
      const nw = code[nextNonWs(i + 1)];
      if (nw === '}' || nw === ']' || nw === ')') { i++; continue; }
    }
    if (c === ';' && pDepth === 0) {
      const curDecl = cStack[cStack.length - 1];
      const j = nextNonWs(i + 1);
      const nextIsDecl = curDecl === 'let'
        && ((code.startsWith('let', j) && /[\s{[]/.test(code[j + 3] || '') && code[nextNonWs(j + 3)] !== ':')
          || (code.startsWith('const', j) && /[\s{[]/.test(code[j + 5] || '') && code[nextNonWs(j + 5)] !== ':'));
      if (nextIsDecl) {
        let k = j + (code.startsWith('const', j) ? 5 : 3);
        while (k < code.length && (code[k] === ' ' || code[k] === '\t')) k++;
        out += ','; lastTok = ','; i = k; continue;
      }
      cStack[cStack.length - 1] = null;
      if (code[j] === '}' && lastTok && lastTok !== ':' && lastTok !== ';' && !/\b(?:else|do)$/.test(out.slice(-8))) {
        let drop = lastTok !== ')';
        if (!drop) {
          let d = 0, k = out.length - 1, q = '';
          for (; k >= 0 && out.length - k <= 240; k--) {
            const ch = out[k];
            if (q) { if (ch === q && out[k - 1] !== '\\') q = ''; continue; }
            if (ch === '"' || ch === "'" || ch === '`') { q = ch; continue; }
            if (ch === ')') d++;
            else if (ch === '(' && --d === 0) break;
          }
          if (d === 0 && k >= 0 && !/\b(?:if|for|while|with)$/.test(out.slice(Math.max(0, k - 8), k).trimEnd())) drop = true;
        }
        if (drop) { i++; continue; }
      }
    }
    if (c === '0' && code[i + 1] === '.' && code[i + 2] >= '0' && code[i + 2] <= '9' && !/[\w$.]/.test(out[out.length - 1] || '')) {
      i++; continue;
    }
    if (c === '.' && code[i + 1] >= '0' && code[i + 1] <= '9' && !/[\w$]/.test(code[i - 1] || '')) {
      let j = i + 1;
      while (j < code.length && code[j] >= '0' && code[j] <= '9') j++;
      if (!/[eE\w$.]/.test(code[j] || '')) {
        let k = j;
        while (k > i + 1 && code[k - 1] === '0') k--;
        if (k < j) {
          const frac = code.slice(i, k);
          if (frac === '.') {
            if (!/\d/.test(out[out.length - 1] || '')) out += '0';
          } else out += frac;
          lastTok = out[out.length - 1]; i = j; continue;
        }
      }
    }
    if (c === '(' && (!lastTok || '(,:=?[{!&|;\n'.includes(lastTok) || out.endsWith('=>'))) {
      const m = /^\(([A-Za-z_$][\w$]*)\)[ \t]*=>/.exec(code.slice(i, i + 40));
      if (m) { out += m[1] + '=>'; lastTok = '>'; i += m[0].length; continue; }
    }
    if (c === 'c' && code.startsWith('const', i) && /[\s{[]/.test(code[i + 5] || '') && code[nextNonWs(i + 5)] !== ':' && ((pDepth === 0 && isStmtStart()) || /\bfor\($/.test(out.slice(-6)))) {
      if (pDepth === 0 && isStmtStart()) cStack[cStack.length - 1] = 'let';
      out += 'let'; lastTok = 't'; i += 5; continue;
    }
    if (pDepth === 0 && isStmtStart()) {
      if (code.startsWith('let', i) && /[\s{[]/.test(code[i + 3] || '') && code[nextNonWs(i + 3)] !== ':') cStack[cStack.length - 1] = 'let';
      else if (c !== '}' && c !== ';') cStack[cStack.length - 1] = null;
    }
    if (c === '(') pStack[pStack.length - 1]++;
    else if (c === ')') pStack[pStack.length - 1] = Math.max(0, pStack[pStack.length - 1] - 1);
    else if (c === '{') {
      let kind = 'E';
      const tail = out.slice(-32);
      if (/\b(?:else|try|finally|do)$/.test(tail) || out.endsWith('=>')) kind = 'B';
      else if (lastTok === ')') {
        let d = 0, k = out.length - 1, q = '';
        for (; k >= 0 && out.length - k <= 260; k--) {
          const ch = out[k];
          if (q) { if (ch === q && out[k - 1] !== '\\') q = ''; continue; }
          if (ch === '"' || ch === "'" || ch === '`') { q = ch; continue; }
          if (ch === ')') d++;
          else if (ch === '(' && --d === 0) break;
        }
        if (d === 0 && k >= 0) {
          const pre = out.slice(Math.max(0, k - 48), k).trimEnd();
          if (/\b(?:if|for|while|switch|catch)$/.test(pre)) kind = 'B';
          else if (/(?:^|[;{}\n])(?:async\s+)?function\*?\s*[\w$]+$/.test(pre)) kind = 'B';
        }
      }
      bStack.push(kind);
      pStack.push(0);
      cStack.push(null);
    } else if (c === '}') {
      bStack._lastClosed = bStack.pop() || 'E';
      if (pStack.length > 1) pStack.pop();
      if (cStack.length > 1) cStack.pop();
      if (pStack[pStack.length - 1] === 0 && bStack._lastClosed === 'B') cStack[cStack.length - 1] = null;
    }
    out += c;
    lastTok = c;
    i++;
  }
  return out;
}

// Names bound by the declarators of `export const|let|var …` starting at code[i]:
//   a = 1, b = 2   { a, b: c, d = 1, ...e } = o   [x, , y] = arr
// Scans to the end of the statement (top-level `;`, or a newline that ASI would end it at).
function declaredNames(code, i, where) {
  const names = [];
  let depth = 0, expectName = true, last = '';
  while (i < code.length) {
    if (expectName) {
      const m = /^\s*([\w$]+|\{[^{}]*\}|\[[^[\]]*\])/.exec(code.slice(i, i + 4000));
      if (!m) throw new Error(`unsupported export declaration in ${where}: ${code.slice(i, i + 60).trim()}`);
      const p = m[1];
      if (p[0] === '{' || p[0] === '[') {
        for (let part of p.slice(1, -1).split(',')) {
          part = part.trim().replace(/^\.\.\./, '').split('=')[0].trim();
          if (p[0] === '{' && part.includes(':')) part = part.split(':')[1].trim();
          if (!part) continue;
          if (!/^[\w$]+$/.test(part)) throw new Error(`unsupported destructuring export in ${where}: ${p}`);
          names.push(part);
        }
      } else names.push(p);
      i += m[0].length; expectName = false; last = 'x';
      continue;
    }
    const c = code[i];
    if (c === '"' || c === "'" || c === '`') { i = skipQuoted(code, i); last = 'x'; continue; }
    if (c === '/' && code[i + 1] === '/') { const e = code.indexOf('\n', i); i = e < 0 ? code.length : e; continue; }
    if (c === '/' && code[i + 1] === '*') { const e = code.indexOf('*/', i + 2); i = e < 0 ? code.length : e + 2; continue; }
    if (c === '\\') { i += 2; continue; }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (depth === 0 && c === ',') expectName = true;
    else if (depth === 0 && c === ';') break;
    else if (depth === 0 && c === '\n') {
      const next = (/\S/.exec(code.slice(i, i + 200)) || [''])[0];
      if (!/[,=+\-*/%&|^<>?:([{.!~]/.test(last) && !/[,.?:+\-*/%&|^=<>]/.test(next)) break;
    }
    if (!/\s/.test(c)) last = c;
    i++;
  }
  return names;
}

// Minimal ES module bundler for local relative imports. Supports:
//   import X from './a.js'; import { a, b as c } from './a.js'; import * as ns from './a.js'; import './a.js';
//   export const/let/var a = 1, b = 2; export const { a, b } = o; export function/class name;
//   export { a, b as c }; export default expr;
// Any other `export` form fails the build rather than shipping a stray keyword.
function bundleModules(entryFile) {
  const order = [];
  const ids = new Map();
  const visit = (file, stack = []) => {
    if (ids.has(file)) return;
    if (stack.includes(file)) throw new Error('circular import: ' + [...stack, file].map((f) => path.relative(srcDir, f)).join(' → '));
    const code = read(file);
    const deps = [];
    code.replace(/^\s*import\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]\s*;?/gm, (m, spec) => {
      if (isRemote(spec)) throw new Error(`remote import not allowed: ${spec} in ${file}`);
      if (!spec.startsWith('.')) throw new Error(`bare import not supported (vendor it into src/): ${spec} in ${file}`);
      deps.push(path.resolve(path.dirname(file), spec));
    });
    for (const d of deps) visit(d, [...stack, file]);
    ids.set(file, '_' + ids.size);
    order.push(file);
  };
  visit(entryFile);

  const used = new Map();
  const markUse = (dep, name) => {
    const cur = used.get(dep);
    if (cur === '*') return;
    if (name === '*') { used.set(dep, '*'); return; }
    (cur || (used.set(dep, new Set()), used.get(dep))).add(name);
  };
  for (const file of order) {
    read(file).replace(/^\s*import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"]\s*;?/gm, (m, what, spec) => {
      const dep = path.resolve(path.dirname(file), spec);
      what = what.trim();
      if (/^\*\s+as\s+/.test(what)) return markUse(dep, '*');
      const def = what.match(/^([\w$]+)\s*(?:,\s*(\{[\s\S]*\}))?$/);
      let named = what.startsWith('{') ? what : null;
      if (def) { markUse(dep, 'default'); named = def[2] || null; }
      if (named) {
        for (const s of named.replace(/[{}]/g, '').split(',').map((x) => x.trim()).filter(Boolean)) {
          markUse(dep, s.split(/\s+as\s+/)[0].trim());
        }
      }
    });
  }

  const parts = [];
  let inConst = false;
  for (const file of order) {
    const id = ids.get(file);
    let code = read(file);
    const exportsList = [];
    code = code.replace(/^\s*import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"]\s*;?/gm, (m, what, spec) => {
      const dep = ids.get(path.resolve(path.dirname(file), spec));
      const out = [];
      what = what.trim();
      const ns = what.match(/^\*\s+as\s+([\w$]+)$/);
      if (ns) return `const ${ns[1]}=${dep};`;
      const def = what.match(/^([\w$]+)\s*(?:,\s*(\{[\s\S]*\}))?$/);
      let named = what.startsWith('{') ? what : null;
      if (def) { out.push(`const ${def[1]}=${dep}.default;`); named = def[2] || null; }
      if (named) {
        const specs = named.replace(/[{}]/g, '').split(',').map((s) => s.trim()).filter(Boolean)
          .map((s) => { const [a, b] = s.split(/\s+as\s+/); return b ? `${a.trim()}:${b.trim()}` : a.trim(); });
        out.push(`const{${specs.join(',')}}=${dep};`);
      }
      return out.join('');
    });
    code = code.replace(/^\s*import\s+['"]([^'"]+)['"]\s*;?/gm, '');
    code = code.replace(/^(\s*)export\s+default\s+/m, (m, ws) => { exportsList.push('default:__default'); return `${ws}const __default = `; });
    const where = path.relative(srcDir, file);
    code = code.replace(/^(\s*)export\s+(const|let|var)(?=[\s{[])/gm, (m, ws, kw, off, all) => {
      exportsList.push(...declaredNames(all, off + m.length, where));
      return `${ws}${kw}`;
    });
    code = code.replace(/^(\s*)export\s+(function\s*\*?|async\s+function\s*\*?|class)\s*([\w$]+)/gm, (m, ws, kw, name) => { exportsList.push(name); return `${ws}${kw.trim()} ${name}`; });
    code = code.replace(/^\s*export\s*\{([^}]*)\}\s*;?/gm, (m, list) => {
      for (const s of list.split(',').map((x) => x.trim()).filter(Boolean)) {
        const [a, b] = s.split(/\s+as\s+/);
        exportsList.push(b ? `${b.trim()}:${a.trim()}` : a.trim());
      }
      return '';
    });
    const stray = /^[ \t]*export\b.*$/m.exec(blankLiterals(code));
    if (stray) {
      const line = code.slice(0, stray.index).split('\n').length;
      throw new Error(`unsupported export form in ${where} (bundled line ${line}): ${stray[0].trim().slice(0, 80)}`);
    }
    const u = used.get(file);
    const liveExports = u === '*' ? exportsList : u ? exportsList.filter((e) => u.has(e.split(':')[0])) : [];
    const body = stripLineComments(code);
    const sep = body.endsWith(';') ? '' : '\n';
    if (liveExports.length) {
      parts.push(`${inConst ? ',' : 'const '}${id}=(()=>{${body}${sep}return{${liveExports.join(',')}}})()`);
      inConst = true;
    } else {
      if (inConst) { parts.push(';'); inConst = false; }
      parts.push(`(()=>{${body}})();`);
    }
  }
  if (inConst) parts.push(';');
  return parts.join('');
}

function build() {
  let html = read(entry);
  html = html.replace(/<link\s+[^>]*rel=["']stylesheet["'][^>]*>/gi, (tag) => {
    const href = (tag.match(/href=["']([^"']+)["']/i) || [])[1];
    if (!href) return tag;
    if (isRemote(href)) throw new Error('remote stylesheet not allowed: ' + href);
    return `<style>\n${safeStyle(inlineCss(path.resolve(srcDir, href)))}\n</style>`;
  });
  html = html.replace(/<script\s+([^>]*)src=["']([^"']+)["']([^>]*)><\/script>/gi, (tag, pre, src, post) => {
    if (isRemote(src)) throw new Error('remote script not allowed: ' + src);
    const file = path.resolve(srcDir, src);
    if (/type=["']module["']/i.test(pre + post)) return `<script>\n"use strict";\n${safeScript(bundleModules(file))}\n</script>`;
    return `<script>\n${safeScript(read(file))}\n</script>`;
  });
  html = html.replace(/<!--\s*@inline\s+(\S+)\s+as\s+(\w+)\s*-->/g, (m, rel, name) => {
    const file = path.resolve(srcDir, rel);
    const raw = read(file);
    const value = rel.endsWith('.json') ? JSON.stringify(JSON.parse(raw)) : JSON.stringify(raw);
    return `<script>const ${name} = ${safeScript(value)};</script>`;
  });
  const banner = `<!-- GENERATED by shared/tools/inline.mjs from src/ – edit src/, not this file. ${new Date().toISOString()} -->\n`;
  html = html.replace(/^(<!doctype html>)/i, `$1\n${banner}`);
  fs.writeFileSync(outFile, html);
  console.log(`built ${path.relative(process.cwd(), outFile)} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
}

build();
if (args.includes('--watch')) {
  let timer = null;
  fs.watch(srcDir, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => { try { build(); } catch (e) { console.error('build failed:', e.message); } }, 100);
  });
  console.log('watching ' + path.relative(process.cwd(), srcDir));
}
