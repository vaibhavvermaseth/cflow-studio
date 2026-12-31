export type TokenType =
  | 'keyword'
  | 'identifier'
  | 'number'
  | 'string'
  | 'char'
  | 'operator'
  | 'punct'
  | 'eof';

export interface Token {
  type: TokenType;
  value: string;
  line: number;
  col: number;
}

const KEYWORDS = new Set([
  'int', 'long', 'short', 'char', 'float', 'double', 'void', 'unsigned', 'signed',
  'bool', '_Bool', 'size_t', 'ssize_t',
  'int8_t', 'int16_t', 'int32_t', 'int64_t', 'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t',
  'const', 'static', 'struct', 'typedef', 'sizeof',
  'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default',
  'break', 'continue', 'return', 'NULL', 'true', 'false',
]);

const MULTI_OPS = [
  '<<=', '>>=', '...',
  '==', '!=', '<=', '>=', '&&', '||', '++', '--',
  '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=',
  '->', '<<', '>>',
];

const SINGLE_OPS = new Set([
  '+', '-', '*', '/', '%', '=', '<', '>', '!', '&', '|', '^', '~', '?', ':',
]);

const PUNCTS = new Set(['(', ')', '{', '}', '[', ']', ';', ',', '.']);

export interface LexResult {
  tokens: Token[];
  defines: Record<string, string>;
  errors: { line: number; message: string }[];
}

export function tokenizeC(source: string): LexResult {
  const tokens: Token[] = [];
  const defines: Record<string, string> = { NULL: '0' };
  const errors: { line: number; message: string }[] = [];

  let i = 0;
  let line = 1;
  let col = 1;

  const len = source.length;

  const advance = () => {
    const ch = source[i++];
    if (ch === '\n') {
      line++;
      col = 1;
    } else {
      col++;
    }
    return ch;
  };

  while (i < len) {
    const ch = source[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      advance();
      continue;
    }

    // Single-line comment
    if (ch === '/' && source[i + 1] === '/') {
      while (i < len && source[i] !== '\n') advance();
      continue;
    }

    // Block comment
    if (ch === '/' && source[i + 1] === '*') {
      const startLine = line;
      advance();
      advance();
      let closed = false;
      while (i < len) {
        if (source[i] === '*' && source[i + 1] === '/') {
          advance();
          advance();
          closed = true;
          break;
        }
        advance();
      }
      if (!closed) errors.push({ line: startLine, message: 'Unterminated block comment' });
      continue;
    }

    // Preprocessor directive (#include, #define, etc.)
    if (ch === '#' && col === 1) {
      let directive = '';
      while (i < len && source[i] !== '\n') {
        if (source[i] === '\\' && source[i + 1] === '\n') {
          advance();
          advance();
          directive += ' ';
        } else {
          directive += advance();
        }
      }
      const defMatch = directive.match(/^#\s*define\s+([A-Za-z_]\w*)\s+(.+)$/);
      if (defMatch) {
        defines[defMatch[1]] = defMatch[2].trim();
      }
      continue;
    }

    // String literal
    if (ch === '"') {
      const startLine = line;
      const startCol = col;
      advance();
      let val = '';
      while (i < len && source[i] !== '"') {
        if (source[i] === '\\' && i + 1 < len) {
          advance();
          const esc = advance();
          switch (esc) {
            case 'n': val += '\n'; break;
            case 't': val += '\t'; break;
            case 'r': val += '\r'; break;
            case '\\': val += '\\'; break;
            case '"': val += '"'; break;
            case "'": val += "'"; break;
            case '0': val += '\0'; break;
            default: val += esc; break;
          }
        } else if (source[i] === '\n') {
          errors.push({ line: startLine, message: 'Unterminated string literal' });
          break;
        } else {
          val += advance();
        }
      }
      if (source[i] === '"') advance();
      tokens.push({ type: 'string', value: val, line: startLine, col: startCol });
      continue;
    }

    // Char literal
    if (ch === "'") {
      const startLine = line;
      const startCol = col;
      advance();
      let val = '';
      if (source[i] === '\\' && i + 1 < len) {
        advance();
        const esc = advance();
        switch (esc) {
          case 'n': val = '\n'; break;
          case 't': val = '\t'; break;
          case '0': val = '\0'; break;
          case '\\': val = '\\'; break;
          case "'": val = "'"; break;
          default: val = esc; break;
        }
      } else if (i < len && source[i] !== "'") {
        val = advance();
      }
      if (source[i] === "'") advance();
      else errors.push({ line: startLine, message: 'Unterminated character literal' });
      tokens.push({ type: 'char', value: val, line: startLine, col: startCol });
      continue;
    }

    // Number literal
    if (/[0-9]/.test(ch)) {
      const startLine = line;
      const startCol = col;
      let val = '';
      if (ch === '0' && (source[i + 1] === 'x' || source[i + 1] === 'X')) {
        val += advance() + advance();
        while (i < len && /[0-9a-fA-F]/.test(source[i])) val += advance();
      } else {
        while (i < len && /[0-9]/.test(source[i])) val += advance();
        if (source[i] === '.' && /[0-9]/.test(source[i + 1] ?? '')) {
          val += advance();
          while (i < len && /[0-9]/.test(source[i])) val += advance();
        }
        if ((source[i] === 'e' || source[i] === 'E')) {
          val += advance();
          if (source[i] === '+' || source[i] === '-') val += advance();
          while (i < len && /[0-9]/.test(source[i])) val += advance();
        }
      }
      // Suffixes like f, u, l, ll
      while (i < len && /[fFuUlL]/.test(source[i])) advance();
      tokens.push({ type: 'number', value: val, line: startLine, col: startCol });
      continue;
    }

    // Identifier / keyword
    if (/[A-Za-z_]/.test(ch)) {
      const startLine = line;
      const startCol = col;
      let val = '';
      while (i < len && /[A-Za-z0-9_]/.test(source[i])) val += advance();

      // Simple object-like #define substitution for numeric/string macros
      if (Object.prototype.hasOwnProperty.call(defines, val) && val !== 'NULL') {
        const rep = defines[val];
        if (/^-?[0-9]+(\.[0-9]+)?$/.test(rep)) {
          tokens.push({ type: 'number', value: rep, line: startLine, col: startCol });
          continue;
        }
      }

      tokens.push({
        type: KEYWORDS.has(val) ? 'keyword' : 'identifier',
        value: val,
        line: startLine,
        col: startCol,
      });
      continue;
    }

    // Multi-char operators
    const startLine = line;
    const startCol = col;
    let matched = false;
    for (const op of MULTI_OPS) {
      if (source.startsWith(op, i)) {
        for (let k = 0; k < op.length; k++) advance();
        tokens.push({ type: 'operator', value: op, line: startLine, col: startCol });
        matched = true;
        break;
      }
    }
    if (matched) continue;

    if (SINGLE_OPS.has(ch)) {
      advance();
      tokens.push({ type: 'operator', value: ch, line: startLine, col: startCol });
      continue;
    }

    if (PUNCTS.has(ch)) {
      advance();
      tokens.push({ type: 'punct', value: ch, line: startLine, col: startCol });
      continue;
    }

    errors.push({ line, message: `Unexpected character '${ch}'` });
    advance();
  }

  tokens.push({ type: 'eof', value: '', line, col });
  return { tokens, defines, errors };
}
