import { LanguageId } from '../types';

export interface CompletionItem {
  label: string;
  kind: 'keyword' | 'type' | 'builtin' | 'snippet' | 'variable' | 'function';
  insertText: string;
  detail: string;
  /** Cursor offset from start of insertText (defaults to end) */
  cursorOffset?: number;
}

export interface LanguageSpec {
  id: LanguageId;
  label: string;
  shortLabel: string;
  ext: string;
  commentPrefix: string;
  braceStyle: boolean;
  keywords: string[];
  types: string[];
  builtins: string[];
  snippets: CompletionItem[];
}

export const LANGUAGES: LanguageSpec[] = [
  {
    id: 'c',
    label: 'C',
    shortLabel: 'C',
    ext: '.c',
    commentPrefix: '//',
    braceStyle: true,
    keywords: [
      'include', 'define', 'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default',
      'break', 'continue', 'return', 'sizeof', 'struct', 'typedef', 'const', 'static', 'NULL',
    ],
    types: ['int', 'long', 'short', 'char', 'float', 'double', 'void', 'unsigned', 'signed'],
    builtins: ['printf', 'scanf', 'puts', 'putchar', 'malloc', 'calloc', 'free', 'sqrt', 'abs'],
    snippets: [
      { label: 'main', kind: 'snippet', insertText: 'int main() {\n    \n    return 0;\n}', detail: 'C main() template', cursorOffset: 17 },
      { label: 'fori', kind: 'snippet', insertText: 'for (int i = 0; i < n; i++) {\n    \n}', detail: 'for loop (0..n-1)', cursorOffset: 34 },
      { label: 'while', kind: 'snippet', insertText: 'while (cond) {\n    \n}', detail: 'while loop', cursorOffset: 7 },
      { label: 'ifelse', kind: 'snippet', insertText: 'if (cond) {\n    \n} else {\n    \n}', detail: 'if / else block', cursorOffset: 4 },
      { label: 'printf', kind: 'snippet', insertText: 'printf("%d\\n", val);', detail: 'print integer', cursorOffset: 15 },
    ],
  },
  {
    id: 'cpp',
    label: 'C++',
    shortLabel: 'C++',
    ext: '.cpp',
    commentPrefix: '//',
    braceStyle: true,
    keywords: [
      'include', 'using', 'namespace', 'std', 'if', 'else', 'for', 'while', 'do', 'switch',
      'case', 'default', 'break', 'continue', 'return', 'const', 'static', 'class', 'struct',
      'public', 'private', 'true', 'false', 'nullptr', 'endl',
    ],
    types: ['int', 'long', 'double', 'float', 'char', 'bool', 'string', 'void', 'auto', 'vector'],
    builtins: ['cout', 'cin', 'printf', 'scanf', 'abs', 'sqrt', 'max', 'min'],
    snippets: [
      { label: 'main', kind: 'snippet', insertText: 'int main() {\n    \n    return 0;\n}', detail: 'C++ main() template', cursorOffset: 17 },
      { label: 'cout', kind: 'snippet', insertText: 'cout << val << endl;', detail: 'print with cout', cursorOffset: 8 },
      { label: 'fori', kind: 'snippet', insertText: 'for (int i = 0; i < n; i++) {\n    \n}', detail: 'for loop (0..n-1)', cursorOffset: 34 },
      { label: 'while', kind: 'snippet', insertText: 'while (cond) {\n    \n}', detail: 'while loop', cursorOffset: 7 },
      { label: 'ifelse', kind: 'snippet', insertText: 'if (cond) {\n    \n} else {\n    \n}', detail: 'if / else block', cursorOffset: 4 },
    ],
  },
  {
    id: 'java',
    label: 'Java',
    shortLabel: 'Java',
    ext: '.java',
    commentPrefix: '//',
    braceStyle: true,
    keywords: [
      'public', 'private', 'protected', 'static', 'final', 'class', 'new', 'return',
      'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default', 'break', 'continue',
      'true', 'false', 'null', 'import',
    ],
    types: ['int', 'long', 'double', 'float', 'char', 'boolean', 'String', 'void'],
    builtins: ['System.out.println', 'System.out.print', 'Math.sqrt', 'Math.abs', 'Math.max', 'Math.min'],
    snippets: [
      { label: 'main', kind: 'snippet', insertText: 'public static void main(String[] args) {\n    \n}', detail: 'Java main method', cursorOffset: 45 },
      { label: 'sout', kind: 'snippet', insertText: 'System.out.println(val);', detail: 'println to console', cursorOffset: 19 },
      { label: 'fori', kind: 'snippet', insertText: 'for (int i = 0; i < n; i++) {\n    \n}', detail: 'for loop (0..n-1)', cursorOffset: 34 },
      { label: 'while', kind: 'snippet', insertText: 'while (cond) {\n    \n}', detail: 'while loop', cursorOffset: 7 },
      { label: 'ifelse', kind: 'snippet', insertText: 'if (cond) {\n    \n} else {\n    \n}', detail: 'if / else block', cursorOffset: 4 },
    ],
  },
  {
    id: 'javascript',
    label: 'JavaScript',
    shortLabel: 'JS',
    ext: '.js',
    commentPrefix: '//',
    braceStyle: true,
    keywords: [
      'function', 'let', 'const', 'var', 'if', 'else', 'for', 'while', 'do', 'switch',
      'case', 'default', 'break', 'continue', 'return', 'true', 'false', 'null', 'undefined',
    ],
    types: ['Array', 'Math', 'Number', 'String', 'Boolean', 'Object'],
    builtins: ['console.log', 'Math.floor', 'Math.sqrt', 'Math.abs', 'Math.max', 'Math.min', 'parseInt'],
    snippets: [
      { label: 'log', kind: 'snippet', insertText: 'console.log(val);', detail: 'log to console', cursorOffset: 12 },
      { label: 'fn', kind: 'snippet', insertText: 'function name(arg) {\n    \n}', detail: 'function declaration', cursorOffset: 9 },
      { label: 'fori', kind: 'snippet', insertText: 'for (let i = 0; i < n; i++) {\n    \n}', detail: 'for loop (0..n-1)', cursorOffset: 34 },
      { label: 'while', kind: 'snippet', insertText: 'while (cond) {\n    \n}', detail: 'while loop', cursorOffset: 7 },
      { label: 'ifelse', kind: 'snippet', insertText: 'if (cond) {\n    \n} else {\n    \n}', detail: 'if / else block', cursorOffset: 4 },
    ],
  },
  {
    id: 'python',
    label: 'Python',
    shortLabel: 'Py',
    ext: '.py',
    commentPrefix: '#',
    braceStyle: false,
    keywords: [
      'def', 'return', 'if', 'elif', 'else', 'for', 'while', 'in', 'range', 'break',
      'continue', 'pass', 'and', 'or', 'not', 'True', 'False', 'None', 'import', 'from',
    ],
    types: ['int', 'float', 'str', 'bool', 'list', 'dict', 'tuple'],
    builtins: ['print', 'len', 'range', 'abs', 'max', 'min', 'sum', 'int', 'str', 'input'],
    snippets: [
      { label: 'def', kind: 'snippet', insertText: 'def name(arg):\n    return arg', detail: 'function definition', cursorOffset: 4 },
      { label: 'forr', kind: 'snippet', insertText: 'for i in range(n):\n    ', detail: 'for i in range(n)', cursorOffset: 15 },
      { label: 'while', kind: 'snippet', insertText: 'while cond:\n    ', detail: 'while loop', cursorOffset: 6 },
      { label: 'ifelse', kind: 'snippet', insertText: 'if cond:\n    \nelse:\n    ', detail: 'if / else block', cursorOffset: 3 },
      { label: 'print', kind: 'snippet', insertText: 'print(val)', detail: 'print output', cursorOffset: 6 },
    ],
  },
];

export function getLanguageSpec(id: LanguageId): LanguageSpec {
  return LANGUAGES.find((l) => l.id === id) ?? LANGUAGES[0];
}

/**
 * Extracts user-defined variables & functions from the active buffer for
 * live VS Code-style autocomplete suggestions.
 */
export function getCompletions(
  language: LanguageId,
  code: string,
  prefix: string
): CompletionItem[] {
  const spec = getLanguageSpec(language);
  const low = prefix.toLowerCase();
  const seen = new Set<string>();
  const items: CompletionItem[] = [];

  const push = (item: CompletionItem) => {
    if (seen.has(item.label)) return;
    if (low && !item.label.toLowerCase().includes(low)) return;
    seen.add(item.label);
    items.push(item);
  };

  // Extract identifiers already declared in user code
  const varSet = new Set<string>();
  const fnSet = new Set<string>();

  if (language === 'python') {
    for (const m of code.matchAll(/^\s*def\s+([A-Za-z_]\w*)\s*\(/gm)) fnSet.add(m[1]);
    for (const m of code.matchAll(/^\s*([A-Za-z_]\w*)\s*=/gm)) varSet.add(m[1]);
    for (const m of code.matchAll(/\bfor\s+([A-Za-z_]\w*)\s+in\b/g)) varSet.add(m[1]);
  } else {
    for (const m of code.matchAll(/\b(?:function|void|int|long|double|float|char|bool|boolean|String)\s+([A-Za-z_]\w*)\s*\(/g)) {
      fnSet.add(m[1]);
    }
    for (const m of code.matchAll(/\b(?:int|long|double|float|char|bool|boolean|String|let|const|var|auto)\s+([A-Za-z_]\w*)/g)) {
      if (m[1] !== 'main') varSet.add(m[1]);
    }
  }

  for (const sn of spec.snippets) push(sn);
  for (const fn of fnSet) push({ label: fn, kind: 'function', insertText: `${fn}()`, detail: 'function', cursorOffset: fn.length + 1 });
  for (const v of varSet) push({ label: v, kind: 'variable', insertText: v, detail: 'variable' });
  for (const b of spec.builtins) push({ label: b, kind: 'builtin', insertText: b, detail: 'built-in' });
  for (const t of spec.types) push({ label: t, kind: 'type', insertText: t, detail: 'type' });
  for (const k of spec.keywords) push({ label: k, kind: 'keyword', insertText: k, detail: 'keyword' });

  // Sort prefix matches first
  items.sort((a, b) => {
    const ap = a.label.toLowerCase().startsWith(low) ? 0 : 1;
    const bp = b.label.toLowerCase().startsWith(low) ? 0 : 1;
    if (ap !== bp) return ap - bp;
    const kindOrder: Record<CompletionItem['kind'], number> = {
      snippet: 0,
      variable: 1,
      function: 2,
      builtin: 3,
      type: 4,
      keyword: 5,
    };
    return kindOrder[a.kind] - kindOrder[b.kind] || a.label.localeCompare(b.label);
  });

  return items.slice(0, 10);
}
