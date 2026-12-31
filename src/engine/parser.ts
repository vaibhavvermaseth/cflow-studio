import { Token, tokenizeC } from './lexer';

export interface TypeSpec {
  base: string;       // e.g. 'int', 'double', 'char', 'void', 'float', 'long'
  pointerDepth: number;
}

export interface StructFieldSpec {
  type: TypeSpec;
  name: string;
}

export interface ProgramNode {
  kind: 'Program';
  functions: FunctionDef[];
  globals: VarDeclStmt[];
  structDefs?: Record<string, StructFieldSpec[]>;
}

export interface ParamSpec {
  type: TypeSpec;
  name: string;
  isArray: boolean;
  arraySize?: ExprNode;
}

export interface FunctionDef {
  kind: 'FunctionDef';
  returnType: TypeSpec;
  name: string;
  params: ParamSpec[];
  body: BlockStmt;
  line: number;
  endLine: number;
}

export type StmtNode =
  | BlockStmt
  | VarDeclStmt
  | ExprStmt
  | IfStmt
  | ForStmt
  | WhileStmt
  | DoWhileStmt
  | SwitchStmt
  | ReturnStmt
  | BreakStmt
  | ContinueStmt
  | EmptyStmt;

export interface BlockStmt {
  kind: 'Block';
  statements: StmtNode[];
  line: number;
  endLine: number;
}

export interface VarDeclarator {
  name: string;
  pointerDepth: number;
  arraySize?: ExprNode;
  isUnsizedArray?: boolean;
  init?: ExprNode;
  initList?: ExprNode[];
}

export interface VarDeclStmt {
  kind: 'VarDecl';
  baseType: string;
  declarations: VarDeclarator[];
  line: number;
}

export interface ExprStmt {
  kind: 'ExprStmt';
  expr: ExprNode;
  line: number;
}

export interface IfStmt {
  kind: 'If';
  cond: ExprNode;
  thenBranch: StmtNode;
  elseBranch?: StmtNode;
  line: number;
}

export interface ForStmt {
  kind: 'For';
  init?: VarDeclStmt | ExprNode;
  cond?: ExprNode;
  update?: ExprNode;
  body: StmtNode;
  line: number;
}

export interface WhileStmt {
  kind: 'While';
  cond: ExprNode;
  body: StmtNode;
  line: number;
}

export interface DoWhileStmt {
  kind: 'DoWhile';
  body: StmtNode;
  cond: ExprNode;
  line: number;
}

export interface SwitchCase {
  value: ExprNode | null; // null = default
  statements: StmtNode[];
  line: number;
}

export interface SwitchStmt {
  kind: 'Switch';
  expr: ExprNode;
  cases: SwitchCase[];
  line: number;
}

export interface ReturnStmt {
  kind: 'Return';
  value?: ExprNode;
  line: number;
}

export interface BreakStmt {
  kind: 'Break';
  line: number;
}

export interface ContinueStmt {
  kind: 'Continue';
  line: number;
}

export interface EmptyStmt {
  kind: 'Empty';
  line: number;
}

export type ExprNode =
  | NumberLiteral
  | CharLiteral
  | StringLiteral
  | IdentifierExpr
  | UnaryExpr
  | UpdateExpr
  | BinaryExpr
  | LogicalExpr
  | AssignExpr
  | TernaryExpr
  | CallExpr
  | IndexExpr
  | MemberExpr
  | CastExpr
  | SizeofExpr;

export interface NumberLiteral { kind: 'Number'; value: number; raw: string; isFloat: boolean; line: number; }
export interface CharLiteral { kind: 'Char'; value: string; code: number; line: number; }
export interface StringLiteral { kind: 'String'; value: string; line: number; }
export interface IdentifierExpr { kind: 'Identifier'; name: string; line: number; }
export interface UnaryExpr { kind: 'Unary'; op: string; arg: ExprNode; line: number; }
export interface UpdateExpr { kind: 'Update'; op: '++' | '--'; prefix: boolean; arg: ExprNode; line: number; }
export interface BinaryExpr { kind: 'Binary'; op: string; left: ExprNode; right: ExprNode; line: number; }
export interface LogicalExpr { kind: 'Logical'; op: '&&' | '||'; left: ExprNode; right: ExprNode; line: number; }
export interface AssignExpr { kind: 'Assign'; op: string; left: ExprNode; right: ExprNode; line: number; }
export interface TernaryExpr { kind: 'Ternary'; cond: ExprNode; consequent: ExprNode; alternate: ExprNode; line: number; }
export interface CallExpr { kind: 'Call'; callee: string; args: ExprNode[]; line: number; }
export interface IndexExpr { kind: 'Index'; array: ExprNode; index: ExprNode; line: number; }
export interface MemberExpr { kind: 'Member'; object: ExprNode; property: string; arrow: boolean; line: number; }
export interface CastExpr { kind: 'Cast'; targetType: TypeSpec; expr: ExprNode; line: number; }
export interface SizeofExpr { kind: 'Sizeof'; targetType?: TypeSpec; expr?: ExprNode; line: number; }

export interface ParseResult {
  program: ProgramNode | null;
  errors: { line: number; message: string }[];
}

const TYPE_KEYWORDS = new Set([
  'int', 'long', 'short', 'char', 'float', 'double', 'void', 'unsigned', 'signed',
  'bool', '_Bool', 'size_t', 'ssize_t',
  'int8_t', 'int16_t', 'int32_t', 'int64_t', 'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t',
  'const', 'static',
]);

const ASSIGN_OPS = new Set([
  '=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=',
]);

export function parseC(source: string): ParseResult {
  const lex = tokenizeC(source);
  const errors = [...lex.errors];
  const tokens = lex.tokens;
  let pos = 0;

  const peek = (offset = 0): Token => tokens[pos + offset] ?? tokens[tokens.length - 1];
  const advance = (): Token => tokens[pos++] ?? tokens[tokens.length - 1];
  const match = (value: string): boolean => {
    if (peek().value === value) {
      advance();
      return true;
    }
    return false;
  };
  const expect = (value: string, ctx?: string): Token => {
    const t = peek();
    if (t.value === value) return advance();
    errors.push({
      line: t.line,
      message: `Expected '${value}'${ctx ? ` ${ctx}` : ''}, got '${t.value || 'EOF'}'`,
    });
    return t;
  };

  const isTypeStart = (tok: Token): boolean =>
    tok.type === 'keyword' && (TYPE_KEYWORDS.has(tok.value) || tok.value === 'struct');

  const parseTypeBase = (): string => {
    if (peek().value === 'struct') {
      advance();
      const sName = peek().type === 'identifier' ? advance().value : 'anon';
      return `struct ${sName}`;
    }
    const parts: string[] = [];
    while (isTypeStart(peek()) && peek().value !== 'struct') {
      const v = advance().value;
      if (v === 'const' || v === 'static' || v === 'signed') continue;
      parts.push(v);
    }
    if (parts.length === 0) return 'int';
    if (parts.includes('double')) return 'double';
    if (parts.includes('float')) return 'float';
    if (parts.includes('char') || parts.includes('int8_t') || parts.includes('uint8_t')) return 'char';
    if (parts.includes('void')) return 'void';
    if (parts.includes('long') || parts.includes('size_t') || parts.includes('ssize_t') || parts.includes('int64_t') || parts.includes('uint64_t')) return 'long';
    if (parts.includes('short') || parts.includes('int16_t') || parts.includes('uint16_t')) return 'short';
    return 'int';
  };

  const parsePointerDepth = (): number => {
    let depth = 0;
    while (peek().value === '*') {
      advance();
      depth++;
    }
    return depth;
  };

  const parseTypeSpec = (): TypeSpec => {
    const base = parseTypeBase();
    const pointerDepth = parsePointerDepth();
    return { base, pointerDepth };
  };

  const parseProgram = (): ProgramNode => {
    const functions: FunctionDef[] = [];
    const globals: VarDeclStmt[] = [];
    const structDefs: Record<string, StructFieldSpec[]> = {};

    while (peek().type !== 'eof') {
      if (peek().value === ';') {
        advance();
        continue;
      }

      const startLine = peek().line;
      // Gracefully skip typedef declarations
      if (peek().value === 'typedef') {
        advance();
        let depth = 0;
        while (peek().type !== 'eof') {
          const v = advance().value;
          if (v === '{') depth++;
          else if (v === '}') depth = Math.max(0, depth - 1);
          else if (v === ';' && depth === 0) break;
        }
        continue;
      }
      // Handle `struct Name { ... };` definition while allowing `struct Name* fn(...)` / `struct Name x;`
      if (peek().value === 'struct' && peek(1).type === 'identifier' && peek(2).value === '{') {
        advance(); // struct
        const sName = advance().value;
        advance(); // {
        const fields: StructFieldSpec[] = [];
        while (peek().type !== 'eof' && peek().value !== '}') {
          if (peek().value === ';') { advance(); continue; }
          if (!isTypeStart(peek())) { advance(); continue; }
          const fBase = parseTypeBase();
          do {
            const fPtr = parsePointerDepth();
            const fName = peek().type === 'identifier' ? advance().value : '';
            if (fName) fields.push({ type: { base: fBase, pointerDepth: fPtr }, name: fName });
            if (match('[')) { while (peek().type !== 'eof' && peek().value !== ']') advance(); match(']'); }
          } while (match(','));
          match(';');
        }
        expect('}', `to close struct ${sName}`);
        match(';');
        structDefs[sName] = fields;
        continue;
      }
      if (!isTypeStart(peek())) {
        errors.push({ line: startLine, message: `Unexpected top-level token '${peek().value}'` });
        advance();
        continue;
      }

      const baseType = parseTypeBase();
      const pointerDepth = parsePointerDepth();
      const nameTok = peek();
      if (nameTok.type !== 'identifier') {
        errors.push({ line: nameTok.line, message: `Expected function or variable name, got '${nameTok.value}'` });
        while (peek().type !== 'eof' && peek().value !== ';' && peek().value !== '}') advance();
        match(';');
        continue;
      }
      advance();

      if (peek().value === '(') {
        // Function definition or prototype
        advance();
        const params: ParamSpec[] = [];
        if (peek().value !== ')') {
          if (peek().value === 'void' && peek(1).value === ')') {
            advance();
          } else {
            while (peek().type !== 'eof' && peek().value !== ')') {
              const pType = parseTypeSpec();
              let pName = '';
              let isArray = false;
              let arraySize: ExprNode | undefined;
              if (peek().type === 'identifier') {
                pName = advance().value;
              }
              if (match('[')) {
                isArray = true;
                if (peek().value !== ']') {
                  arraySize = parseExpression();
                }
                expect(']', 'in array parameter');
              }
              params.push({ type: pType, name: pName, isArray, arraySize });
              if (!match(',')) break;
            }
          }
        }
        expect(')', 'after parameter list');
        if (match(';')) {
          // Forward prototype — ignore safely
          continue;
        }
        const body = parseBlock();
        functions.push({
          kind: 'FunctionDef',
          returnType: { base: baseType, pointerDepth },
          name: nameTok.value,
          params,
          body,
          line: startLine,
          endLine: body.endLine,
        });
      } else {
        // Global variable declaration
        const declarations: VarDeclarator[] = [];
        declarations.push(parseDeclaratorAfterName(nameTok.value, pointerDepth));
        while (match(',')) {
          const ptr = parsePointerDepth();
          const n = peek();
          if (n.type !== 'identifier') {
            errors.push({ line: n.line, message: `Expected identifier in declaration` });
            break;
          }
          advance();
          declarations.push(parseDeclaratorAfterName(n.value, ptr));
        }
        expect(';', 'at end of global declaration');
        globals.push({ kind: 'VarDecl', baseType, declarations, line: startLine });
      }
    }

    return { kind: 'Program', functions, globals, structDefs };
  };

  const parseDeclaratorAfterName = (name: string, pointerDepth: number): VarDeclarator => {
    let arraySize: ExprNode | undefined;
    let isUnsizedArray = false;
    if (match('[')) {
      if (peek().value !== ']') {
        arraySize = parseExpression();
      } else {
        isUnsizedArray = true;
      }
      expect(']', 'after array size');
    }
    let init: ExprNode | undefined;
    let initList: ExprNode[] | undefined;
    if (match('=')) {
      if (match('{')) {
        initList = [];
        if (peek().value !== '}') {
          while (peek().type !== 'eof' && peek().value !== '}') {
            initList.push(parseAssignment());
            if (!match(',')) break;
          }
        }
        expect('}', 'at end of initializer list');
      } else if ((arraySize || isUnsizedArray) && peek().type === 'string') {
        // char s[] = "hello"; -> list of character codes + '\0'
        const strTok = advance();
        initList = [];
        for (let k = 0; k < strTok.value.length; k++) {
          const ch = strTok.value[k];
          initList.push({ kind: 'Char', value: ch, code: ch.charCodeAt(0), line: strTok.line });
        }
        initList.push({ kind: 'Char', value: '\0', code: 0, line: strTok.line });
      } else {
        init = parseAssignment();
      }
    }
    return { name, pointerDepth, arraySize, isUnsizedArray, init, initList };
  };

  const parseBlock = (): BlockStmt => {
    const startLine = peek().line;
    expect('{', 'to start block');
    const statements: StmtNode[] = [];
    while (peek().type !== 'eof' && peek().value !== '}') {
      const before = pos;
      statements.push(parseStatement());
      if (pos === before) {
        errors.push({ line: peek().line, message: `Unexpected token '${peek().value}'` });
        advance();
      }
    }
    const endTok = expect('}', 'to close block');
    return { kind: 'Block', statements, line: startLine, endLine: endTok.line };
  };

  const parseVarDecl = (consumeSemi = true): VarDeclStmt => {
    const startLine = peek().line;
    const baseType = parseTypeBase();
    const declarations: VarDeclarator[] = [];
    do {
      const ptr = parsePointerDepth();
      const nameTok = peek();
      if (nameTok.type !== 'identifier') {
        errors.push({ line: nameTok.line, message: `Expected variable name, got '${nameTok.value}'` });
        break;
      }
      advance();
      declarations.push(parseDeclaratorAfterName(nameTok.value, ptr));
    } while (match(','));
    if (consumeSemi) expect(';', 'after variable declaration');
    return { kind: 'VarDecl', baseType, declarations, line: startLine };
  };

  const parseStatement = (): StmtNode => {
    const tok = peek();
    if (tok.value === ';') {
      advance();
      return { kind: 'Empty', line: tok.line };
    }
    if (tok.value === '{') return parseBlock();
    if (isTypeStart(tok)) return parseVarDecl(true);
    if (tok.type === 'keyword') {
      switch (tok.value) {
        case 'if': return parseIf();
        case 'for': return parseFor();
        case 'while': return parseWhile();
        case 'do': return parseDoWhile();
        case 'switch': return parseSwitch();
        case 'return': {
          advance();
          let value: ExprNode | undefined;
          if (peek().value !== ';') value = parseExpression();
          expect(';', 'after return');
          return { kind: 'Return', value, line: tok.line };
        }
        case 'break': {
          advance();
          expect(';', 'after break');
          return { kind: 'Break', line: tok.line };
        }
        case 'continue': {
          advance();
          expect(';', 'after continue');
          return { kind: 'Continue', line: tok.line };
        }
      }
    }
    const expr = parseExpression();
    expect(';', 'after expression statement');
    return { kind: 'ExprStmt', expr, line: tok.line };
  };

  const parseIf = (): IfStmt => {
    const line = advance().line;
    expect('(', "after 'if'");
    const cond = parseExpression();
    expect(')', "after 'if' condition");
    const thenBranch = parseStatement();
    let elseBranch: StmtNode | undefined;
    if (match('else')) {
      elseBranch = parseStatement();
    }
    return { kind: 'If', cond, thenBranch, elseBranch, line };
  };

  const parseFor = (): ForStmt => {
    const line = advance().line;
    expect('(', "after 'for'");
    let init: VarDeclStmt | ExprNode | undefined;
    if (peek().value !== ';') {
      if (isTypeStart(peek())) {
        init = parseVarDecl(false);
      } else {
        init = parseExpression();
      }
    }
    expect(';', "after 'for' init");
    let cond: ExprNode | undefined;
    if (peek().value !== ';') {
      cond = parseExpression();
    }
    expect(';', "after 'for' condition");
    let update: ExprNode | undefined;
    if (peek().value !== ')') {
      update = parseExpression();
    }
    expect(')', "after 'for' header");
    const body = parseStatement();
    return { kind: 'For', init, cond, update, body, line };
  };

  const parseWhile = (): WhileStmt => {
    const line = advance().line;
    expect('(', "after 'while'");
    const cond = parseExpression();
    expect(')', "after 'while' condition");
    const body = parseStatement();
    return { kind: 'While', cond, body, line };
  };

  const parseDoWhile = (): DoWhileStmt => {
    const line = advance().line;
    const body = parseStatement();
    expect('while', "after 'do' body");
    expect('(', "after 'while' in do-while");
    const cond = parseExpression();
    expect(')', "after do-while condition");
    expect(';', 'after do-while');
    return { kind: 'DoWhile', body, cond, line };
  };

  const parseSwitch = (): SwitchStmt => {
    const line = advance().line;
    expect('(', "after 'switch'");
    const expr = parseExpression();
    expect(')', "after 'switch' expression");
    expect('{', "to open 'switch' body");
    const cases: SwitchCase[] = [];
    while (peek().type !== 'eof' && peek().value !== '}') {
      if (peek().value === 'case') {
        const cLine = advance().line;
        const val = parseExpression();
        expect(':', "after 'case' value");
        const stmts: StmtNode[] = [];
        while (
          peek().type !== 'eof' &&
          peek().value !== 'case' &&
          peek().value !== 'default' &&
          peek().value !== '}'
        ) {
          stmts.push(parseStatement());
        }
        cases.push({ value: val, statements: stmts, line: cLine });
      } else if (peek().value === 'default') {
        const dLine = advance().line;
        expect(':', "after 'default'");
        const stmts: StmtNode[] = [];
        while (
          peek().type !== 'eof' &&
          peek().value !== 'case' &&
          peek().value !== 'default' &&
          peek().value !== '}'
        ) {
          stmts.push(parseStatement());
        }
        cases.push({ value: null, statements: stmts, line: dLine });
      } else {
        errors.push({ line: peek().line, message: `Expected 'case' or 'default' in switch` });
        advance();
      }
    }
    expect('}', "to close 'switch'");
    return { kind: 'Switch', expr, cases, line };
  };

  // Expressions (C precedence climbing)
  const parseExpression = (): ExprNode => {
    let expr = parseAssignment();
    while (match(',')) {
      const right = parseAssignment();
      expr = { kind: 'Binary', op: ',', left: expr, right, line: expr.line };
    }
    return expr;
  };

  const parseAssignment = (): ExprNode => {
    const left = parseTernary();
    if (peek().type === 'operator' && ASSIGN_OPS.has(peek().value)) {
      const op = advance().value;
      const right = parseAssignment();
      return { kind: 'Assign', op, left, right, line: left.line };
    }
    return left;
  };

  const parseTernary = (): ExprNode => {
    const cond = parseLogicalOr();
    if (match('?')) {
      const consequent = parseExpression();
      expect(':', 'in ternary operator');
      const alternate = parseTernary();
      return { kind: 'Ternary', cond, consequent, alternate, line: cond.line };
    }
    return cond;
  };

  const parseBinaryLeft = (next: () => ExprNode, ops: Set<string>): ExprNode => {
    let left = next();
    while (peek().type === 'operator' && ops.has(peek().value)) {
      const op = advance().value;
      const right = next();
      left = { kind: 'Binary', op, left, right, line: left.line };
    }
    return left;
  };

  const parseLogicalOr = (): ExprNode => {
    let left = parseLogicalAnd();
    while (match('||')) {
      const right = parseLogicalAnd();
      left = { kind: 'Logical', op: '||', left, right, line: left.line };
    }
    return left;
  };

  const parseLogicalAnd = (): ExprNode => {
    let left = parseBitOr();
    while (match('&&')) {
      const right = parseBitOr();
      left = { kind: 'Logical', op: '&&', left, right, line: left.line };
    }
    return left;
  };

  const parseBitOr = () => parseBinaryLeft(parseBitXor, new Set(['|']));
  const parseBitXor = () => parseBinaryLeft(parseBitAnd, new Set(['^']));
  const parseBitAnd = () => parseBinaryLeft(parseEquality, new Set(['&']));
  const parseEquality = () => parseBinaryLeft(parseRelational, new Set(['==', '!=']));
  const parseRelational = () => parseBinaryLeft(parseShift, new Set(['<', '<=', '>', '>=']));
  const parseShift = () => parseBinaryLeft(parseAdditive, new Set(['<<', '>>']));
  const parseAdditive = () => parseBinaryLeft(parseMultiplicative, new Set(['+', '-']));
  const parseMultiplicative = () => parseBinaryLeft(parseUnary, new Set(['*', '/', '%']));

  const parseUnary = (): ExprNode => {
    const tok = peek();
    if (tok.value === '++' || tok.value === '--') {
      advance();
      const arg = parseUnary();
      return { kind: 'Update', op: tok.value, prefix: true, arg, line: tok.line };
    }
    if (tok.value === 'sizeof') {
      advance();
      if (match('(')) {
        if (isTypeStart(peek())) {
          const targetType = parseTypeSpec();
          expect(')', 'after sizeof(type)');
          return { kind: 'Sizeof', targetType, line: tok.line };
        }
        const expr = parseExpression();
        expect(')', 'after sizeof(expr)');
        return { kind: 'Sizeof', expr, line: tok.line };
      }
      const expr = parseUnary();
      return { kind: 'Sizeof', expr, line: tok.line };
    }
    if (tok.value === '(' && isTypeStart(peek(1))) {
      const savePos = pos;
      advance();
      const targetType = parseTypeSpec();
      if (match(')')) {
        const expr = parseUnary();
        return { kind: 'Cast', targetType, expr, line: tok.line };
      }
      pos = savePos;
    }
    if (
      tok.type === 'operator' &&
      (tok.value === '+' || tok.value === '-' || tok.value === '!' ||
       tok.value === '~' || tok.value === '*' || tok.value === '&')
    ) {
      advance();
      const arg = parseUnary();
      return { kind: 'Unary', op: tok.value, arg, line: tok.line };
    }
    return parsePostfix();
  };

  const parsePostfix = (): ExprNode => {
    let expr = parsePrimary();
    while (true) {
      if (peek().value === '[') {
        advance();
        const index = parseExpression();
        expect(']', 'after array index');
        expr = { kind: 'Index', array: expr, index, line: expr.line };
      } else if (peek().value === '->' || peek().value === '.') {
        const arrow = advance().value === '->';
        const propTok = peek();
        if (propTok.type === 'identifier') {
          advance();
          expr = { kind: 'Member', object: expr, property: propTok.value, arrow, line: expr.line };
        } else {
          errors.push({ line: propTok.line, message: `Expected field name after '${arrow ? '->' : '.'}'` });
          break;
        }
      } else if (peek().value === '++' || peek().value === '--') {
        const op = advance().value as '++' | '--';
        expr = { kind: 'Update', op, prefix: false, arg: expr, line: expr.line };
      } else {
        break;
      }
    }
    return expr;
  };

  const parsePrimary = (): ExprNode => {
    const tok = peek();
    if (tok.value === '(') {
      advance();
      const inner = parseExpression();
      expect(')', 'to close parenthesized expression');
      return inner;
    }
    if (tok.type === 'number') {
      advance();
      const isFloat = tok.value.includes('.') || /[eE]/.test(tok.value);
      const value = isFloat ? parseFloat(tok.value) : parseInt(tok.value, tok.value.startsWith('0x') || tok.value.startsWith('0X') ? 16 : 10);
      return { kind: 'Number', value, raw: tok.value, isFloat, line: tok.line };
    }
    if (tok.type === 'char') {
      advance();
      return { kind: 'Char', value: tok.value, code: tok.value.length > 0 ? tok.value.charCodeAt(0) : 0, line: tok.line };
    }
    if (tok.type === 'string') {
      advance();
      let combined = tok.value;
      while (peek().type === 'string') combined += advance().value;
      return { kind: 'String', value: combined, line: tok.line };
    }
    if (tok.value === 'NULL') {
      advance();
      return { kind: 'Number', value: 0, raw: 'NULL', isFloat: false, line: tok.line };
    }
    if (tok.value === 'true' || tok.value === 'false') {
      const val = tok.value === 'true' ? 1 : 0;
      advance();
      return { kind: 'Number', value: val, raw: tok.value, isFloat: false, line: tok.line };
    }
    if (tok.type === 'identifier') {
      advance();
      if (match('(')) {
        const args: ExprNode[] = [];
        if (peek().value !== ')') {
          while (peek().type !== 'eof' && peek().value !== ')') {
            args.push(parseAssignment());
            if (!match(',')) break;
          }
        }
        expect(')', `after call to ${tok.value}`);
        return { kind: 'Call', callee: tok.value, args, line: tok.line };
      }
      return { kind: 'Identifier', name: tok.value, line: tok.line };
    }
    errors.push({ line: tok.line, message: `Unexpected token '${tok.value || 'EOF'}' in expression` });
    if (tok.type !== 'eof') advance();
    return { kind: 'Number', value: 0, raw: '0', isFloat: false, line: tok.line };
  };

  const program = parseProgram();
  if (program.functions.length === 0) {
    errors.push({ line: 1, message: 'No function definitions found (expected at least int main()).' });
  }
  return { program, errors };
}

// Helper to render expressions cleanly for flowcharts and narration
export function exprToString(node?: ExprNode | VarDeclStmt | null): string {
  if (!node) return '';
  if (node.kind === 'VarDecl') {
    const parts = node.declarations.map((d) => {
      const ptr = '*'.repeat(d.pointerDepth);
      const arr = d.arraySize ? `[${exprToString(d.arraySize)}]` : d.isUnsizedArray ? '[]' : '';
      const init = d.init
        ? ` = ${exprToString(d.init)}`
        : d.initList
        ? ` = {${d.initList.map((e) => exprToString(e)).join(', ')}}`
        : '';
      return `${ptr}${d.name}${arr}${init}`;
    });
    return `${node.baseType} ${parts.join(', ')}`;
  }
  switch (node.kind) {
    case 'Number': return node.raw;
    case 'Char': return `'${node.value === '\n' ? '\\n' : node.value === '\0' ? '\\0' : node.value}'`;
    case 'String': return JSON.stringify(node.value);
    case 'Identifier': return node.name;
    case 'Unary': return `${node.op}${exprToString(node.arg)}`;
    case 'Update': return node.prefix ? `${node.op}${exprToString(node.arg)}` : `${exprToString(node.arg)}${node.op}`;
    case 'Binary': return `${exprToString(node.left)} ${node.op} ${exprToString(node.right)}`;
    case 'Logical': return `${exprToString(node.left)} ${node.op} ${exprToString(node.right)}`;
    case 'Assign': return `${exprToString(node.left)} ${node.op} ${exprToString(node.right)}`;
    case 'Ternary': return `${exprToString(node.cond)} ? ${exprToString(node.consequent)} : ${exprToString(node.alternate)}`;
    case 'Call': return `${node.callee}(${node.args.map((a) => exprToString(a)).join(', ')})`;
    case 'Index': return `${exprToString(node.array)}[${exprToString(node.index)}]`;
    case 'Member': return `${exprToString(node.object)}${node.arrow ? '->' : '.'}${node.property}`;
    case 'Cast': return `(${node.targetType.base}${'*'.repeat(node.targetType.pointerDepth)})${exprToString(node.expr)}`;
    case 'Sizeof': return node.targetType ? `sizeof(${node.targetType.base})` : `sizeof(${exprToString(node.expr)})`;
  }
}

export function typeSizeBytes(base: string, pointerDepth = 0): number {
  if (pointerDepth > 0) return 8; // 64-bit pointer model (matches Linux x86_64 & arm64 Android)
  switch (base) {
    case 'char': return 1;
    case 'short': return 2;
    case 'int':
    case 'float': return 4;
    case 'long':
    case 'double': return 8;
    default: return 4;
  }
}
