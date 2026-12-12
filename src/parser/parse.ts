// import { Bytes } from "../bytes";
import { appendNode, attachChild, AstTable, createAstTable } from "./ast";
import { lex, TokenKind, TokenTable } from "./lexer";
import { Bytes } from "../bytes";
import { SyntaxKind } from "./syntax";

function tokenByte(source: Bytes, tokens: TokenTable, token: number, offset: number): number {
  return source.getUint8(tokens.starts[token] + offset);
}

function matches(source: Bytes, tokens: TokenTable, token: number, value: string): boolean {
  if (tokens.lengths[token] !== value.length) return false;
  for (let i = 0; i < value.length; i++)
    if (tokenByte(source, tokens, token, i) !== value.charCodeAt(i)) return false;
  return true;
}

function hasLineBreak(source: Bytes, start: number, end: number): boolean {
  for (let i = start; i < end; i++)
    if (source.getUint8(i) === 0x0a || source.getUint8(i) === 0x0d) return true;
  return false;
}

function binaryPrecedence(source: Bytes, tokens: TokenTable, token: number): number {
  if (tokens.kinds[token] === TokenKind.Identifier &&
      (matches(source, tokens, token, "instanceof") || matches(source, tokens, token, "in"))) return 5;
  if (tokens.kinds[token] !== TokenKind.Operator) return 0;
  if (matches(source, tokens, token, "=") || matches(source, tokens, token, "+=") ||
      matches(source, tokens, token, "-=") || matches(source, tokens, token, "*=") ||
      matches(source, tokens, token, "/=") || matches(source, tokens, token, "%=")) return 1;
  if (matches(source, tokens, token, "||") || matches(source, tokens, token, "??")) return 2;
  if (matches(source, tokens, token, "&&")) return 3;
  if (matches(source, tokens, token, "|")) return 4;
  if (matches(source, tokens, token, "^")) return 5;
  if (matches(source, tokens, token, "&")) return 6;
  if (matches(source, tokens, token, "==") || matches(source, tokens, token, "===") ||
      matches(source, tokens, token, "!=") || matches(source, tokens, token, "!==")) return 7;
  if (matches(source, tokens, token, "<") || matches(source, tokens, token, "<=") ||
      matches(source, tokens, token, ">") || matches(source, tokens, token, ">=")) return 8;
  if (matches(source, tokens, token, "<<") || matches(source, tokens, token, ">>") ||
      matches(source, tokens, token, ">>>")) return 9;
  if (matches(source, tokens, token, "+") || matches(source, tokens, token, "-")) return 10;
  if (matches(source, tokens, token, "*") || matches(source, tokens, token, "/") ||
      matches(source, tokens, token, "%")) return 11;
  return 0;
}

// First native grammar slice: `const|let|var name = literalOrName;`.
// AST storage is SoA; source values remain spans into the original Bytes.
export function parse(source: Bytes): AstTable {
  const tokens = lex(source);
  const ast = createAstTable(source);
  const root = appendNode(ast, SyntaxKind.SourceFile, -1, 0, source.length);
  let token = 0;

  const findTemplateMarker = (end: number, from: number): number => {
    for (let position = from; position < end - 2; position++) {
      if (source.getUint8(position) === 0x5c) {
        position++;
        continue;
      }
      if (source.getUint8(position) === 0x24 && source.getUint8(position + 1) === 0x7b) return position;
    }
    return -1;
  };

  const parseTemplateExpression = (start: number, length: number, firstMarker: number): number => {
    const end = start + length;
    const template = appendNode(ast, SyntaxKind.TemplateExpression, -1, start, length);
    const head = appendNode(ast, SyntaxKind.TemplateHead, template, start, firstMarker + 2 - start);
    attachChild(ast, template, head);
    let expressionStart = firstMarker + 2;

    while (true) {
      let braceDepth = 0;
      let quote = 0;
      let close = -1;
      for (let position = expressionStart; position < end - 1; position++) {
        const byte = source.getUint8(position);
        if (quote !== 0) {
          if (byte === 0x5c) position++;
          else if (byte === quote) quote = 0;
          continue;
        }
        if (byte === 0x5c) {
          position++;
        } else if (byte === 0x22 || byte === 0x27 || byte === 0x60) {
          quote = byte;
        } else if (byte === 0x7b) {
          braceDepth++;
        } else if (byte === 0x7d) {
          if (braceDepth === 0) {
            close = position;
            break;
          }
          braceDepth--;
        }
      }
      if (close === -1)
        throw new SyntaxError(`expected '}' in template expression at byte ${expressionStart}`);

      const nextMarker = findTemplateMarker(end - 1, close + 1);
      const tailEnd = nextMarker === -1 ? end : nextMarker + 2;
      const span = appendNode(ast, SyntaxKind.TemplateSpan, template, expressionStart, tailEnd - expressionStart);
      const expressionBytes = new Bytes();
      for (let position = expressionStart; position < close; position++)
        expressionBytes.push(source.getUint8(position));
      const embedded = parse(expressionBytes);
      const statement = embedded.statements[0];
      const expression = statement === undefined ? -1 : embedded.firstChildren[statement];
      if (expression === -1)
        throw new SyntaxError(`expected an expression in template at byte ${expressionStart}`);

      const copyExpression = (sourceTable: AstTable, sourceNode: number, parent: number): number => {
        const copy = appendNode(
          ast,
          sourceTable.kinds[sourceNode],
          parent,
          expressionStart + sourceTable.starts[sourceNode],
          sourceTable.lengths[sourceNode],
        );
        if (sourceTable.operatorStarts[sourceNode] !== -1) {
          ast.operatorStarts[copy] = expressionStart + sourceTable.operatorStarts[sourceNode];
          ast.operatorLengths[copy] = sourceTable.operatorLengths[sourceNode];
        }
        for (let child = sourceTable.firstChildren[sourceNode]; child !== -1; child = sourceTable.nextSiblings[child])
          attachChild(ast, copy, copyExpression(sourceTable, child, copy));
        return copy;
      };

      attachChild(ast, span, copyExpression(embedded, expression, span));
      const tailKind = nextMarker === -1 ? SyntaxKind.TemplateTail : SyntaxKind.TemplateMiddle;
      const tail = appendNode(ast, tailKind, span, close, tailEnd - close);
      attachChild(ast, span, tail);
      attachChild(ast, template, span);
      if (nextMarker === -1) return template;
      expressionStart = nextMarker + 2;
    }
  };

  const parseAtom = (): number => {
    if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, "[")) {
      const start = tokens.starts[token++];
      const literal = appendNode(ast, SyntaxKind.ArrayLiteralExpression, -1, start, 0);

      while (!(tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, "]"))) {
        const element = parseBinary(1);
        attachChild(ast, literal, element);
        if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, ",")) {
          token++;
          if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, "]")) break;
        } else {
          break;
        }
      }

      if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, "]"))
        throw new SyntaxError(`expected ']' at byte ${tokens.starts[token]}`);
      const end = tokens.starts[token] + tokens.lengths[token++];
      ast.lengths[literal] = end - start;
      return literal;
    }

    if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, "{")) {
      const start = tokens.starts[token++];
      const literal = appendNode(ast, SyntaxKind.ObjectLiteralExpression, -1, start, 0);

      while (!(tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, "}"))) {
        if (tokens.kinds[token] !== TokenKind.Identifier)
          throw new SyntaxError(`expected object property name at byte ${tokens.starts[token]}`);
        const propertyStart = tokens.starts[token];
        const nameLength = tokens.lengths[token];
        const hasInitializer = tokens.kinds[token + 1] === TokenKind.Punctuation &&
          matches(source, tokens, token + 1, ":");
        const property = appendNode(
          ast,
          hasInitializer ? SyntaxKind.PropertyAssignment : SyntaxKind.ShorthandPropertyAssignment,
          literal,
          propertyStart,
          0,
        );
        appendNode(ast, SyntaxKind.Identifier, property, propertyStart, nameLength);
        token++;
        if (hasInitializer) {
          token++;
          const value = parseBinary(1);
          attachChild(ast, property, value);
          ast.lengths[property] = ast.starts[value] + ast.lengths[value] - propertyStart;
        } else {
          ast.lengths[property] = nameLength;
        }

        if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, ",")) {
          token++;
          if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, "}")) break;
        } else {
          break;
        }
      }

      if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, "}"))
        throw new SyntaxError(`expected '}' at byte ${tokens.starts[token]}`);
      const end = tokens.starts[token] + tokens.lengths[token++];
      ast.lengths[literal] = end - start;
      return literal;
    }

    if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, "(")) {
      const start = tokens.starts[token++];
      const expression = parseBinary(1);
      if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, ")"))
        throw new SyntaxError(`expected ')' at byte ${tokens.starts[token]}`);
      const end = tokens.starts[token] + tokens.lengths[token++];
      const grouped = appendNode(ast, SyntaxKind.ParenthesizedExpression, -1, start, end - start);
      attachChild(ast, grouped, expression);
      return grouped;
    }
    const isAwait = tokens.kinds[token] === TokenKind.Identifier && matches(source, tokens, token, "await");
    const isTypeOf = tokens.kinds[token] === TokenKind.Identifier && matches(source, tokens, token, "typeof");
    const isNew = tokens.kinds[token] === TokenKind.Identifier && matches(source, tokens, token, "new");
    const isPrefix = tokens.kinds[token] === TokenKind.Operator &&
      (matches(source, tokens, token, "!") || matches(source, tokens, token, "+") ||
       matches(source, tokens, token, "-"));
    if (isAwait || isTypeOf || isNew || isPrefix) {
      const operator = token;
      const start = tokens.starts[token++];
      const operand = parseAtom();
      const end = ast.starts[operand] + ast.lengths[operand];
      const unary = appendNode(ast,
        isAwait ? SyntaxKind.AwaitExpression : isTypeOf ? SyntaxKind.TypeOfExpression :
          isNew ? SyntaxKind.NewExpression : SyntaxKind.PrefixUnaryExpression,
        -1, start, end - start);
      ast.operatorStarts[unary] = tokens.starts[operator];
      ast.operatorLengths[unary] = tokens.lengths[operator];
      attachChild(ast, unary, operand);
      return unary;
    }
    const kind = tokens.kinds[token];
    if (kind !== TokenKind.Number && kind !== TokenKind.String && kind !== TokenKind.Identifier)
      throw new SyntaxError(`expected literal or identifier at byte ${tokens.starts[token]}`);
    let node: number;
    if (kind === TokenKind.String && tokenByte(source, tokens, token, 0) === 0x60) {
      const start = tokens.starts[token];
      const length = tokens.lengths[token];
      const marker = findTemplateMarker(start + length, start + 1);
      node = marker === -1
        ? appendNode(ast, SyntaxKind.NoSubstitutionTemplateLiteral, -1, start, length)
        : parseTemplateExpression(start, length, marker);
    } else {
      const nodeKind = kind === TokenKind.Number ? SyntaxKind.NumericLiteral :
        kind === TokenKind.String ? SyntaxKind.StringLiteral :
        matches(source, tokens, token, "true") ? SyntaxKind.TrueKeyword :
        matches(source, tokens, token, "false") ? SyntaxKind.FalseKeyword :
        matches(source, tokens, token, "null") ? SyntaxKind.NullKeyword : SyntaxKind.Identifier;
      node = appendNode(ast, nodeKind, -1, tokens.starts[token], tokens.lengths[token]);
    }
    token++;
    let expression = node;
    while (true) {
      if (tokens.kinds[token] === TokenKind.Operator && matches(source, tokens, token, "?.")) {
        const operator = token++;
        if (tokens.kinds[token] !== TokenKind.Identifier)
          throw new SyntaxError(`expected property name after '?.' at byte ${tokens.starts[token]}`);
        const property = appendNode(ast, SyntaxKind.Identifier, -1, tokens.starts[token], tokens.lengths[token]);
        const start = ast.starts[expression];
        const end = ast.starts[property] + ast.lengths[property];
        const access = appendNode(ast, SyntaxKind.PropertyAccessExpression, -1, start, end - start);
        ast.operatorStarts[access] = tokens.starts[operator];
        ast.operatorLengths[access] = tokens.lengths[operator];
        attachChild(ast, access, expression);
        attachChild(ast, access, property);
        expression = access;
        token++;
        continue;
      }
      if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, ".")) {
        token++;
        if (tokens.kinds[token] !== TokenKind.Identifier)
          throw new SyntaxError(`expected property name at byte ${tokens.starts[token]}`);
        const property = appendNode(ast, SyntaxKind.Identifier, -1, tokens.starts[token], tokens.lengths[token]);
        const start = ast.starts[expression];
        const end = ast.starts[property] + ast.lengths[property];
        const access = appendNode(ast, SyntaxKind.PropertyAccessExpression, -1, start, end - start);
        attachChild(ast, access, expression);
        attachChild(ast, access, property);
        expression = access;
        token++;
        continue;
      }
      if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, "[")) {
        token++;
        const index = parseBinary(1);
        if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, "]"))
          throw new SyntaxError(`expected ']' at byte ${tokens.starts[token]}`);
        const end = tokens.starts[token] + tokens.lengths[token];
        const access = appendNode(ast, SyntaxKind.ElementAccessExpression, -1, ast.starts[expression], end - ast.starts[expression]);
        attachChild(ast, access, expression);
        attachChild(ast, access, index);
        expression = access;
        token++;
        continue;
      }
      if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, "(")) {
        const call = appendNode(ast, SyntaxKind.CallExpression, -1, ast.starts[expression], 0);
        attachChild(ast, call, expression);
        token++;
        while (!(tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, ")"))) {
          attachChild(ast, call, parseBinary(1));
          if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, ",")) token++;
          else break;
        }
        if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, ")"))
          throw new SyntaxError(`expected ')' at byte ${tokens.starts[token]}`);
        const end = tokens.starts[token] + tokens.lengths[token];
        ast.lengths[call] = end - ast.starts[call];
        expression = call;
        token++;
        continue;
      }
      if (tokens.kinds[token] === TokenKind.Operator &&
          (matches(source, tokens, token, "++") || matches(source, tokens, token, "--"))) {
        const operator = token++;
        const end = tokens.starts[operator] + tokens.lengths[operator];
        const update = appendNode(ast, SyntaxKind.PostfixUnaryExpression, -1, ast.starts[expression], end - ast.starts[expression]);
        ast.operatorStarts[update] = tokens.starts[operator];
        ast.operatorLengths[update] = tokens.lengths[operator];
        attachChild(ast, update, expression);
        expression = update;
        continue;
      }
      if (tokens.kinds[token] === TokenKind.Operator && matches(source, tokens, token, "!")) {
        const operator = token++;
        const end = tokens.starts[operator] + tokens.lengths[operator];
        const nonNull = appendNode(ast, SyntaxKind.NonNullExpression, -1, ast.starts[expression], end - ast.starts[expression]);
        ast.operatorStarts[nonNull] = tokens.starts[operator];
        ast.operatorLengths[nonNull] = tokens.lengths[operator];
        attachChild(ast, nonNull, expression);
        expression = nonNull;
        continue;
      }
      return expression;
    }
  };

  const parseBinary = (minimum: number): number => {
    let left = parseAtom();
    while (true) {
      if (minimum <= 1 && tokens.kinds[token] === TokenKind.Operator && matches(source, tokens, token, "?")) {
        const question = token++;
        const whenTrue = parseBinary(1);
        if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, ":"))
          throw new SyntaxError(`expected ':' in conditional expression at byte ${tokens.starts[token]}`);
        token++;
        const whenFalse = parseBinary(1);
        const end = ast.starts[whenFalse] + ast.lengths[whenFalse];
        const conditional = appendNode(ast, SyntaxKind.ConditionalExpression, -1,
          ast.starts[left], end - ast.starts[left]);
        ast.operatorStarts[conditional] = tokens.starts[question];
        ast.operatorLengths[conditional] = 1;
        attachChild(ast, conditional, left);
        attachChild(ast, conditional, whenTrue);
        attachChild(ast, conditional, whenFalse);
        left = conditional;
        continue;
      }
      const precedence = binaryPrecedence(source, tokens, token);
      if (precedence < minimum) return left;
      const operatorToken = token++;
      const assignment = precedence === 1;
      const right = parseBinary(precedence + (assignment ? 0 : 1));
      const start = ast.starts[left];
      const end = ast.starts[right] + ast.lengths[right];
      const expression = appendNode(ast, SyntaxKind.BinaryExpression,
        -1, start, end - start);
      ast.operatorStarts[expression] = tokens.starts[operatorToken];
      ast.operatorLengths[expression] = tokens.lengths[operatorToken];
      attachChild(ast, expression, left);
      attachChild(ast, expression, right);
      left = expression;
    }
  };

  const parseIf = (parent: number): void => {
    const start = tokens.starts[token];
    const branch = appendNode(ast, SyntaxKind.IfStatement, parent, start, 0);
    token++; // if
    if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, "("))
      throw new SyntaxError(`expected '(' after if at byte ${tokens.starts[token]}`);
    token++;
    const condition = parseBinary(1);
    attachChild(ast, branch, condition);
    if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, ")"))
      throw new SyntaxError(`expected ')' after if condition at byte ${tokens.starts[token]}`);
    token++;

    if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, "{")) {
      const body = parseBlock(branch);
      ast.lengths[branch] = ast.starts[body] + ast.lengths[body] - start;
    } else if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, ";")) {
      const bodyStart = tokens.starts[token];
      const body = appendNode(ast, SyntaxKind.EmptyStatement, branch, bodyStart, tokens.lengths[token]);
      ast.lengths[branch] = bodyStart + ast.lengths[body] - start;
      token++;
    } else if (tokens.kinds[token] === TokenKind.Identifier &&
        (matches(source, tokens, token, "if") || matches(source, tokens, token, "for") ||
         matches(source, tokens, token, "try") || matches(source, tokens, token, "const") ||
         matches(source, tokens, token, "let") || matches(source, tokens, token, "var") ||
         matches(source, tokens, token, "throw"))) {
      parseStatement(branch);
      const body = ast.lastChildren[branch];
      ast.lengths[branch] = ast.starts[body] + ast.lengths[body] - start;
    } else {
      const bodyStart = tokens.starts[token];
      const body = appendNode(ast, SyntaxKind.ExpressionStatement, branch, bodyStart, 0);
      const expression = parseBinary(1);
      attachChild(ast, body, expression);
      if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, ";")) {
        ast.lengths[body] = tokens.starts[token] + tokens.lengths[token] - bodyStart;
        token++;
      } else if (hasLineBreak(source, ast.starts[expression] + ast.lengths[expression], tokens.starts[token])) {
        ast.lengths[body] = ast.starts[expression] + ast.lengths[expression] - bodyStart;
      } else {
        throw new SyntaxError(`expected ';' after if body at byte ${tokens.starts[token]}`);
      }
      ast.lengths[branch] = ast.starts[body] + ast.lengths[body] - start;
    }
  };

  const parseFor = (parent: number): void => {
    const start = tokens.starts[token++];
    const loop = appendNode(ast, SyntaxKind.ForStatement, parent, start, 0);
    if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, "("))
      throw new SyntaxError(`expected '(' after for at byte ${tokens.starts[token]}`);
    token++;

    const isDeclaration = tokens.kinds[token] === TokenKind.Identifier &&
      (matches(source, tokens, token, "let") || matches(source, tokens, token, "const") || matches(source, tokens, token, "var"));
    const initializerStart = tokens.starts[token];
    let statement: number;
    let declaration = -1;
    if (isDeclaration) {
      const declarationStart = tokens.starts[token++];
      statement = appendNode(ast, SyntaxKind.VariableStatement, loop, declarationStart, 0);
      declaration = appendNode(ast, SyntaxKind.VariableDeclaration, statement, tokens.starts[token], 0);
      if (tokens.kinds[token] !== TokenKind.Identifier)
        throw new SyntaxError(`expected loop variable name at byte ${tokens.starts[token]}`);
      appendNode(ast, SyntaxKind.Identifier, declaration, tokens.starts[token], tokens.lengths[token]);
      token++;
    } else {
      statement = appendNode(ast, SyntaxKind.ExpressionStatement, loop, initializerStart, 0);
    }
    if (isDeclaration && tokens.kinds[token] === TokenKind.Identifier && matches(source, tokens, token, "of")) {
      ast.kinds[loop] = SyntaxKind.ForOfStatement;
      ast.lengths[statement] = tokens.starts[token - 1] + tokens.lengths[token - 1] - initializerStart;
      ast.lengths[declaration] = tokens.lengths[token - 1];
      token++;
      const iterable = parseBinary(1);
      attachChild(ast, loop, iterable);
      if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, ")"))
        throw new SyntaxError(`expected ')' after for-of iterable at byte ${tokens.starts[token]}`);
      token++;
      let bodyEnd: number;
      if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, "{")) {
        const block = parseBlock(loop);
        bodyEnd = ast.starts[block] + ast.lengths[block];
      } else if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, ";")) {
        const bodyStart = tokens.starts[token];
        const body = appendNode(ast, SyntaxKind.EmptyStatement, loop, bodyStart, tokens.lengths[token]);
        bodyEnd = bodyStart + ast.lengths[body];
        token++;
      } else {
        const bodyStart = tokens.starts[token];
        const body = appendNode(ast, SyntaxKind.ExpressionStatement, loop, bodyStart, 0);
        const expression = parseBinary(1);
        attachChild(ast, body, expression);
        if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, ";")) {
          bodyEnd = tokens.starts[token] + tokens.lengths[token];
          ast.lengths[body] = bodyEnd - bodyStart;
          token++;
        } else if (hasLineBreak(source, ast.starts[expression] + ast.lengths[expression], tokens.starts[token])) {
          bodyEnd = ast.starts[expression] + ast.lengths[expression];
          ast.lengths[body] = bodyEnd - bodyStart;
        } else {
          throw new SyntaxError(`expected ';' after for-of body at byte ${tokens.starts[token]}`);
        }
      }
      ast.lengths[loop] = bodyEnd - start;
      return;
    }
    if (isDeclaration) {
      if (tokens.kinds[token] !== TokenKind.Operator || !matches(source, tokens, token, "="))
        throw new SyntaxError(`expected '=' in loop initializer at byte ${tokens.starts[token]}`);
      token++;
    }
    const initializer = parseBinary(1);
    attachChild(ast, isDeclaration ? declaration : statement, initializer);
    if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, ";"))
      throw new SyntaxError(`expected ';' after loop initializer at byte ${tokens.starts[token]}`);
    ast.lengths[statement] = tokens.starts[token] + tokens.lengths[token] - initializerStart;
    if (isDeclaration) ast.lengths[declaration] = ast.starts[initializer] + ast.lengths[initializer] - ast.starts[declaration];
    token++;

    const condition = parseBinary(1);
    attachChild(ast, loop, condition);
    if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, ";"))
      throw new SyntaxError(`expected ';' after loop condition at byte ${tokens.starts[token]}`);
    token++;
    const increment = parseBinary(1);
    attachChild(ast, loop, increment);
    if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, ")"))
      throw new SyntaxError(`expected ')' after for clauses at byte ${tokens.starts[token]}`);
    token++;

    if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, "{")) {
      const block = parseBlock(loop);
      ast.lengths[loop] = ast.starts[block] + ast.lengths[block] - start;
    } else if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, ";")) {
      const bodyStart = tokens.starts[token];
      const body = appendNode(ast, SyntaxKind.EmptyStatement, loop, bodyStart, tokens.lengths[token]);
      ast.lengths[loop] = ast.starts[body] + ast.lengths[body] - start;
      token++;
    } else {
      const bodyStart = tokens.starts[token];
      const body = appendNode(ast, SyntaxKind.ExpressionStatement, loop, bodyStart, 0);
      const expression = parseBinary(1);
      attachChild(ast, body, expression);
      if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, ";"))
        throw new SyntaxError(`expected ';' after loop body at byte ${tokens.starts[token]}`);
      const end = tokens.starts[token] + tokens.lengths[token];
      ast.lengths[body] = end - bodyStart;
      ast.lengths[loop] = end - start;
      token++;
    }
  };

  const parseImport = (parent: number): void => {
    const start = tokens.starts[token++]; // import
    if (tokens.kinds[token] === TokenKind.Identifier && matches(source, tokens, token, "type")) {
      token++;
      while (tokens.kinds[token] !== TokenKind.String && tokens.kinds[token] !== TokenKind.End) token++;
      if (tokens.kinds[token] === TokenKind.String) token++;
      if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, ";")) token++;
      return;
    }
    const declaration = appendNode(ast, SyntaxKind.ImportDeclaration, parent, start, 0);
    const addBinding = (bindingStart: number, bindingEnd: number): void => {
      appendNode(ast, SyntaxKind.ImportSpecifier, declaration, bindingStart, bindingEnd - bindingStart);
    };
    const expectPunctuation = (value: string): void => {
      if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, value))
        throw new SyntaxError(`expected '${value}' in import at byte ${tokens.starts[token]}`);
      token++;
    };

    // `import "module"` has no local bindings.
    if (tokens.kinds[token] === TokenKind.String) {
      appendNode(ast, SyntaxKind.StringLiteral, declaration, tokens.starts[token], tokens.lengths[token]);
      token++;
    } else {
      if (tokens.kinds[token] === TokenKind.Identifier) {
        const bindingStart = tokens.starts[token];
        const bindingEnd = bindingStart + tokens.lengths[token++];
        addBinding(bindingStart, bindingEnd);
        if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, ",")) token++;
      }

      if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, "{")) {
        token++;
        while (!(tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, "}"))) {
          if (tokens.kinds[token] !== TokenKind.Identifier)
            throw new SyntaxError(`expected imported name at byte ${tokens.starts[token]}`);
          const bindingStart = tokens.starts[token];
          token++;
          if (tokens.kinds[token] === TokenKind.Identifier && matches(source, tokens, token, "as")) {
            token++;
            if (tokens.kinds[token] !== TokenKind.Identifier)
              throw new SyntaxError(`expected import alias at byte ${tokens.starts[token]}`);
            token++;
          }
          addBinding(bindingStart, tokens.starts[token - 1] + tokens.lengths[token - 1]);
          if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, ",")) token++;
          else break;
        }
        expectPunctuation("}");
      } else if (tokens.kinds[token] === TokenKind.Operator && matches(source, tokens, token, "*")) {
        const bindingStart = tokens.starts[token++];
        if (tokens.kinds[token] !== TokenKind.Identifier || !matches(source, tokens, token, "as"))
          throw new SyntaxError(`expected 'as' in namespace import at byte ${tokens.starts[token]}`);
        token++;
        if (tokens.kinds[token] !== TokenKind.Identifier)
          throw new SyntaxError(`expected namespace import name at byte ${tokens.starts[token]}`);
        token++;
        addBinding(bindingStart, tokens.starts[token - 1] + tokens.lengths[token - 1]);
      }

      if (tokens.kinds[token] !== TokenKind.Identifier || !matches(source, tokens, token, "from"))
        throw new SyntaxError(`expected 'from' in import at byte ${tokens.starts[token]}`);
      token++;
      if (tokens.kinds[token] !== TokenKind.String)
        throw new SyntaxError(`expected module string at byte ${tokens.starts[token]}`);
      appendNode(ast, SyntaxKind.StringLiteral, declaration, tokens.starts[token], tokens.lengths[token]);
      token++;
    }

    if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, ";")) token++;
    ast.lengths[declaration] = tokens.starts[token - 1] + tokens.lengths[token - 1] - start;
  };

  const parseTry = (parent: number): void => {
    const start = tokens.starts[token++];
    const statement = appendNode(ast, SyntaxKind.TryStatement, parent, start, 0);
    if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, "{"))
      throw new SyntaxError(`expected block after try at byte ${tokens.starts[token]}`);
    parseBlock(statement);
    if (tokens.kinds[token] === TokenKind.Identifier && matches(source, tokens, token, "catch")) {
      const catchStart = tokens.starts[token++];
      const clause = appendNode(ast, SyntaxKind.CatchClause, statement, catchStart, 0);
      if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, "(")) {
        token++;
        if (tokens.kinds[token] !== TokenKind.Identifier)
          throw new SyntaxError(`expected catch binding at byte ${tokens.starts[token]}`);
        appendNode(ast, SyntaxKind.Identifier, clause, tokens.starts[token], tokens.lengths[token]);
        token++;
        if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, ")"))
          throw new SyntaxError(`expected ')' after catch binding at byte ${tokens.starts[token]}`);
        token++;
      }
      if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, "{"))
        throw new SyntaxError(`expected catch block at byte ${tokens.starts[token]}`);
      const block = parseBlock(clause);
      ast.lengths[clause] = ast.starts[block] + ast.lengths[block] - catchStart;
    }
    const end = tokens.starts[token - 1] + tokens.lengths[token - 1];
    ast.lengths[statement] = end - start;
  };

  const parseThrow = (parent: number): void => {
    const start = tokens.starts[token++];
    const statement = appendNode(ast, SyntaxKind.ThrowStatement, parent, start, 0);
    const expression = parseBinary(1);
    attachChild(ast, statement, expression);
    if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, ";")) {
      ast.lengths[statement] = tokens.starts[token] + tokens.lengths[token] - start;
      token++;
    } else if (tokens.kinds[token] === TokenKind.End ||
        hasLineBreak(source, ast.starts[expression] + ast.lengths[expression], tokens.starts[token])) {
      ast.lengths[statement] = ast.starts[expression] + ast.lengths[expression] - start;
    } else {
      throw new SyntaxError(`expected ';' after throw at byte ${tokens.starts[token]}`);
    }
  };

  const parseFunctionDeclaration = (parent: number): void => {
    const start = tokens.starts[token++];
    const declaration = appendNode(ast, SyntaxKind.FunctionDeclaration, parent, start, 0);
    if (tokens.kinds[token] !== TokenKind.Identifier)
      throw new SyntaxError(`expected function name at byte ${tokens.starts[token]}`);
    appendNode(ast, SyntaxKind.Identifier, declaration, tokens.starts[token], tokens.lengths[token]);
    token++;
    if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, "("))
      throw new SyntaxError(`expected '(' after function name at byte ${tokens.starts[token]}`);
    token++;
    while (!(tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, ")"))) {
      if (tokens.kinds[token] !== TokenKind.Identifier)
        throw new SyntaxError(`expected parameter name at byte ${tokens.starts[token]}`);
      appendNode(ast, SyntaxKind.Identifier, declaration, tokens.starts[token], tokens.lengths[token]);
      token++;
      if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, ",")) token++;
      else break;
    }
    if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, ")"))
      throw new SyntaxError(`expected ')' after function parameters at byte ${tokens.starts[token]}`);
    token++;
    const body = parseBlock(declaration);
    ast.lengths[declaration] = ast.starts[body] + ast.lengths[body] - start;
  };

  const parseBlock = (parent: number): number => {
    const start = tokens.starts[token];
    if (tokens.kinds[token] !== TokenKind.Punctuation || !matches(source, tokens, token, "{"))
      throw new SyntaxError(`expected '{' at byte ${start}`);
    const block = appendNode(ast, SyntaxKind.Block, parent, start, 0);
    token++;
    while (!(tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, "}"))) {
      if (tokens.kinds[token] === TokenKind.End)
        throw new SyntaxError(`expected '}' at byte ${tokens.starts[token]}`);
      parseStatement(block);
    }
    const end = tokens.starts[token] + tokens.lengths[token];
    ast.lengths[block] = end - start;
    token++;
    return block;
  };

  const parseStatement = (parent: number): void => {
    const statementStart = tokens.starts[token];
    if (tokens.kinds[token] === TokenKind.Identifier && matches(source, tokens, token, "function")) {
      parseFunctionDeclaration(parent);
      return;
    }
    if (tokens.kinds[token] === TokenKind.Identifier && matches(source, tokens, token, "import")) {
      parseImport(parent);
      return;
    }
    if (tokens.kinds[token] === TokenKind.Identifier && matches(source, tokens, token, "if")) {
      parseIf(parent);
      return;
    }
    if (tokens.kinds[token] === TokenKind.Identifier && matches(source, tokens, token, "for")) {
      parseFor(parent);
      return;
    }
    if (tokens.kinds[token] === TokenKind.Identifier && matches(source, tokens, token, "try")) {
      parseTry(parent);
      return;
    }
    if (tokens.kinds[token] === TokenKind.Identifier && matches(source, tokens, token, "throw")) {
      parseThrow(parent);
      return;
    }
    if (tokens.kinds[token] === TokenKind.Identifier &&
        (matches(source, tokens, token, "const") || matches(source, tokens, token, "let") ||
         matches(source, tokens, token, "var"))) {
      token++;
      if (tokens.kinds[token] !== TokenKind.Identifier)
        throw new SyntaxError(`expected variable name at byte ${tokens.starts[token]}`);
      const statement = appendNode(ast, SyntaxKind.VariableStatement, parent, statementStart, 0);
      const declaration = appendNode(ast, SyntaxKind.VariableDeclaration, statement, tokens.starts[token], 0);
      appendNode(ast, SyntaxKind.Identifier, declaration, tokens.starts[token], tokens.lengths[token]);
      token++;
      if (tokens.kinds[token] !== TokenKind.Operator || !matches(source, tokens, token, "="))
        throw new SyntaxError(`expected '=' at byte ${tokens.starts[token]}`);
      token++;
      const expression = parseBinary(1);
      attachChild(ast, declaration, expression);
      const expressionEnd = ast.starts[expression] + ast.lengths[expression];
      if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, ";")) {
        ast.lengths[statement] = tokens.starts[token] + tokens.lengths[token] - statementStart;
        token++;
      } else if (tokens.kinds[token] === TokenKind.End || hasLineBreak(source, expressionEnd, tokens.starts[token])) {
        ast.lengths[statement] = expressionEnd - statementStart;
      } else {
        throw new SyntaxError(`expected ';' after variable declaration at byte ${tokens.starts[token]}`);
      }
      ast.lengths[declaration] = expressionEnd - ast.starts[declaration];
      return;
    }

    const statement = appendNode(ast, SyntaxKind.ExpressionStatement, parent, statementStart, 0);
    const expression = parseBinary(1);
    attachChild(ast, statement, expression);
    const expressionEnd = ast.starts[expression] + ast.lengths[expression];
    if (tokens.kinds[token] === TokenKind.Punctuation && matches(source, tokens, token, ";")) {
      ast.lengths[statement] = tokens.starts[token] + tokens.lengths[token] - statementStart;
      token++;
    } else if (tokens.kinds[token] === TokenKind.End || hasLineBreak(source, expressionEnd, tokens.starts[token])) {
      ast.lengths[statement] = expressionEnd - statementStart;
    } else {
      throw new SyntaxError(`expected ';' after expression at byte ${tokens.starts[token]}`);
    }
  };

  while (tokens.kinds[token] !== TokenKind.End) {
    parseStatement(root);
  }

  return ast;
}
