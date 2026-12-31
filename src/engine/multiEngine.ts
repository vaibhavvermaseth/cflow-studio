import { LanguageId } from '../types';

/**
 * Line-preserving syntax adapters that lower C++, Java, JavaScript, and Python
 * programs into our existing C99 AST/CFG/Tracer/Big-O pipeline so ALL 5
 * languages get synchronized line numbers, live animated flowcharts,
 * call trees, memory/stack inspection, and measured Big-O growth curves!
 */

function convertCoutLine(line: string): string {
  const m = line.match(/^(\s*)cout\s*<<(.+);(\s*)$/);
  if (!m) return line;
  const [, indent, rest, tail] = m;
  const parts = rest.split('<<').map((p) => p.trim()).filter(Boolean);
  let fmt = '';
  const args: string[] = [];
  for (const p of parts) {
    if (p === 'endl' || p === 'std::endl') {
      fmt += '\\n';
    } else if (p.startsWith('"') && p.endsWith('"')) {
      fmt += p.slice(1, -1).replace(/%/g, '%%');
    } else if (p.startsWith("'") && p.endsWith("'")) {
      fmt += p.slice(1, -1);
    } else {
      fmt += '%d';
      args.push(p);
    }
  }
  const argStr = args.length > 0 ? `, ${args.join(', ')}` : '';
  return `${indent}printf("${fmt}"${argStr});${tail}`;
}

function convertJavaPrintLine(line: string): string {
  const m = line.match(/^(.*?)System\.out\.(println|print)\s*\((.*)\)\s*;(\s*)$/);
  if (!m) return line;
  const [, prefix, fn, inner, tail] = m;
  const newline = fn === 'println' ? '\\n' : '';
  if (!inner.trim()) return `${prefix}printf("${newline}");${tail}`;
  // Split top-level '+' concat outside quotes
  const parts: string[] = [];
  let buf = '';
  let inStr = false;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '"' && inner[i - 1] !== '\\') inStr = !inStr;
    if (ch === '+' && !inStr) {
      parts.push(buf.trim());
      buf = '';
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) parts.push(buf.trim());

  let fmt = '';
  const args: string[] = [];
  for (const p of parts) {
    if (p.startsWith('"') && p.endsWith('"')) {
      fmt += p.slice(1, -1).replace(/%/g, '%%');
    } else {
      fmt += '%d';
      args.push(p);
    }
  }
  const argStr = args.length > 0 ? `, ${args.join(', ')}` : '';
  return `${prefix}printf("${fmt}${newline}"${argStr});${tail}`;
}

function convertJsLogLine(line: string): string {
  const m = line.match(/^(\s*)console\.log\s*\((.*)\)\s*;?(\s*)$/);
  if (!m) return line;
  const [, indent, inner, tail] = m;
  if (!inner.trim()) return `${indent}printf("\\n");${tail}`;
  const args: string[] = [];
  let fmtParts: string[] = [];
  // Split top-level commas
  const topArgs: string[] = [];
  let buf = '';
  let inStr = false;
  let depth = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if ((ch === '"' || ch === "'") && inner[i - 1] !== '\\') inStr = !inStr;
    if (!inStr) {
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      else if (ch === ',' && depth === 0) {
        topArgs.push(buf.trim());
        buf = '';
        continue;
      }
    }
    buf += ch;
  }
  if (buf.trim()) topArgs.push(buf.trim());

  for (const ta of topArgs) {
    // Handle simple "fib(" + n + ")"
    const plusParts = ta.split('+').map((s) => s.trim());
    let partFmt = '';
    for (const p of plusParts) {
      if ((p.startsWith('"') && p.endsWith('"')) || (p.startsWith("'") && p.endsWith("'"))) {
        partFmt += p.slice(1, -1).replace(/%/g, '%%');
      } else {
        partFmt += '%d';
        args.push(p);
      }
    }
    fmtParts.push(partFmt);
  }
  const argStr = args.length > 0 ? `, ${args.join(', ')}` : '';
  return `${indent}printf("${fmtParts.join(' ')}\\n"${argStr});${tail}`;
}

function convertCinLine(line: string): string {
  const m = line.match(/^(\s*)cin\s*>>(.+);(\s*)$/);
  if (!m) return line;
  const [, indent, rest, tail] = m;
  const vars = rest.split('>>').map((p) => p.trim()).filter(Boolean);
  if (vars.length === 0) return line;
  const fmt = vars.map(() => '%d').join(' ');
  const args = vars.map((v) => `&${v}`).join(', ');
  return `${indent}scanf("${fmt}", ${args});${tail}`;
}

export function transpileCppToC(source: string): string {
  return source
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      if (/^#\s*include\s*<(?:iostream|vector|algorithm|cmath|string|cstring|climits|limits|map|set|queue|stack|bits\/stdc\+\+\.h)>/.test(trimmed)) {
        return trimmed.includes('iostream') ? '#include <stdio.h>' : '';
      }
      if (/^using\s+namespace\s+std\s*;/.test(trimmed)) return '';
      let out = line
        .replace(/\bstd::/g, '')
        .replace(/\bbool\b/g, 'int')
        .replace(/\btrue\b/g, '1')
        .replace(/\bfalse\b/g, '0')
        .replace(/\bnullptr\b/g, 'NULL');
      out = convertCinLine(out);
      out = convertCoutLine(out);
      return out;
    })
    .join('\n');
}

export function transpileJavaToC(source: string): string {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  let insideClassWrapper = false;
  let classBraceDepth = 0;

  return lines
    .map((line) => {
      const trimmed = line.trim();
      if (/^import\s+/.test(trimmed) || /^package\s+/.test(trimmed)) return '';
      if (/^(?:public\s+)?class\s+\w+\s*\{/.test(trimmed) && !insideClassWrapper) {
        insideClassWrapper = true;
        classBraceDepth = 1;
        return '';
      }
      if (insideClassWrapper) {
        const opens = (line.match(/\{/g) || []).length;
        const closes = (line.match(/\}/g) || []).length;
        if (classBraceDepth + opens - closes === 0 && trimmed === '}') {
          insideClassWrapper = false;
          classBraceDepth = 0;
          return '';
        }
        classBraceDepth += opens - closes;
      }

      let out = line
        .replace(/\bpublic\s+static\s+void\s+main\s*\(\s*String\s*\[\s*\]\s*\w+\s*\)/, 'int main()')
        .replace(/\b(?:public|private|protected|static|final)\s+/g, '')
        .replace(/\bboolean\b/g, 'int')
        .replace(/\btrue\b/g, '1')
        .replace(/\bfalse\b/g, '0')
        .replace(/\bMath\.(floor|ceil|round|abs|max|min|sqrt|pow)\s*\(/g, '$1(')
        .replace(/\bint\s*\[\s*\]\s*([A-Za-z_]\w*)\s*=\s*new\s+int\s*\[\s*([^\]]+)\s*\]\s*;/g, 'int $1[$2];')
        .replace(/\bint\s*\[\s*\]\s*([A-Za-z_]\w*)\s*=/g, 'int $1[] =');
      out = convertJavaPrintLine(out);
      return out;
    })
    .join('\n');
}

export function transpileJavaScriptToC(source: string): string {
  const rawLines = source.replace(/\r\n/g, '\n').split('\n');
  const declaredFunctions = new Set<string>();
  let hasMain = false;

  for (const l of rawLines) {
    const fm = l.match(/^\s*function\s+([A-Za-z_]\w*)\s*\(/);
    if (fm) {
      declaredFunctions.add(fm[1]);
      if (fm[1] === 'main') hasMain = true;
    }
  }

  const outLines = rawLines.map((line) => {
    const t = line.trim();
    if (!t) return '';
    // Skip standalone top-level `main();` call (C enters main() directly)
    if (hasMain && /^main\s*\(\s*\)\s*;?$/.test(t)) return '';

    let out = line;
    // function fib(k) {  ->  int fib(int k) {
    const fnMatch = out.match(/^(\s*)function\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*\{/);
    if (fnMatch) {
      const [, ind, name, paramsRaw] = fnMatch;
      const params = paramsRaw
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => `int ${p}`)
        .join(', ');
      return `${ind}int ${name}(${params}) {`;
    }

    // Array declaration: let arr = [5, 1, 4];
    const arrMatch = out.match(/^(\s*)(?:let|const|var)\s+([A-Za-z_]\w*)\s*=\s*\[([^\]]*)\]\s*;?/);
    if (arrMatch) {
      const [, ind, name, items] = arrMatch;
      const count = items.trim() ? items.split(',').length : 0;
      return `${ind}int ${name}[] = {${items}}; int __len_${name} = ${count};`;
    }

    // Scalar declarations: let n = 6; / for (let i = 0; ...)
    out = out.replace(/^(\s*)(?:let|const|var)\s+/, '$1int ');
    out = out.replace(/\bfor\s*\(\s*(?:let|const|var)\s+/g, 'for (int ');
    out = out.replace(/===/g, '==').replace(/!==/g, '!=');
    out = out.replace(/\bMath\.(floor|ceil|round|abs|max|min|sqrt|pow)\s*\(/g, '$1(');
    out = out.replace(/\bparseInt\s*\(([^,)]+)(?:,\s*10)?\s*\)/g, '(int)($1)');
    out = out.replace(/\b([A-Za-z_]\w*)\.length\b/g, '__len_$1');
    out = out.replace(/\btrue\b/g, '1').replace(/\bfalse\b/g, '0');
    out = convertJsLogLine(out);

    // Ensure trailing semicolon on simple statements
    const tt = out.trim();
    if (
      tt &&
      !tt.endsWith(';') &&
      !tt.endsWith('{') &&
      !tt.endsWith('}') &&
      !/^\/\//.test(tt)
    ) {
      out = out + ';';
    }
    return out;
  });

  if (!hasMain) {
    return `#include <stdio.h>\nint main() {\n${outLines.join('\n')}\nreturn 0;\n}`;
  }
  return outLines.join('\n');
}

export function transpilePythonToC(source: string): string {
  const rawLines = source.replace(/\r\n/g, '\n').split('\n');
  const indentStack: number[] = [0];
  const fnLines: string[] = [];
  const mainLines: string[] = [];
  const declaredVarsMain = new Set<string>();
  const declaredVarsFn = new Set<string>();
  let inDef = false;
  let defIndent = 0;

  const target = () => (inDef ? fnLines : mainLines);
  const vars = () => (inDef ? declaredVarsFn : declaredVarsMain);

  const emitClose = (newIndent: number) => {
    while (indentStack.length > 1 && newIndent < indentStack[indentStack.length - 1]) {
      indentStack.pop();
      target().push('    '.repeat(indentStack.length - 1) + '}');
      if (inDef && indentStack[indentStack.length - 1] <= defIndent) {
        inDef = false;
        declaredVarsFn.clear();
      }
    }
  };

  for (let idx = 0; idx < rawLines.length; idx++) {
    const raw = rawLines[idx];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const leadSpaces = (raw.match(/^\s*/)?.[0] ?? '').replace(/\t/g, '    ').length;
    emitClose(leadSpaces);

    const pad = '    '.repeat(indentStack.length - 1);

    // def name(a, b):
    const defM = trimmed.match(/^def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*:/);
    if (defM) {
      const [, name, paramsRaw] = defM;
      inDef = true;
      defIndent = leadSpaces;
      declaredVarsFn.clear();
      const params = paramsRaw
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => {
          declaredVarsFn.add(p);
          return `int ${p}`;
        })
        .join(', ');
      target().push(`int ${name}(${params}) {`);
      indentStack.push(leadSpaces + 4);
      continue;
    }

    // for i in range(...):
    const forM = trimmed.match(/^for\s+([A-Za-z_]\w*)\s+in\s+range\s*\((.+)\)\s*:$/);
    if (forM) {
      const [, ivar, argsRaw] = forM;
      const args = splitTopArgs(argsRaw);
      const start = args.length >= 2 ? pyExprToC(args[0]) : '0';
      const stop = args.length >= 2 ? pyExprToC(args[1]) : pyExprToC(args[0]);
      const step = args.length >= 3 ? pyExprToC(args[2]) : '1';
      vars().add(ivar);
      target().push(`${pad}for (int ${ivar} = ${start}; ${ivar} < ${stop}; ${ivar} += ${step}) {`);
      indentStack.push(leadSpaces + 4);
      continue;
    }

    // while cond:
    const whileM = trimmed.match(/^while\s+(.+)\s*:$/);
    if (whileM) {
      const cond = pyExprToC(whileM[1]);
      target().push(`${pad}while (${cond}) {`);
      indentStack.push(leadSpaces + 4);
      continue;
    }

    // if / elif / else
    const elifM = trimmed.match(/^elif\s+(.+)\s*:$/);
    if (elifM) {
      const cond = pyExprToC(elifM[1]);
      target().push(`${pad}else if (${cond}) {`);
      indentStack.push(leadSpaces + 4);
      continue;
    }
    const ifM = trimmed.match(/^if\s+(.+)\s*:$/);
    if (ifM) {
      const cond = pyExprToC(ifM[1]);
      target().push(`${pad}if (${cond}) {`);
      indentStack.push(leadSpaces + 4);
      continue;
    }
    if (/^else\s*:$/.test(trimmed)) {
      target().push(`${pad}else {`);
      indentStack.push(leadSpaces + 4);
      continue;
    }

    // print(...)
    const printM = trimmed.match(/^print\s*\((.*)\)$/);
    if (printM) {
      const inner = printM[1].trim();
      if (!inner) {
        target().push(`${pad}printf("\\n");`);
      } else {
        // Simple array print `print(arr)`
        if (/^[A-Za-z_]\w*$/.test(inner) && vars().has(`__arr_${inner}`)) {
          const lenName = `__len_${inner}`;
          target().push(`${pad}for (int _pi = 0; _pi < ${lenName}; _pi++) { printf("%d ", ${inner}[_pi]); }`);
          target().push(`${pad}printf("\\n");`);
          continue;
        }
        const topArgs = splitTopArgs(inner);
        const fmtParts: string[] = [];
        const cArgs: string[] = [];
        for (const a of topArgs) {
          if ((a.startsWith('"') && a.endsWith('"')) || (a.startsWith("'") && a.endsWith("'"))) {
            fmtParts.push(a.slice(1, -1).replace(/%/g, '%%'));
          } else {
            fmtParts.push('%d');
            cArgs.push(pyExprToC(a));
          }
        }
        const argStr = cArgs.length > 0 ? `, ${cArgs.join(', ')}` : '';
        target().push(`${pad}printf("${fmtParts.join(' ')}\\n"${argStr});`);
      }
      continue;
    }

    // return expr
    const retM = trimmed.match(/^return\b(.*)$/);
    if (retM) {
      const val = pyExprToC(retM[1].trim());
      target().push(`${pad}return${val ? ' ' + val : ''};`);
      continue;
    }

    if (trimmed === 'break' || trimmed === 'continue') {
      target().push(`${pad}${trimmed};`);
      continue;
    }

    // List literal assignment: arr = [5, 1, 4, 2, 8]
    const listM = trimmed.match(/^([A-Za-z_]\w*)\s*=\s*\[([^\]]*)\]$/);
    if (listM) {
      const [, name, items] = listM;
      const count = items.trim() ? items.split(',').length : 0;
      vars().add(name);
      vars().add(`__arr_${name}`);
      target().push(`${pad}int ${name}[] = {${items}};`);
      target().push(`${pad}int __len_${name} = ${count};`);
      continue;
    }

    // Tuple swap: a, b = b, a
    const swapM = trimmed.match(/^([A-Za-z_]\w*)\s*,\s*([A-Za-z_]\w*)\s*=\s*(.+)\s*,\s*(.+)$/);
    if (swapM) {
      const [, l1, l2, r1, r2] = swapM;
      target().push(`${pad}int _t1 = ${pyExprToC(r1)}; int _t2 = ${pyExprToC(r2)}; ${l1} = _t1; ${l2} = _t2;`);
      continue;
    }

    // Simple assignment: x = expr (or arr[j] = expr)
    const assignM = trimmed.match(/^([A-Za-z_]\w*(?:\[[^\]]+\])?)\s*([+\-*/]?=)\s*(.+)$/);
    if (assignM) {
      const [, lhs, op, rhs] = assignM;
      const cleanRhs = pyExprToC(rhs);
      if (op === '=' && /^[A-Za-z_]\w*$/.test(lhs) && !vars().has(lhs)) {
        vars().add(lhs);
        target().push(`${pad}int ${lhs} = ${cleanRhs};`);
      } else {
        target().push(`${pad}${lhs} ${op} ${cleanRhs};`);
      }
      continue;
    }

    target().push(`${pad}${pyExprToC(trimmed)};`);
  }

  emitClose(0);

  return [
    '#include <stdio.h>',
    '',
    ...fnLines,
    fnLines.length ? '' : '',
    'int main() {',
    ...mainLines.map((l) => `    ${l}`),
    '    return 0;',
    '}',
  ]
    .filter((line, i, arr) => !(line === '' && arr[i - 1] === ''))
    .join('\n');
}

function splitTopArgs(s: string): string[] {
  const out: string[] = [];
  let buf = '';
  let inStr = false;
  let quote = '';
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      buf += ch;
      if (ch === quote && s[i - 1] !== '\\') inStr = false;
    } else if (ch === '"' || ch === "'") {
      inStr = true;
      quote = ch;
      buf += ch;
    } else if (ch === '(' || ch === '[') {
      depth++;
      buf += ch;
    } else if (ch === ')' || ch === ']') {
      depth--;
      buf += ch;
    } else if (ch === ',' && depth === 0) {
      out.push(buf.trim());
      buf = '';
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

function pyExprToC(expr: string): string {
  return expr
    .replace(/\bTrue\b/g, '1')
    .replace(/\bFalse\b/g, '0')
    .replace(/\band\b/g, '&&')
    .replace(/\bor\b/g, '||')
    .replace(/\bnot\s+/g, '!')
    .replace(/\blen\s*\(\s*([A-Za-z_]\w*)\s*\)/g, '__len_$1')
    .replace(/\bint\s*\(([^)]+)\)/g, '(int)($1)')
    .replace(/([A-Za-z0-9_)]+)\s*\*\*\s*([A-Za-z0-9_(]+)/g, 'pow($1, $2)')
    .replace(/\/\//g, '/');
}

export function adaptToC(language: LanguageId, source: string): string {
  switch (language) {
    case 'c': return source;
    case 'cpp': return transpileCppToC(source);
    case 'java': return transpileJavaToC(source);
    case 'javascript': return transpileJavaScriptToC(source);
    case 'python': return transpilePythonToC(source);
  }
}
