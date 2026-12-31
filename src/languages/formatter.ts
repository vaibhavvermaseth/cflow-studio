import { LanguageId } from '../types';

/**
 * Splits a single line into code segments vs string/comment segments so we never
 * corrupt operators or spacing inside string literals or comments.
 */
function formatCodeChunk(chunk: string, isPython: boolean): string {
  let s = chunk;
  // Normalize spaces around commas
  s = s.replace(/\s*,\s*/g, ', ');
  // Normalize spaces after control keywords before '('
  if (!isPython) {
    s = s.replace(/\b(if|else if|for|while|switch|catch)\s*\(/g, '$1 (');
  }
  // Protect multi-char operators with tokens
  const protectedOps: [string, string][] = [
    ['<<=', '__SHLEQ__'], ['>>=', '__SHREQ__'], ['===', '__SEQ__'], ['!==', '__SNE__'],
    ['<<', '__SHL__'], ['>>', '__SHR__'], ['<=', '__LE__'], ['>=', '__GE__'],
    ['==', '__EQ__'], ['!=', '__NE__'], ['&&', '__AND__'], ['||', '__OR__'],
    ['+=', '__PEQ__'], ['-=', '__MEQ__'], ['*=', '__TEQ__'], ['/=', '__DEQ__'],
    ['%=', '__MODEQ__'], ['++', '__INC__'], ['--', '__DEC__'], ['->', '__ARROW__'],
    ['//', '__FDIV__'],
  ];
  for (const [op, tok] of protectedOps) {
    s = s.split(op).join(tok);
  }
  // Avoid breaking `#include <stdio.h>`
  if (/^\s*#include\b/.test(s)) {
    return s.replace(/\s+/g, ' ').trim();
  }
  // Single-char binary operators
  s = s.replace(/\s*=\s*/g, ' = ');
  s = s.replace(/\s*\+\s*/g, ' + ');
  s = s.replace(/\s*-\s*/g, ' - ');
  s = s.replace(/\s*%\s*/g, ' % ');
  s = s.replace(/\s*<\s*/g, ' < ');
  s = s.replace(/\s*>\s*/g, ' > ');

  // Fix unary minus after operator / open paren / return / comma
  s = s.replace(/([(=,[{:;])\s*-\s+(\d|[A-Za-z_])/g, '$1-$2');
  s = s.replace(/\breturn\s*-\s+(\d|[A-Za-z_])/g, 'return -$1');

  // Restore protected multi-char ops with clean spacing
  const restoreMap: Record<string, string> = {
    __SHLEQ__: ' <<= ', __SHREQ__: ' >>= ', __SEQ__: ' === ', __SNE__: ' !== ',
    __SHL__: ' << ', __SHR__: ' >> ', __LE__: ' <= ', __GE__: ' >= ',
    __EQ__: ' == ', __NE__: ' != ', __AND__: ' && ', __OR__: ' || ',
    __PEQ__: ' += ', __MEQ__: ' -= ', __TEQ__: ' *= ', __DEQ__: ' /= ',
    __MODEQ__: ' %= ', __INC__: '++', __DEC__: '--', __ARROW__: '->',
    __FDIV__: isPython ? ' // ' : '//',
  };
  for (const [tok, rep] of Object.entries(restoreMap)) {
    s = s.split(tok).join(rep);
  }

  // Tidy punctuation spacing
  s = s.replace(/\s*;\s*/g, '; ');
  s = s.replace(/\(\s+/g, '(').replace(/\s+\)/g, ')');
  s = s.replace(/\[\s+/g, '[').replace(/\s+\]/g, ']');
  s = s.replace(/\s+/g, ' ');
  return s.trim();
}

function formatLinePreservingLiterals(rawLine: string, isPython: boolean): string {
  const commentChar = isPython ? '#' : '//';
  const out: string[] = [];
  let i = 0;
  let buf = '';

  const flushCode = () => {
    if (buf) {
      const trailingOp = /(<<|>>|[+\-*/%=<>!&|,])\s*$/.test(buf);
      const formatted = formatCodeChunk(buf, isPython);
      out.push(formatted + (trailingOp && formatted && !formatted.endsWith(' ') ? ' ' : ''));
      buf = '';
    }
  };

  while (i < rawLine.length) {
    const ch = rawLine[i];
    // Comment
    if (isPython ? ch === '#' : ch === '/' && rawLine[i + 1] === '/') {
      flushCode();
      const comment = rawLine.slice(i).trimEnd();
      out.push((out.length > 0 ? ' ' : '') + comment);
      return out.join('').replace(/\s+$/, '');
    }
    // String or char literal
    if (ch === '"' || ch === "'") {
      flushCode();
      const quote = ch;
      let lit = rawLine[i++];
      while (i < rawLine.length) {
        const c = rawLine[i++];
        lit += c;
        if (c === '\\' && i < rawLine.length) {
          lit += rawLine[i++];
        } else if (c === quote) {
          break;
        }
      }
      out.push(lit);
      continue;
    }
    buf += rawLine[i++];
  }
  flushCode();
  // Clean stray spaces around preserved strings inside expressions
  return out
    .join('')
    .replace(/\(\s+"/g, '("')
    .replace(/"\s+\)/g, '")')
    .replace(/,\s*"/g, ', "')
    .replace(/:\s+"/g, ': "')
    .replace(/\s+\}/g, '}')
    .replace(/\s+;/g, ';')
    .trim();
}

/**
 * VS Code-style deterministic code formatter for C, C++, Java, JavaScript, and Python.
 */
export function formatCode(source: string, language: LanguageId): string {
  const rawLines = source.replace(/\r\n/g, '\n').split('\n');
  const indentUnit = '    '; // 4 spaces (clean VS Code default)

  if (language === 'python') {
    const result: string[] = [];
    let blankCount = 0;
    for (const raw of rawLines) {
      if (!raw.trim()) {
        blankCount++;
        if (blankCount <= 1 && result.length > 0) result.push('');
        continue;
      }
      blankCount = 0;
      const leading = raw.match(/^\s*/)?.[0] ?? '';
      const spaces = leading.replace(/\t/g, '    ').length;
      const level = Math.round(spaces / 4);
      const formatted = formatLinePreservingLiterals(raw.trim(), true).replace(/\s+:/g, ':');
      result.push(indentUnit.repeat(level) + formatted);
    }
    return result.join('\n').trimEnd() + '\n';
  }

  // Brace-based languages: C, C++, Java, JavaScript
  const result: string[] = [];
  let level = 0;
  let blankCount = 0;

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      blankCount++;
      if (blankCount <= 1 && result.length > 0) result.push('');
      continue;
    }
    blankCount = 0;

    if (trimmed.startsWith('#')) {
      result.push(trimmed.replace(/\s+/g, ' '));
      continue;
    }

    // Dedent immediately for lines starting with '}'
    if (/^\}/.test(trimmed)) {
      level = Math.max(0, level - 1);
    }

    // Keep for-loop semicolons crisp (`for (int i = 0; i < n; i++) {`)
    let formatted = formatLinePreservingLiterals(trimmed, false)
      .replace(/\s*\{\s*$/, ' {')
      .replace(/^\}\s*else\b/, '} else');

    // Handle `case X:` / `default:` slight outdent
    const isCase = /^(case\b|default\s*:)/.test(formatted);
    const padLevel = isCase ? Math.max(0, level - 1) : level;

    // Avoid leading space before `{` if line is just `{`
    if (formatted === ' {' || formatted === '{') formatted = '{';

    result.push(indentUnit.repeat(padLevel) + formatted);

    // Count net brace change (ignoring strings/comments crudely)
    const stripped = formatted.replace(/"(?:\\.|[^"\\])*"/g, '').replace(/\/\/.*$/, '');
    const opens = (stripped.match(/\{/g) || []).length;
    const closes = (stripped.match(/\}/g) || []).length;
    const startsClose = /^\}/.test(trimmed) ? 1 : 0;
    level = Math.max(0, level + opens - (closes - startsClose));
  }

  return result.join('\n').trimEnd() + '\n';
}

/**
 * Formats a single line (used for VS Code-style format-on-type on `;` and `Enter`)
 * while preserving strings and comments untouched.
 */
export function formatSingleLine(rawLine: string, language: LanguageId): string {
  const isPy = language === 'python';
  let out = formatLinePreservingLiterals(rawLine.trim(), isPy);
  if (!isPy) {
    out = out.replace(/\)\s*\{/g, ') {').replace(/\s*\{\s*$/, ' {').replace(/^ \{$/, '{');
  } else {
    out = out.replace(/\s+:/g, ':');
  }
  return out.trim();
}

/**
 * Computes the exact parent block nesting depth at the start of the line
 * immediately following `textBeforeLine` — matching VS Code's automatic
 * bracket/colon-aware indentation.
 */
export function computeBlockIndentLevel(textBeforeLine: string, language: LanguageId): number {
  const lines = textBeforeLine.replace(/\r\n/g, '\n').split('\n');

  if (language === 'python') {
    for (let i = lines.length - 1; i >= 0; i--) {
      const raw = lines[i];
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const spaces = (raw.match(/^\s*/)?.[0] ?? '').replace(/\t/g, '    ').length;
      const baseLevel = Math.round(spaces / 4);
      const codeOnly = trimmed.replace(/#.*$/, '').trimEnd();
      if (codeOnly.endsWith(':')) return baseLevel + 1;
      // Slight smart dedent after standalone return/break/continue/pass
      if (/^(return\b|break$|continue$|pass$)/.test(codeOnly) && baseLevel > 0) {
        return baseLevel - 1;
      }
      return baseLevel;
    }
    return 0;
  }

  // Brace-based languages (C, C++, Java, JavaScript): count net open braces outside strings/comments
  let depth = 0;
  let inBlockComment = false;
  for (const raw of lines) {
    let inStr = false;
    let quote = '';
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      const next = raw[i + 1];
      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          i++;
        }
        continue;
      }
      if (inStr) {
        if (ch === '\\') { i++; continue; }
        if (ch === quote) inStr = false;
        continue;
      }
      if (ch === '/' && next === '/') break;
      if (ch === '/' && next === '*') { inBlockComment = true; i++; continue; }
      if (ch === '"' || ch === "'") { inStr = true; quote = ch; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') depth = Math.max(0, depth - 1);
    }
  }
  return depth;
}

/**
 * Computes the matching parent indent level for a closing `}` or Python
 * `else:`/`elif:` line so it automatically snaps aligned under its opener.
 */
export function computeClosingIndentLevel(textBeforeCurrentLine: string, language: LanguageId): number {
  if (language === 'python') {
    const lines = textBeforeCurrentLine.replace(/\r\n/g, '\n').split('\n');
    let curLevel = -1;
    for (let i = lines.length - 1; i >= 0; i--) {
      const raw = lines[i];
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const spaces = (raw.match(/^\s*/)?.[0] ?? '').replace(/\t/g, '    ').length;
      const lvl = Math.round(spaces / 4);
      if (curLevel === -1) curLevel = lvl;
      if (/^(if\b|elif\b|for\b|while\b|try\s*:)/.test(trimmed) && lvl < curLevel) {
        return lvl;
      }
    }
    return Math.max(0, curLevel - 1);
  }
  return Math.max(0, computeBlockIndentLevel(textBeforeCurrentLine, language) - 1);
}
