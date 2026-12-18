// import { Bytes } from "../bytes";
import { addAstFlags, appendNode, attachChild, setNodeOperatorKind, AST_FLAG_CONST, AST_FLAG_EXPORTED, AST_FLAG_LET, AST_FLAG_VAR, AST_FLAG_OPTIONAL_ACCESS, AST_FLAG_LOGICAL_AND, AST_FLAG_LOGICAL_OR, AST_PARAMETER_ARRAY, AST_PARAMETER_BOOLEAN, AST_PARAMETER_BYTES, AST_PARAMETER_LINKED_SOURCE_ARRAY, AST_PARAMETER_NUMBER, AST_PARAMETER_STRING, AST_PARAMETER_STRING_ARRAY, AST_PARAMETER_UNDEFINED, createAstTable, finalizeAstTable, lastChild, nodeEnd, nodeLength, setNodeLength } from "./ast";
import type { AstTable } from "./ast";
import { lex, TokenTable, syntaxKindForText, tokenLength } from "./lexer";
import { Bytes } from "../bytes";
import { SyntaxKind } from "./syntax";

function tokenByte(source: Bytes, tokens: TokenTable, token: number, offset: number): number {
  return source.getUint8(tokens.starts[token] + offset);
}

function isIdentifierName(kind: number): boolean {
  return kind === SyntaxKind.Identifier ||
    (kind >= SyntaxKind.CaseKeyword && kind <= SyntaxKind.OfKeyword);
}

function tokenTextEquals(source: Bytes, tokens: TokenTable, lengths: Uint32Array, token: number, value: string): boolean {
  if (token < 0 || token >= tokens.kinds.length || tokenLength(tokens, lengths, token) !== value.length)
    return false;
  for (let offset = 0; offset < value.length; offset++)
    if (tokenByte(source, tokens, token, offset) !== value.charCodeAt(offset)) return false;
  return true;
}

function parameterTypeKind(source: Bytes, tokens: TokenTable, lengths: Uint32Array, start: number, end: number): number {
  if (start < 0 || end <= start) return 0;
  const count = end - start;
  // Primitive type words are context-sensitive in the lexer: treat them as
  // token spellings here so the same classifier works before type keywords
  // receive dedicated token kinds.
  if (count === 1) {
    if (tokenTextEquals(source, tokens, lengths, start, "boolean")) return AST_PARAMETER_BOOLEAN;
    if (tokenTextEquals(source, tokens, lengths, start, "number")) return AST_PARAMETER_NUMBER;
    if (tokenTextEquals(source, tokens, lengths, start, "string")) return AST_PARAMETER_STRING;
    if (tokenTextEquals(source, tokens, lengths, start, "undefined")) return AST_PARAMETER_UNDEFINED;
    if (tokenTextEquals(source, tokens, lengths, start, "Bytes")) return AST_PARAMETER_BYTES;
  }
  if (count >= 3 && tokens.kinds[end - 2] === SyntaxKind.OpenBracketToken &&
      tokens.kinds[end - 1] === SyntaxKind.CloseBracketToken) {
    if (tokenTextEquals(source, tokens, lengths, start, "string")) return AST_PARAMETER_STRING_ARRAY;
    if (tokenTextEquals(source, tokens, lengths, start, "LinkedSource")) return AST_PARAMETER_LINKED_SOURCE_ARRAY;
    return AST_PARAMETER_ARRAY;
  }
  if (count >= 4 && (tokenTextEquals(source, tokens, lengths, start, "Array") ||
      tokenTextEquals(source, tokens, lengths, start, "ReadonlyArray")) &&
      tokens.kinds[start + 1] === SyntaxKind.LessThanToken)
    return tokenTextEquals(source, tokens, lengths, start + 2, "string")
      ? AST_PARAMETER_STRING_ARRAY : AST_PARAMETER_ARRAY;
  return 0;
}

function hasLineBreak(source: Bytes, start: number, end: number): boolean {
  for (let i = start; i < end; i++)
    if (source.getUint8(i) === 0x0a || source.getUint8(i) === 0x0d) return true;
  return false;
}

function binaryPrecedence(tokens: TokenTable, token: number): number {
  if (tokens.kinds[token] === SyntaxKind.InstanceOfKeyword || tokens.kinds[token] === SyntaxKind.InKeyword) return 5;
  if (isAssignmentOperator(tokens.kinds[token])) return 1;
  if (tokens.kinds[token] === SyntaxKind.BarBarToken || tokens.kinds[token] === SyntaxKind.QuestionQuestionToken) return 2;
  if (tokens.kinds[token] === SyntaxKind.AmpersandAmpersandToken) return 3;
  if (tokens.kinds[token] === SyntaxKind.BarToken) return 4;
  if (tokens.kinds[token] === SyntaxKind.CaretToken) return 5;
  if (tokens.kinds[token] === SyntaxKind.AmpersandToken) return 6;
  if (tokens.kinds[token] === SyntaxKind.EqualsEqualsToken || tokens.kinds[token] === SyntaxKind.EqualsEqualsEqualsToken ||
      tokens.kinds[token] === SyntaxKind.ExclamationEqualsToken || tokens.kinds[token] === SyntaxKind.ExclamationEqualsEqualsToken) return 7;
  if (tokens.kinds[token] === SyntaxKind.LessThanToken || tokens.kinds[token] === SyntaxKind.LessThanEqualsToken ||
      tokens.kinds[token] === SyntaxKind.GreaterThanToken || tokens.kinds[token] === SyntaxKind.GreaterThanEqualsToken) return 8;
  if (tokens.kinds[token] === SyntaxKind.LessThanLessThanToken || tokens.kinds[token] === SyntaxKind.GreaterThanGreaterThanToken ||
      tokens.kinds[token] === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) return 9;
  if (tokens.kinds[token] === SyntaxKind.PlusToken || tokens.kinds[token] === SyntaxKind.MinusToken) return 10;
  if (tokens.kinds[token] === SyntaxKind.AsteriskAsteriskToken) return 12;
  if (tokens.kinds[token] === SyntaxKind.AsteriskToken || tokens.kinds[token] === SyntaxKind.SlashToken ||
      tokens.kinds[token] === SyntaxKind.PercentToken) return 11;
  return 0;
}

function isAssignmentOperator(kind: number): boolean {
  return kind === SyntaxKind.EqualsToken || kind === SyntaxKind.PlusEqualsToken ||
    kind === SyntaxKind.MinusEqualsToken || kind === SyntaxKind.AsteriskEqualsToken ||
    kind === SyntaxKind.AsteriskAsteriskEqualsToken || kind === SyntaxKind.SlashEqualsToken ||
    kind === SyntaxKind.PercentEqualsToken || kind === SyntaxKind.LessThanLessThanEqualsToken ||
    kind === SyntaxKind.GreaterThanGreaterThanEqualsToken ||
    kind === SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken ||
    kind === SyntaxKind.AmpersandEqualsToken || kind === SyntaxKind.BarEqualsToken ||
    kind === SyntaxKind.BarBarEqualsToken || kind === SyntaxKind.AmpersandAmpersandEqualsToken ||
    kind === SyntaxKind.QuestionQuestionEqualsToken;
}

// First source grammar slice: `const|let|var name = literalOrName;`.
// AST storage is SoA; source values remain spans into the original Bytes.
export function parse(source: Bytes): AstTable {
  const lexical = lex(source);
  const tokens = lexical.tokens;
  const tokenLengths = lexical.tokenLengths;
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
      const statement = embedded.firstChildren[0];
      const expression = statement === -1 ? -1 : embedded.firstChildren[statement];
      if (expression === -1)
        throw new SyntaxError(`expected an expression in template at byte ${expressionStart}`);

      const copyExpression = (sourceTable: AstTable, sourceNode: number, parent: number): number => {
        const copy = appendNode(
          ast,
          sourceTable.kinds[sourceNode],
          parent,
          expressionStart + sourceTable.starts[sourceNode],
          nodeLength(sourceTable, sourceNode),
        );
        ast.operatorKinds[copy] = sourceTable.operatorKinds[sourceNode];
        ast.numericValues[copy] = sourceTable.numericValues[sourceNode];
        ast.nameIds[copy] = sourceTable.nameIds[sourceNode];
        ast.literalValid[copy] = sourceTable.literalValid[sourceNode];
        ast.flags[copy] = sourceTable.flags[sourceNode];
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

  const parseSuffix = (initial: number): number => {
    let expression = initial;
    while (true) {
      if (tokens.kinds[token] === SyntaxKind.QuestionDotToken) {
        const operatorKind = tokens.kinds[token++];
        if (tokens.kinds[token] === SyntaxKind.OpenBracketToken) {
          token++;
          const index = tokens.kinds[token] === SyntaxKind.CloseBracketToken ? -1 : parseBinary(1);
          if (tokens.kinds[token] !== SyntaxKind.CloseBracketToken)
            throw new SyntaxError(`expected ']' after optional element access at byte ${tokens.starts[token]}`);
          const end = tokens.starts[token] + tokenLength(tokens, tokenLengths, token);
          const access = appendNode(ast, SyntaxKind.ElementAccessExpression, -1,
            ast.starts[expression], end - ast.starts[expression]);
          addAstFlags(ast, access, AST_FLAG_OPTIONAL_ACCESS);
          attachChild(ast, access, expression);
          if (index !== -1) attachChild(ast, access, index);
          expression = access;
          token++;
          continue;
        }
        if (!isIdentifierName(tokens.kinds[token])) {
          const propertyStart = tokens.starts[token];
          const operatorStart = tokens.starts[token - 1];
          const propertyByte = propertyStart < source.length ? source.getUint8(propertyStart) : 0;
          const operatorByte = operatorStart < source.length ? source.getUint8(operatorStart) : 0;
          throw new SyntaxError(
            `expected property name after '?.' at byte ${propertyStart} (operator byte ${operatorStart}: 0x${operatorByte.toString(16)}, next byte: 0x${propertyByte.toString(16)}, token kind: ${tokens.kinds[token]})`,
          );
        }
        const property = appendNode(ast, SyntaxKind.Identifier, -1, tokens.starts[token], tokenLength(tokens, tokenLengths, token));
        const start = ast.starts[expression];
        const end = ast.starts[property] + nodeLength(ast, property);
        const access = appendNode(ast, SyntaxKind.PropertyAccessExpression, -1, start, end - start);
        addAstFlags(ast, access, AST_FLAG_OPTIONAL_ACCESS);
        setNodeOperatorKind(ast, access, operatorKind);
        attachChild(ast, access, expression);
        attachChild(ast, access, property);
        expression = access;
        token++;
        continue;
      }
      if (tokens.kinds[token] === SyntaxKind.DotToken) {
        const operatorKind = tokens.kinds[token++];
        if (!isIdentifierName(tokens.kinds[token]))
          throw new SyntaxError(`expected property name at byte ${tokens.starts[token]}`);
        const property = appendNode(ast, SyntaxKind.Identifier, -1, tokens.starts[token], tokenLength(tokens, tokenLengths, token));
        const start = ast.starts[expression];
        const end = ast.starts[property] + nodeLength(ast, property);
        const access = appendNode(ast, SyntaxKind.PropertyAccessExpression, -1, start, end - start);
        setNodeOperatorKind(ast, access, operatorKind);
        attachChild(ast, access, expression);
        attachChild(ast, access, property);
        expression = access;
        token++;
        continue;
      }
      if (tokens.kinds[token] === SyntaxKind.OpenBracketToken) {
        token++;
        const index = tokens.kinds[token] === SyntaxKind.CloseBracketToken ? -1 : parseBinary(1);
        if (tokens.kinds[token] !== SyntaxKind.CloseBracketToken)
          throw new SyntaxError(`expected ']' at byte ${tokens.starts[token]}`);
        const end = tokens.starts[token] + tokenLength(tokens, tokenLengths, token);
        const access = appendNode(ast, SyntaxKind.ElementAccessExpression, -1, ast.starts[expression], end - ast.starts[expression]);
        attachChild(ast, access, expression);
        if (index !== -1) attachChild(ast, access, index);
        expression = access;
        token++;
        continue;
      }
      if (tokens.kinds[token] === SyntaxKind.OpenParenToken) {
        const call = appendNode(ast, SyntaxKind.CallExpression, -1, ast.starts[expression], 0);
        attachChild(ast, call, expression);
        token++;
        while (tokens.kinds[token] !== SyntaxKind.CloseParenToken) {
          if (tokens.kinds[token] === SyntaxKind.DotDotDotToken) {
            const spreadStart = tokens.starts[token++];
            const spread = appendNode(ast, SyntaxKind.SpreadElement, call, spreadStart, 0);
            const value = parseBinary(1);
            attachChild(ast, spread, value);
            setNodeLength(ast, spread, ast.starts[value] + nodeLength(ast, value) - spreadStart);
          } else attachChild(ast, call, parseBinary(1));
          if (tokens.kinds[token] === SyntaxKind.CommaToken) {
            token++;
            if (tokens.kinds[token] === SyntaxKind.CloseParenToken) break;
          } else break;
        }
        if (tokens.kinds[token] !== SyntaxKind.CloseParenToken)
          throw new SyntaxError(`expected ')' at byte ${tokens.starts[token]}`);
        const end = tokens.starts[token] + tokenLength(tokens, tokenLengths, token);
        setNodeLength(ast, call, end - ast.starts[call]);
        expression = call;
        token++;
        continue;
      }
      if ((tokens.kinds[token] === SyntaxKind.PlusPlusToken || tokens.kinds[token] === SyntaxKind.MinusMinusToken)) {
        const operator = token++;
        const end = tokens.starts[operator] + tokenLength(tokens, tokenLengths, operator);
        const update = appendNode(ast, SyntaxKind.PostfixUnaryExpression, -1, ast.starts[expression], end - ast.starts[expression]);
        setNodeOperatorKind(ast, update, tokens.kinds[operator]);
        attachChild(ast, update, expression);
        expression = update;
        continue;
      }
      if (tokens.kinds[token] === SyntaxKind.ExclamationToken) {
        const operator = token++;
        const end = tokens.starts[operator] + tokenLength(tokens, tokenLengths, operator);
        const nonNull = appendNode(ast, SyntaxKind.NonNullExpression, -1, ast.starts[expression], end - ast.starts[expression]);
        setNodeOperatorKind(ast, nonNull, tokens.kinds[operator]);
        attachChild(ast, nonNull, expression);
        expression = nonNull;
        continue;
      }
      if (tokens.kinds[token] === SyntaxKind.AsKeyword ||
          tokens.kinds[token] === SyntaxKind.SatisfiesKeyword) {
        token++;
        const typeStart = token;
        let angle = 0, square = 0, brace = 0, paren = 0;
        while (tokens.kinds[token] !== SyntaxKind.EndOfFileToken) {
          const kind = tokens.kinds[token];
          if (angle === 0 && square === 0 && brace === 0 && paren === 0 &&
              [SyntaxKind.CommaToken, SyntaxKind.ColonToken, SyntaxKind.CloseParenToken, SyntaxKind.CloseBracketToken,
               SyntaxKind.CloseBraceToken, SyntaxKind.SemicolonToken, SyntaxKind.EqualsToken,
               SyntaxKind.PlusToken, SyntaxKind.MinusToken, SyntaxKind.AsteriskToken,
               SyntaxKind.SlashToken, SyntaxKind.PercentToken, SyntaxKind.AmpersandAmpersandToken,
               SyntaxKind.BarBarToken, SyntaxKind.QuestionQuestionToken].includes(kind)) break;
          if (kind === SyntaxKind.LessThanToken) angle++;
          else if (kind === SyntaxKind.GreaterThanToken && angle > 0) angle--;
          else if (kind === SyntaxKind.GreaterThanGreaterThanToken && angle >= 2) angle -= 2;
          else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken && angle >= 3) angle -= 3;
          else if (kind === SyntaxKind.OpenBracketToken) square++;
          else if (kind === SyntaxKind.CloseBracketToken && square > 0) square--;
          else if (kind === SyntaxKind.OpenBraceToken) brace++;
          else if (kind === SyntaxKind.CloseBraceToken && brace > 0) brace--;
          else if (kind === SyntaxKind.OpenParenToken) paren++;
          else if (kind === SyntaxKind.CloseParenToken && paren > 0) paren--;
          token++;
        }
        if (token === typeStart)
          throw new SyntaxError(`expected type after 'as' at byte ${tokens.starts[token]}`);
        setNodeLength(ast, expression,
          tokens.starts[token - 1] + tokenLength(tokens, tokenLengths, token - 1) - ast.starts[expression]);
        continue;
      }
      return expression;
    }
  };

  const parseBindingPattern = (parent: number): number => {
    const open = tokens.kinds[token];
    if (open !== SyntaxKind.OpenBraceToken && open !== SyntaxKind.OpenBracketToken)
      throw new SyntaxError(`expected binding pattern at byte ${tokens.starts[token]}`);
    const close = open === SyntaxKind.OpenBraceToken ? SyntaxKind.CloseBraceToken : SyntaxKind.CloseBracketToken;
    const patternStart = tokens.starts[token++];
    const kind = open === SyntaxKind.OpenBraceToken ? SyntaxKind.ObjectBindingPattern : SyntaxKind.ArrayBindingPattern;
    const pattern = appendNode(ast, kind, parent, patternStart, 0);
    while (tokens.kinds[token] !== close && tokens.kinds[token] !== SyntaxKind.EndOfFileToken) {
      if (open === SyntaxKind.OpenBracketToken && tokens.kinds[token] === SyntaxKind.CommaToken) {
        appendNode(ast, SyntaxKind.OmittedExpression, pattern, tokens.starts[token], 0);
        token++;
        continue;
      }
      const elementStart = tokens.starts[token];
      const binding = appendNode(ast, SyntaxKind.BindingElement, pattern, elementStart, 0);
      if (tokens.kinds[token] === SyntaxKind.DotDotDotToken) token++;
      if (open === SyntaxKind.OpenBraceToken) {
        if (!isIdentifierName(tokens.kinds[token]))
          throw new SyntaxError(`expected property name in binding pattern at byte ${tokens.starts[token]}`);
        const propertyStart = tokens.starts[token];
        const propertyLength = tokenLength(tokens, tokenLengths, token);
        token++;
        if (tokens.kinds[token] === SyntaxKind.ColonToken) {
          appendNode(ast, SyntaxKind.Identifier, binding, propertyStart, propertyLength);
          token++;
          if (tokens.kinds[token] === SyntaxKind.OpenBraceToken || tokens.kinds[token] === SyntaxKind.OpenBracketToken)
            parseBindingPattern(binding);
          else {
            if (!isIdentifierName(tokens.kinds[token]))
              throw new SyntaxError(`expected binding name at byte ${tokens.starts[token]}`);
            appendNode(ast, SyntaxKind.Identifier, binding, tokens.starts[token], tokenLength(tokens, tokenLengths, token));
            token++;
          }
        } else {
          appendNode(ast, SyntaxKind.Identifier, binding, propertyStart, propertyLength);
        }
      } else if (tokens.kinds[token] === SyntaxKind.OpenBraceToken || tokens.kinds[token] === SyntaxKind.OpenBracketToken) {
        parseBindingPattern(binding);
      } else {
        if (!isIdentifierName(tokens.kinds[token]))
          throw new SyntaxError(`expected binding name at byte ${tokens.starts[token]}`);
        appendNode(ast, SyntaxKind.Identifier, binding, tokens.starts[token], tokenLength(tokens, tokenLengths, token));
        token++;
      }
      setNodeLength(ast, binding,
        tokens.starts[token - 1] + tokenLength(tokens, tokenLengths, token - 1) - elementStart);
      if (tokens.kinds[token] === SyntaxKind.CommaToken) {
        token++;
        continue;
      }
      if (tokens.kinds[token] !== close)
        throw new SyntaxError(`expected ',' in binding pattern at byte ${tokens.starts[token]}`);
    }
    if (tokens.kinds[token] !== close)
      throw new SyntaxError(`unterminated binding pattern at byte ${patternStart}`);
    const end = tokens.starts[token] + tokenLength(tokens, tokenLengths, token++);
    setNodeLength(ast, pattern, end - patternStart);
    return pattern;
  };

  const parseAtom = (): number => {
    if (tokens.kinds[token] === SyntaxKind.OpenBracketToken) {
      const start = tokens.starts[token++];
      const literal = appendNode(ast, SyntaxKind.ArrayLiteralExpression, -1, start, 0);

      while (tokens.kinds[token] !== SyntaxKind.CloseBracketToken) {
        // A comma encountered where an element is expected represents an
        // omitted array slot. Preserve it in the AST so the zero-filled
        // runtime allocation keeps the correct length and subsequent indexes.
        if (tokens.kinds[token] === SyntaxKind.CommaToken) {
          appendNode(ast, SyntaxKind.OmittedExpression, literal, tokens.starts[token], 0);
          token++;
          continue;
        }
        if (tokens.kinds[token] === SyntaxKind.DotDotDotToken) {
          const spreadStart = tokens.starts[token++];
          const spread = appendNode(ast, SyntaxKind.SpreadElement, literal, spreadStart, 0);
          const expression = parseBinary(1);
          attachChild(ast, spread, expression);
          setNodeLength(ast, spread, ast.starts[expression] + nodeLength(ast, expression) - spreadStart);
        } else {
          attachChild(ast, literal, parseBinary(1));
        }
        if (tokens.kinds[token] === SyntaxKind.CommaToken) {
          token++;
          if (tokens.kinds[token] === SyntaxKind.CloseBracketToken) break;
        } else {
          break;
        }
      }

      if (tokens.kinds[token] !== SyntaxKind.CloseBracketToken)
        throw new SyntaxError(`expected ']' at byte ${tokens.starts[token]}`);
      const end = tokens.starts[token] + tokenLength(tokens, tokenLengths, token++);
      setNodeLength(ast, literal, end - start);
      return parseSuffix(literal);
    }

    if (tokens.kinds[token] === SyntaxKind.OpenBraceToken) {
      const start = tokens.starts[token++];
      const literal = appendNode(ast, SyntaxKind.ObjectLiteralExpression, -1, start, 0);

      while (tokens.kinds[token] !== SyntaxKind.CloseBraceToken) {
        if (tokens.kinds[token] === SyntaxKind.DotDotDotToken) {
          const spreadStart = tokens.starts[token++];
          const spread = appendNode(ast, SyntaxKind.SpreadAssignment, literal, spreadStart, 0);
          const value = parseBinary(1);
          attachChild(ast, spread, value);
          setNodeLength(ast, spread, ast.starts[value] + nodeLength(ast, value) - spreadStart);
        } else {
          const propertyKind = tokens.kinds[token];
          if (!isIdentifierName(propertyKind) && propertyKind !== SyntaxKind.StringLiteral &&
              propertyKind !== SyntaxKind.NumericLiteral)
            throw new SyntaxError(`expected object property name at byte ${tokens.starts[token]}`);
          const propertyStart = tokens.starts[token];
          const nameLength = tokenLength(tokens, tokenLengths, token);
          const hasInitializer = tokens.kinds[token + 1] === SyntaxKind.ColonToken;
          const isMethod = tokens.kinds[token + 1] === SyntaxKind.OpenParenToken;
          const property = appendNode(
            ast,
            hasInitializer ? SyntaxKind.PropertyAssignment : SyntaxKind.ShorthandPropertyAssignment,
            literal,
            propertyStart,
            0,
          );
          appendNode(ast,
            propertyKind === SyntaxKind.StringLiteral || propertyKind === SyntaxKind.NumericLiteral
              ? propertyKind : SyntaxKind.Identifier,
            property, propertyStart, nameLength);
          token++;
          if (hasInitializer) {
            token++;
            const value = parseBinary(1);
            attachChild(ast, property, value);
            setNodeLength(ast, property, ast.starts[value] + nodeLength(ast, value) - propertyStart);
          } else if (isMethod) {
            let parenDepth = 0;
            while (true) {
              if (tokens.kinds[token] === SyntaxKind.OpenParenToken) parenDepth++;
              else if (tokens.kinds[token] === SyntaxKind.CloseParenToken) parenDepth--;
              token++;
              if (parenDepth === 0) break;
              if (tokens.kinds[token] === SyntaxKind.EndOfFileToken)
                throw new SyntaxError("unterminated object method parameters at byte " + propertyStart);
            }
            if (tokens.kinds[token] === SyntaxKind.ColonToken) {
              token++;
              while (tokens.kinds[token] !== SyntaxKind.OpenBraceToken &&
                  tokens.kinds[token] !== SyntaxKind.EndOfFileToken) token++;
            }
            if (tokens.kinds[token] !== SyntaxKind.OpenBraceToken)
              throw new SyntaxError("expected object method body at byte " + tokens.starts[token]);
            let braceDepth = 0;
            while (true) {
              if (tokens.kinds[token] === SyntaxKind.OpenBraceToken) braceDepth++;
              else if (tokens.kinds[token] === SyntaxKind.CloseBraceToken) braceDepth--;
              token++;
              if (braceDepth === 0) break;
              if (tokens.kinds[token] === SyntaxKind.EndOfFileToken)
                throw new SyntaxError("unterminated object method body at byte " + propertyStart);
            }
            setNodeLength(ast, property,
              tokens.starts[token - 1] + tokenLength(tokens, tokenLengths, token - 1) - propertyStart);
          } else {
            setNodeLength(ast, property, nameLength);
          }
        }

        if (tokens.kinds[token] === SyntaxKind.CommaToken) {
          token++;
          if (tokens.kinds[token] === SyntaxKind.CloseBraceToken) break;
        } else {
          break;
        }
      }

      if (tokens.kinds[token] !== SyntaxKind.CloseBraceToken)
        throw new SyntaxError(`expected '}' at byte ${tokens.starts[token]}`);
      const end = tokens.starts[token] + tokenLength(tokens, tokenLengths, token++);
      setNodeLength(ast, literal, end - start);
      return parseSuffix(literal);
    }

    if (tokens.kinds[token] === SyntaxKind.OpenParenToken) {
      let depth = 0;
      let closing = -1;
      for (let lookahead = token; lookahead < tokens.kinds.length; lookahead++) {
        if (tokens.kinds[lookahead] === SyntaxKind.OpenParenToken) depth++;
        else if (tokens.kinds[lookahead] === SyntaxKind.CloseParenToken && --depth === 0) {
          closing = lookahead;
          break;
        }
      }
      let hasConditionalQuestion = false;
      for (let lookahead = token + 1; closing !== -1 && lookahead < closing; lookahead++) {
        if (tokens.kinds[lookahead] === SyntaxKind.QuestionToken &&
            tokens.kinds[lookahead + 1] !== SyntaxKind.ColonToken) {
          hasConditionalQuestion = true;
          break;
        }
      }
      let arrowToken = closing + 1;
      if (closing !== -1 && !hasConditionalQuestion &&
          tokens.kinds[arrowToken] === SyntaxKind.ColonToken) {
        let angle = 0, square = 0, brace = 0, paren = 0;
        arrowToken++;
        while (arrowToken < tokens.kinds.length) {
          const kind = tokens.kinds[arrowToken];
          if (kind === SyntaxKind.EqualsGreaterThanToken && angle === 0 && square === 0 &&
              brace === 0 && paren === 0) break;
          if (kind === SyntaxKind.LessThanToken) angle++;
          else if (kind === SyntaxKind.GreaterThanToken && angle > 0) angle--;
          else if (kind === SyntaxKind.GreaterThanGreaterThanToken && angle >= 2) angle -= 2;
          else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken && angle >= 3) angle -= 3;
          else if (kind === SyntaxKind.OpenBracketToken) square++;
          else if (kind === SyntaxKind.CloseBracketToken && square > 0) square--;
          else if (kind === SyntaxKind.OpenBraceToken) brace++;
          else if (kind === SyntaxKind.CloseBraceToken && brace > 0) brace--;
          else if (kind === SyntaxKind.OpenParenToken) paren++;
          else if (kind === SyntaxKind.CloseParenToken && paren > 0) paren--;
          arrowToken++;
        }
      }
      if (closing !== -1 && tokens.kinds[arrowToken] === SyntaxKind.EqualsGreaterThanToken) {
        const start = tokens.starts[token++];
        const arrow = appendNode(ast, SyntaxKind.ArrowFunction, -1, start, 0);
        while (tokens.kinds[token] !== SyntaxKind.CloseParenToken) {
          if (!isIdentifierName(tokens.kinds[token]))
            throw new SyntaxError(`expected arrow parameter at byte ${tokens.starts[token]}`);
          const parameterStart = tokens.starts[token];
          const parameter = appendNode(ast, SyntaxKind.Parameter, arrow, parameterStart, 0);
          const identifier = appendNode(ast, SyntaxKind.Identifier, parameter, parameterStart,
            tokenLength(tokens, tokenLengths, token));
          token++;
          if (tokens.kinds[token] === SyntaxKind.QuestionToken) token++;
          if (tokens.kinds[token] === SyntaxKind.ColonToken) {
            token++;
            const typeStart = token;
            let angle = 0, square = 0, brace = 0, paren = 0;
            while (tokens.kinds[token] !== SyntaxKind.EndOfFileToken) {
              const kind = tokens.kinds[token];
              if (angle === 0 && square === 0 && brace === 0 && paren === 0 &&
                  (kind === SyntaxKind.CommaToken || kind === SyntaxKind.CloseParenToken)) break;
              if (kind === SyntaxKind.LessThanToken) angle++;
              else if (kind === SyntaxKind.GreaterThanToken && angle > 0) angle--;
          else if (kind === SyntaxKind.GreaterThanGreaterThanToken && angle >= 2) angle -= 2;
          else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken && angle >= 3) angle -= 3;
              else if (kind === SyntaxKind.OpenBracketToken) square++;
              else if (kind === SyntaxKind.CloseBracketToken && square > 0) square--;
              else if (kind === SyntaxKind.OpenBraceToken) brace++;
              else if (kind === SyntaxKind.CloseBraceToken && brace > 0) brace--;
              else if (kind === SyntaxKind.OpenParenToken) paren++;
              else if (kind === SyntaxKind.CloseParenToken && paren > 0) paren--;
              token++;
            }
            ast.parameterTypes[identifier] = parameterTypeKind(source, tokens, tokenLengths, typeStart, token);
          }
          if (tokens.kinds[token] === SyntaxKind.CommaToken) token++;
          else break;
        }
        if (tokens.kinds[token] !== SyntaxKind.CloseParenToken)
          throw new SyntaxError(`expected ')' after arrow parameters at byte ${tokens.starts[token]}`);
        token++;
        if (tokens.kinds[token] === SyntaxKind.ColonToken) {
          const returnTypeStart = token + 1;
          ast.returnTypes[arrow] = parameterTypeKind(source, tokens, tokenLengths, returnTypeStart, arrowToken);
          token = arrowToken;
        }
        if (tokens.kinds[token] !== SyntaxKind.EqualsGreaterThanToken)
          throw new SyntaxError(`expected '=>' after arrow parameters at byte ${tokens.starts[token]}`);
        token++;
        let body: number;
        if (tokens.kinds[token] === SyntaxKind.OpenBraceToken) body = parseBlock(arrow);
        else {
          body = parseBinary(1);
          attachChild(ast, arrow, body);
        }
        setNodeLength(ast, arrow, ast.starts[body] + nodeLength(ast, body) - start);
        return arrow;
      }
      const start = tokens.starts[token++];
      let expression = parseBinary(1);
      if (tokens.kinds[token] === SyntaxKind.CommaToken) {
        const sequence = appendNode(ast, SyntaxKind.CommaListExpression, -1, ast.starts[expression], 0);
        attachChild(ast, sequence, expression);
        while (tokens.kinds[token] === SyntaxKind.CommaToken) {
          token++;
          if (tokens.kinds[token] === SyntaxKind.CloseParenToken)
            throw new SyntaxError(`expected expression after ',' at byte ${tokens.starts[token]}`);
          attachChild(ast, sequence, parseBinary(1));
        }
        const last = lastChild(ast, sequence);
        setNodeLength(ast, sequence, ast.starts[last] + nodeLength(ast, last) - ast.starts[expression]);
        expression = sequence;
      }
      if (tokens.kinds[token] !== SyntaxKind.CloseParenToken)
        throw new SyntaxError(`expected ')' at byte ${tokens.starts[token]}`);
      const end = tokens.starts[token] + tokenLength(tokens, tokenLengths, token++);
      const grouped = appendNode(ast, SyntaxKind.ParenthesizedExpression, -1, start, end - start);
      attachChild(ast, grouped, expression);
      return parseSuffix(grouped);
    }
    const isAwait = tokens.kinds[token] === SyntaxKind.AwaitKeyword;
    const isTypeOf = tokens.kinds[token] === SyntaxKind.TypeOfKeyword;
    const isDelete = tokens.kinds[token] === SyntaxKind.DeleteKeyword;
    const isNew = tokens.kinds[token] === SyntaxKind.NewKeyword;
    const isPrefix = tokens.kinds[token] === SyntaxKind.ExclamationToken || tokens.kinds[token] === SyntaxKind.PlusToken ||
      tokens.kinds[token] === SyntaxKind.MinusToken || tokens.kinds[token] === SyntaxKind.PlusPlusToken ||
      tokens.kinds[token] === SyntaxKind.MinusMinusToken || tokens.kinds[token] === SyntaxKind.TildeToken;
    if (isNew) {
      const start = tokens.starts[token++];
      const callee = parseAtom();
      let target = callee;
      if (tokens.kinds[token] === SyntaxKind.LessThanToken) {
        let angle = 0;
        while (true) {
          const kind = tokens.kinds[token];
          if (kind === SyntaxKind.LessThanToken) angle++;
          else if (kind === SyntaxKind.GreaterThanToken) angle--;
          else if (kind === SyntaxKind.GreaterThanGreaterThanToken) angle -= 2;
          else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) angle -= 3;
          if (kind === SyntaxKind.EndOfFileToken)
            throw new SyntaxError(`expected '>' in constructor type arguments at byte ${tokens.starts[token]}`);
          token++;
          if (angle <= 0) break;
        }
        if (angle < 0)
          throw new SyntaxError(`unexpected '>' in constructor type arguments at byte ${tokens.starts[token - 1]}`);
      }
      if (tokens.kinds[token] === SyntaxKind.OpenParenToken) {
        const call = appendNode(ast, SyntaxKind.CallExpression, -1, ast.starts[callee], 0);
        attachChild(ast, call, callee);
        token++;
        while (tokens.kinds[token] !== SyntaxKind.CloseParenToken) {
          if (tokens.kinds[token] === SyntaxKind.DotDotDotToken) {
            const spreadStart = tokens.starts[token++];
            const spread = appendNode(ast, SyntaxKind.SpreadElement, call, spreadStart, 0);
            const value = parseBinary(1);
            attachChild(ast, spread, value);
            setNodeLength(ast, spread, ast.starts[value] + nodeLength(ast, value) - spreadStart);
          } else attachChild(ast, call, parseBinary(1));
          if (tokens.kinds[token] === SyntaxKind.CommaToken) token++;
          else break;
        }
        if (tokens.kinds[token] !== SyntaxKind.CloseParenToken)
          throw new SyntaxError(`expected ')' at byte ${tokens.starts[token]}`);
        const end = tokens.starts[token] + tokenLength(tokens, tokenLengths, token++);
        setNodeLength(ast, call, end - ast.starts[call]);
        target = call;
      }
      const end = ast.starts[target] + nodeLength(ast, target);
      const expression = appendNode(ast, SyntaxKind.NewExpression, -1, start, end - start);
      setNodeOperatorKind(ast, expression, SyntaxKind.NewKeyword);
      attachChild(ast, expression, target);
      return expression;
    }
    if (isAwait || isTypeOf || isPrefix || isDelete) {
      const operatorKind = tokens.kinds[token];
      const start = tokens.starts[token++];
      const operand = parseAtom();
      const end = ast.starts[operand] + nodeLength(ast, operand);
      const unary = appendNode(ast,
        isDelete ? SyntaxKind.DeleteExpression : isAwait ? SyntaxKind.AwaitExpression :
          isTypeOf ? SyntaxKind.TypeOfExpression : SyntaxKind.PrefixUnaryExpression,
        -1, start, end - start);
      setNodeOperatorKind(ast, unary, operatorKind);
      attachChild(ast, unary, operand);
      return unary;
    }
    const kind = tokens.kinds[token];
    if (kind !== SyntaxKind.NumericLiteral && kind !== SyntaxKind.StringLiteral &&
        kind !== SyntaxKind.RegularExpressionLiteral &&
        kind !== SyntaxKind.NoSubstitutionTemplateLiteral && kind !== SyntaxKind.TemplateHead &&
        kind !== SyntaxKind.Identifier && kind !== SyntaxKind.TypeKeyword &&
        kind !== SyntaxKind.FromKeyword && kind !== SyntaxKind.OfKeyword && kind !== SyntaxKind.TrueKeyword &&
        kind !== SyntaxKind.FalseKeyword && kind !== SyntaxKind.NullKeyword)
      throw new SyntaxError(`expected literal or identifier at byte ${tokens.starts[token]}`);
    let node: number;
    if ((kind === SyntaxKind.NoSubstitutionTemplateLiteral || kind === SyntaxKind.TemplateHead) && tokenByte(source, tokens, token, 0) === 0x60) {
      const start = tokens.starts[token];
      const length = tokenLength(tokens, tokenLengths, token);
      const marker = findTemplateMarker(start + length, start + 1);
      node = marker === -1
        ? appendNode(ast, SyntaxKind.NoSubstitutionTemplateLiteral, -1, start, length)
        : parseTemplateExpression(start, length, marker);
    } else {
      const nodeKind = kind === SyntaxKind.TypeKeyword ? SyntaxKind.Identifier : kind;
      node = appendNode(ast, nodeKind, -1, tokens.starts[token], tokenLength(tokens, tokenLengths, token));
    }
    token++;
    if (kind === SyntaxKind.Identifier && tokens.kinds[token] === SyntaxKind.EqualsGreaterThanToken) {
      const start = ast.starts[node];
      const arrow = appendNode(ast, SyntaxKind.ArrowFunction, -1, start, 0);
      const parameter = appendNode(ast, SyntaxKind.Parameter, arrow, start, nodeLength(ast, node));
      attachChild(ast, parameter, node);
      token++;
      let body: number;
      if (tokens.kinds[token] === SyntaxKind.OpenBraceToken) body = parseBlock(arrow);
      else {
        body = parseBinary(1);
        attachChild(ast, arrow, body);
      }
      setNodeLength(ast, arrow, ast.starts[body] + nodeLength(ast, body) - start);
      return arrow;
    }
    return parseSuffix(node);
  };

  const parseBinary = (minimum: number, allowIn = true): number => {
    let left = parseAtom();
    while (true) {
      if (minimum <= 1 && tokens.kinds[token] === SyntaxKind.QuestionToken) {
        const operatorKind = tokens.kinds[token++];
        const whenTrue = parseBinary(1, allowIn);
        if (tokens.kinds[token] !== SyntaxKind.ColonToken)
          throw new SyntaxError(`expected ':' in conditional expression at byte ${tokens.starts[token]}`);
        token++;
        const whenFalse = parseBinary(1, allowIn);
        const end = ast.starts[whenFalse] + nodeLength(ast, whenFalse);
        const conditional = appendNode(ast, SyntaxKind.ConditionalExpression, -1,
          ast.starts[left], end - ast.starts[left]);
        setNodeOperatorKind(ast, conditional, operatorKind);
        attachChild(ast, conditional, left);
        attachChild(ast, conditional, whenTrue);
        attachChild(ast, conditional, whenFalse);
        left = conditional;
        continue;
      }
      if (!allowIn && tokens.kinds[token] === SyntaxKind.InKeyword) return left;
      const precedence = binaryPrecedence(tokens, token);
      if (precedence < minimum) return left;
      const operatorKind = tokens.kinds[token];
      token++;
      const assignment = isAssignmentOperator(operatorKind);
      const right = parseBinary(precedence + (assignment || tokens.kinds[token - 1] === SyntaxKind.AsteriskAsteriskToken ? 0 : 1), allowIn);
      const start = ast.starts[left];
      const end = ast.starts[right] + nodeLength(ast, right);
      const expression = appendNode(ast, SyntaxKind.BinaryExpression,
        -1, start, end - start);
      setNodeOperatorKind(ast, expression, operatorKind);
      attachChild(ast, expression, left);
      attachChild(ast, expression, right);
      if (operatorKind === SyntaxKind.AmpersandAmpersandToken)
        addAstFlags(ast, expression, AST_FLAG_LOGICAL_AND);
      else if (operatorKind === SyntaxKind.BarBarToken)
        addAstFlags(ast, expression, AST_FLAG_LOGICAL_OR);
      left = expression;
    }
  };

  const parseIf = (parent: number): void => {
    const start = tokens.starts[token];
    const branch = appendNode(ast, SyntaxKind.IfStatement, parent, start, 0);
    token++;
    if (tokens.kinds[token] !== SyntaxKind.OpenParenToken)
      throw new SyntaxError(`expected '(' after if at byte ${tokens.starts[token]}`);
    token++;
    const condition = parseBinary(1);
    attachChild(ast, branch, condition);
    if (tokens.kinds[token] !== SyntaxKind.CloseParenToken)
      throw new SyntaxError(`expected ')' after if condition at byte ${tokens.starts[token]}`);
    token++;

    const parseBranchBody = (): number => {
      if (tokens.kinds[token] === SyntaxKind.OpenBraceToken) return parseBlock(branch);
      if (tokens.kinds[token] === SyntaxKind.SemicolonToken) {
        const body = appendNode(ast, SyntaxKind.EmptyStatement, branch, tokens.starts[token],
          tokenLength(tokens, tokenLengths, token));
        token++;
        return body;
      }
      parseStatement(branch);
      return lastChild(ast, branch);
    };

    let body = parseBranchBody();
    let end = ast.starts[body] + nodeLength(ast, body);
    if (tokens.kinds[token] === SyntaxKind.ElseKeyword) {
      token++;
      body = tokens.kinds[token] === SyntaxKind.IfKeyword ? (parseIf(branch), lastChild(ast, branch)) : parseBranchBody();
      end = ast.starts[body] + nodeLength(ast, body);
    }
    setNodeLength(ast, branch, end - start);
  };

  const parseWhile = (parent: number): void => {
    const start = tokens.starts[token++];
    const loop = appendNode(ast, SyntaxKind.WhileStatement, parent, start, 0);
    if (tokens.kinds[token] !== SyntaxKind.OpenParenToken)
      throw new SyntaxError(`expected '(' after while at byte ${tokens.starts[token]}`);
    token++;
    const condition = parseBinary(1);
    attachChild(ast, loop, condition);
    if (tokens.kinds[token] !== SyntaxKind.CloseParenToken)
      throw new SyntaxError(`expected ')' after while condition at byte ${tokens.starts[token]}`);
    token++;
    parseStatement(loop);
    const body = lastChild(ast, loop);
    setNodeLength(ast, loop, ast.starts[body] + nodeLength(ast, body) - start);
  };

  const parseFor = (parent: number): void => {
    const start = tokens.starts[token++];
    const loop = appendNode(ast, SyntaxKind.ForStatement, parent, start, 0);
    if (tokens.kinds[token] !== SyntaxKind.OpenParenToken)
      throw new SyntaxError(`expected '(' after for at byte ${tokens.starts[token]}`);
    token++;

    const isEmptyInitializer = tokens.kinds[token] === SyntaxKind.SemicolonToken;
    const isDeclaration = tokens.kinds[token] === SyntaxKind.LetKeyword ||
      tokens.kinds[token] === SyntaxKind.ConstKeyword || tokens.kinds[token] === SyntaxKind.VarKeyword;
    const initializerStart = tokens.starts[token];
    let statement = -1;
    let declaration = -1;
    if (isEmptyInitializer) {
      appendNode(ast, SyntaxKind.OmittedExpression, loop, initializerStart, 0);
      token++;
    } else if (isDeclaration) {
      const declarationStart = tokens.starts[token++];
      statement = appendNode(ast, SyntaxKind.VariableStatement, loop, declarationStart, 0);
      declaration = appendNode(ast, SyntaxKind.VariableDeclaration, statement, tokens.starts[token], 0);
      if (tokens.kinds[token] === SyntaxKind.OpenBracketToken) {
        const patternStart = tokens.starts[token++];
        const pattern = appendNode(ast, SyntaxKind.ArrayBindingPattern, declaration, patternStart, 0);
        while (tokens.kinds[token] !== SyntaxKind.CloseBracketToken) {
          if (!isIdentifierName(tokens.kinds[token]))
            throw new SyntaxError(`expected binding name in for-of pattern at byte ${tokens.starts[token]}`);
          const nameStart = tokens.starts[token];
          const binding = appendNode(ast, SyntaxKind.BindingElement, pattern, nameStart, 0);
          appendNode(ast, SyntaxKind.Identifier, binding, nameStart, tokenLength(tokens, tokenLengths, token));
          token++;
          if (tokens.kinds[token] === SyntaxKind.CommaToken) token++;
          else break;
        }
        if (tokens.kinds[token] !== SyntaxKind.CloseBracketToken)
          throw new SyntaxError(`expected ']' after for-of pattern at byte ${tokens.starts[token]}`);
        const end = tokens.starts[token] + tokenLength(tokens, tokenLengths, token++);
        setNodeLength(ast, pattern, end - patternStart);
      } else {
        if (!isIdentifierName(tokens.kinds[token]))
          throw new SyntaxError(`expected loop variable name at byte ${tokens.starts[token]}`);
        appendNode(ast, SyntaxKind.Identifier, declaration, tokens.starts[token], tokenLength(tokens, tokenLengths, token));
        token++;
      }
    } else {
      statement = appendNode(ast, SyntaxKind.ExpressionStatement, loop, initializerStart, 0);
      const expressionInitializer = parseBinary(1, false);
      attachChild(ast, statement, expressionInitializer);
    }
    if (!isEmptyInitializer && (tokens.kinds[token] === SyntaxKind.OfKeyword ||
        tokens.kinds[token] === SyntaxKind.InKeyword)) {
      const isForIn = tokens.kinds[token] === SyntaxKind.InKeyword;
      ast.kinds[loop] = isForIn ? SyntaxKind.ForInStatement : SyntaxKind.ForOfStatement;
      setNodeLength(ast, statement, tokens.starts[token - 1] + tokenLength(tokens, tokenLengths, token - 1) - initializerStart);
      if (isDeclaration) setNodeLength(ast, declaration, tokenLength(tokens, tokenLengths, token - 1));
      token++;
      const iterable = parseBinary(1);
      attachChild(ast, loop, iterable);
      if (tokens.kinds[token] !== SyntaxKind.CloseParenToken)
        throw new SyntaxError(`expected ')' after for-in/of expression at byte ${tokens.starts[token]}`);
      token++;
      let bodyEnd: number;
      if (tokens.kinds[token] === SyntaxKind.OpenBraceToken) {
        const block = parseBlock(loop);
        bodyEnd = ast.starts[block] + nodeLength(ast, block);
      } else if (tokens.kinds[token] === SyntaxKind.SemicolonToken) {
        const bodyStart = tokens.starts[token];
        const body = appendNode(ast, SyntaxKind.EmptyStatement, loop, bodyStart, tokenLength(tokens, tokenLengths, token));
        bodyEnd = bodyStart + nodeLength(ast, body);
        token++;
      } else {
        parseStatement(loop);
        const body = lastChild(ast, loop);
        bodyEnd = ast.starts[body] + nodeLength(ast, body);
      }
      setNodeLength(ast, loop, bodyEnd - start);
      return;
    }
    if (!isEmptyInitializer) {
      if (isDeclaration) {
        if (tokens.kinds[token] !== SyntaxKind.EqualsToken)
          throw new SyntaxError(`expected '=' in loop initializer at byte ${tokens.starts[token]}`);
        token++;
        const initializer = parseBinary(1);
        attachChild(ast, declaration, initializer);
        if (tokens.kinds[token] !== SyntaxKind.SemicolonToken)
          throw new SyntaxError(`expected ';' after loop initializer at byte ${tokens.starts[token]}`);
        setNodeLength(ast, statement, tokens.starts[token] + tokenLength(tokens, tokenLengths, token) - initializerStart);
        setNodeLength(ast, declaration, ast.starts[initializer] + nodeLength(ast, initializer) - ast.starts[declaration]);
        token++;
      } else {
        if (tokens.kinds[token] !== SyntaxKind.SemicolonToken)
          throw new SyntaxError(`expected ';' after loop initializer at byte ${tokens.starts[token]}`);
        setNodeLength(ast, statement, tokens.starts[token] + tokenLength(tokens, tokenLengths, token) - initializerStart);
        token++;
      }
    }
    if (tokens.kinds[token] === SyntaxKind.SemicolonToken) {
      appendNode(ast, SyntaxKind.OmittedExpression, loop, tokens.starts[token], 0);
    } else {
      attachChild(ast, loop, parseBinary(1));
    }
    if (tokens.kinds[token] !== SyntaxKind.SemicolonToken)
      throw new SyntaxError(`expected ';' after loop condition at byte ${tokens.starts[token]}`);
    token++;
    if (tokens.kinds[token] === SyntaxKind.CloseParenToken) {
      appendNode(ast, SyntaxKind.OmittedExpression, loop, tokens.starts[token], 0);
    } else {
      const first = parseBinary(1);
      if (tokens.kinds[token] === SyntaxKind.CommaToken) {
        const sequence = appendNode(ast, SyntaxKind.CommaListExpression, -1, ast.starts[first], 0);
        attachChild(ast, sequence, first);
        while (tokens.kinds[token] === SyntaxKind.CommaToken) {
          token++;
          if (tokens.kinds[token] === SyntaxKind.CloseParenToken)
            throw new SyntaxError(`expected expression after ',' in for increment at byte ${tokens.starts[token]}`);
          attachChild(ast, sequence, parseBinary(1));
        }
        const last = lastChild(ast, sequence);
        setNodeLength(ast, sequence, ast.starts[last] + nodeLength(ast, last) - ast.starts[first]);
        attachChild(ast, loop, sequence);
      } else attachChild(ast, loop, first);
    }
    if (tokens.kinds[token] !== SyntaxKind.CloseParenToken)
      throw new SyntaxError(`expected ')' after for clauses at byte ${tokens.starts[token]}`);
    token++;

    if (tokens.kinds[token] === SyntaxKind.OpenBraceToken) {
      const block = parseBlock(loop);
      setNodeLength(ast, loop, ast.starts[block] + nodeLength(ast, block) - start);
    } else if (tokens.kinds[token] === SyntaxKind.SemicolonToken) {
      const bodyStart = tokens.starts[token];
      const body = appendNode(ast, SyntaxKind.EmptyStatement, loop, bodyStart, tokenLength(tokens, tokenLengths, token));
      setNodeLength(ast, loop, ast.starts[body] + nodeLength(ast, body) - start);
      token++;
    } else if (tokens.kinds[token] === SyntaxKind.IfKeyword || tokens.kinds[token] === SyntaxKind.ForKeyword ||
        tokens.kinds[token] === SyntaxKind.TryKeyword || tokens.kinds[token] === SyntaxKind.ConstKeyword ||
        tokens.kinds[token] === SyntaxKind.LetKeyword || tokens.kinds[token] === SyntaxKind.VarKeyword ||
        tokens.kinds[token] === SyntaxKind.ThrowKeyword || tokens.kinds[token] === SyntaxKind.ReturnKeyword) {
      parseStatement(loop);
      const body = lastChild(ast, loop);
      setNodeLength(ast, loop, ast.starts[body] + nodeLength(ast, body) - start);
    } else {
      const bodyStart = tokens.starts[token];
      const body = appendNode(ast, SyntaxKind.ExpressionStatement, loop, bodyStart, 0);
      const expression = parseBinary(1);
      attachChild(ast, body, expression);
      if (tokens.kinds[token] !== SyntaxKind.SemicolonToken)
        throw new SyntaxError(`expected ';' after loop body at byte ${tokens.starts[token]}`);
      const end = tokens.starts[token] + tokenLength(tokens, tokenLengths, token);
      setNodeLength(ast, body, end - bodyStart);
      setNodeLength(ast, loop, end - start);
      token++;
    }
  };

  const parseImport = (parent: number): void => {
    const start = tokens.starts[token++]; // import
    if (tokens.kinds[token] === SyntaxKind.TypeKeyword) {
      token++;
      while (tokens.kinds[token] !== SyntaxKind.StringLiteral && tokens.kinds[token] !== SyntaxKind.EndOfFileToken) token++;
      if (tokens.kinds[token] === SyntaxKind.StringLiteral) token++;
      if (tokens.kinds[token] === SyntaxKind.SemicolonToken) token++;
      return;
    }
    const declaration = appendNode(ast, SyntaxKind.ImportDeclaration, parent, start, 0);
    const addBinding = (bindingStart: number, bindingEnd: number, importedStart?: number, importedEnd?: number, localStart?: number, localEnd?: number): void => {
      const binding = appendNode(ast, SyntaxKind.ImportSpecifier, declaration, bindingStart, bindingEnd - bindingStart);
      if (importedStart !== undefined && importedEnd !== undefined)
        appendNode(ast, SyntaxKind.Identifier, binding, importedStart, importedEnd - importedStart);
      if (localStart !== undefined && localEnd !== undefined)
        appendNode(ast, SyntaxKind.Identifier, binding, localStart, localEnd - localStart);
    };
    const expectPunctuation = (value: string): void => {
      if (tokens.kinds[token] !== syntaxKindForText(value))
        throw new SyntaxError(`expected '${value}' in import at byte ${tokens.starts[token]}`);
      token++;
    };

    // `import "module"` has no local bindings.
    if (tokens.kinds[token] === SyntaxKind.StringLiteral) {
      appendNode(ast, SyntaxKind.StringLiteral, declaration, tokens.starts[token], tokenLength(tokens, tokenLengths, token));
      token++;
    } else {
      if (isIdentifierName(tokens.kinds[token])) {
        const bindingStart = tokens.starts[token];
        const bindingEnd = bindingStart + tokenLength(tokens, tokenLengths, token++);
        const defaultClause = appendNode(ast, SyntaxKind.DefaultClause, declaration, bindingStart, bindingEnd - bindingStart);
        appendNode(ast, SyntaxKind.Identifier, defaultClause, bindingStart, bindingEnd - bindingStart);
        if (tokens.kinds[token] === SyntaxKind.CommaToken) token++;
      }

      if (tokens.kinds[token] === SyntaxKind.OpenBraceToken) {
        token++;
        if (tokens.kinds[token] === SyntaxKind.CloseBraceToken)
          throw new SyntaxError(`expected imported name at byte ${tokens.starts[token]}`);
        while (tokens.kinds[token] !== SyntaxKind.CloseBraceToken) {
          if (!isIdentifierName(tokens.kinds[token]))
            throw new SyntaxError(`expected imported name at byte ${tokens.starts[token]}`);
          const importedStart = tokens.starts[token];
          const importedEnd = importedStart + tokenLength(tokens, tokenLengths, token);
          token++;
          let localStart: number | undefined;
          let localEnd: number | undefined;
          if (tokens.kinds[token] === SyntaxKind.AsKeyword) {
            token++;
            if (!isIdentifierName(tokens.kinds[token]))
              throw new SyntaxError(`expected import alias at byte ${tokens.starts[token]}`);
            localStart = tokens.starts[token];
            localEnd = localStart + tokenLength(tokens, tokenLengths, token);
            token++;
          }
          addBinding(importedStart, localEnd ?? importedEnd, importedStart, importedEnd, localStart, localEnd);
          if (tokens.kinds[token] === SyntaxKind.CommaToken) token++;
          else break;
        }
        expectPunctuation("}");
      } else if (tokens.kinds[token] === SyntaxKind.AsteriskToken) {
        const bindingStart = tokens.starts[token++];
        if (tokens.kinds[token] !== SyntaxKind.AsKeyword)
          throw new SyntaxError(`expected 'as' in namespace import at byte ${tokens.starts[token]}`);
        token++;
        if (!isIdentifierName(tokens.kinds[token]))
          throw new SyntaxError(`expected namespace import name at byte ${tokens.starts[token]}`);
        const localStart = tokens.starts[token];
        const localEnd = localStart + tokenLength(tokens, tokenLengths, token);
        token++;
        const binding = appendNode(ast, SyntaxKind.NamespaceImport, declaration, bindingStart, localEnd - bindingStart);
        appendNode(ast, SyntaxKind.Identifier, binding, localStart, localEnd - localStart);
      }

      if (tokens.kinds[token] !== SyntaxKind.FromKeyword)
        throw new SyntaxError(`expected 'from' in import at byte ${tokens.starts[token]}`);
      token++;
      if (tokens.kinds[token] !== SyntaxKind.StringLiteral)
        throw new SyntaxError(`expected module string at byte ${tokens.starts[token]}`);
      appendNode(ast, SyntaxKind.StringLiteral, declaration, tokens.starts[token], tokenLength(tokens, tokenLengths, token));
      token++;
    }

    if (tokens.kinds[token] === SyntaxKind.SemicolonToken) token++;
    setNodeLength(ast, declaration, tokens.starts[token - 1] + tokenLength(tokens, tokenLengths, token - 1) - start);
  };

  const parseTry = (parent: number): void => {
    const start = tokens.starts[token++];
    const statement = appendNode(ast, SyntaxKind.TryStatement, parent, start, 0);
    if (tokens.kinds[token] !== SyntaxKind.OpenBraceToken)
      throw new SyntaxError(`expected block after try at byte ${tokens.starts[token]}`);
    parseBlock(statement);
    let hasHandler = false;
    if (tokens.kinds[token] === SyntaxKind.CatchKeyword) {
      hasHandler = true;
      const catchStart = tokens.starts[token++];
      const clause = appendNode(ast, SyntaxKind.CatchClause, statement, catchStart, 0);
      if (tokens.kinds[token] === SyntaxKind.OpenParenToken) {
        token++;
        if (!isIdentifierName(tokens.kinds[token]))
          throw new SyntaxError(`expected catch binding at byte ${tokens.starts[token]}`);
        appendNode(ast, SyntaxKind.Identifier, clause, tokens.starts[token], tokenLength(tokens, tokenLengths, token));
        token++;
        if (tokens.kinds[token] !== SyntaxKind.CloseParenToken)
          throw new SyntaxError(`expected ')' after catch binding at byte ${tokens.starts[token]}`);
        token++;
      }
      if (tokens.kinds[token] !== SyntaxKind.OpenBraceToken)
        throw new SyntaxError(`expected catch block at byte ${tokens.starts[token]}`);
      const block = parseBlock(clause);
      setNodeLength(ast, clause, ast.starts[block] + nodeLength(ast, block) - catchStart);
    }
    if (tokens.kinds[token] === SyntaxKind.FinallyKeyword) {
      hasHandler = true;
      token++;
      if (tokens.kinds[token] !== SyntaxKind.OpenBraceToken)
        throw new SyntaxError(`expected finally block at byte ${tokens.starts[token]}`);
      parseBlock(statement);
    }
    if (!hasHandler) throw new SyntaxError(`expected catch or finally after try block at byte ${tokens.starts[token]}`);
    const end = tokens.starts[token - 1] + tokenLength(tokens, tokenLengths, token - 1);
    setNodeLength(ast, statement, end - start);
  };

  const parseThrow = (parent: number): void => {
    const start = tokens.starts[token++];
    const statement = appendNode(ast, SyntaxKind.ThrowStatement, parent, start, 0);
    const expression = parseBinary(1);
    attachChild(ast, statement, expression);
    if (tokens.kinds[token] === SyntaxKind.SemicolonToken) {
      setNodeLength(ast, statement, tokens.starts[token] + tokenLength(tokens, tokenLengths, token) - start);
      token++;
    } else if (tokens.kinds[token] === SyntaxKind.EndOfFileToken ||
        hasLineBreak(source, ast.starts[expression] + nodeLength(ast, expression), tokens.starts[token])) {
      setNodeLength(ast, statement, ast.starts[expression] + nodeLength(ast, expression) - start);
    } else {
      throw new SyntaxError(`expected ';' after throw at byte ${tokens.starts[token]}`);
    }
  };

  const parseBreak = (parent: number): void => {
    const start = tokens.starts[token++];
    const statement = appendNode(ast, SyntaxKind.BreakStatement, parent, start, 0);
    const keywordEnd = start + tokenLength(tokens, tokenLengths, token - 1);
    if (isIdentifierName(tokens.kinds[token]) &&
        !hasLineBreak(source, keywordEnd, tokens.starts[token]))
      throw new SyntaxError(`labeled break is not supported at byte ${tokens.starts[token]}`);
    if (tokens.kinds[token] === SyntaxKind.SemicolonToken) {
      setNodeLength(ast, statement, tokens.starts[token] + tokenLength(tokens, tokenLengths, token) - start);
      token++;
    } else if (tokens.kinds[token] === SyntaxKind.EndOfFileToken ||
        tokens.kinds[token] === SyntaxKind.CloseBraceToken ||
        hasLineBreak(source, keywordEnd, tokens.starts[token])) {
      setNodeLength(ast, statement, keywordEnd - start);
    } else {
      throw new SyntaxError(`expected ';' after break at byte ${tokens.starts[token]}`);
    }
  };

  const parseSwitch = (parent: number): void => {
    const start = tokens.starts[token++];
    const statement = appendNode(ast, SyntaxKind.SwitchStatement, parent, start, 0);
    if (tokens.kinds[token] !== SyntaxKind.OpenParenToken)
      throw new SyntaxError(`expected '(' after switch at byte ${tokens.starts[token]}`);
    token++;
    const expression = parseBinary(1);
    attachChild(ast, statement, expression);
    if (tokens.kinds[token] !== SyntaxKind.CloseParenToken)
      throw new SyntaxError(`expected ')' after switch expression at byte ${tokens.starts[token]}`);
    token++;
    if (tokens.kinds[token] !== SyntaxKind.OpenBraceToken)
      throw new SyntaxError(`expected '{' after switch expression at byte ${tokens.starts[token]}`);
    token++;

    let hasDefault = false;
    while (tokens.kinds[token] !== SyntaxKind.CloseBraceToken) {
      if (tokens.kinds[token] === SyntaxKind.EndOfFileToken)
        throw new SyntaxError(`expected '}' after switch clauses at byte ${tokens.starts[token]}`);
      const clauseStart = tokens.starts[token];
      let clause: number;
      if (tokens.kinds[token] === SyntaxKind.CaseKeyword) {
        clause = appendNode(ast, SyntaxKind.CaseClause, statement, clauseStart, 0);
        token++;
        if (tokens.kinds[token] === SyntaxKind.ColonToken)
          throw new SyntaxError(`expected case expression at byte ${tokens.starts[token]}`);
        const caseExpression = parseBinary(1);
        attachChild(ast, clause, caseExpression);
        if (tokens.kinds[token] !== SyntaxKind.ColonToken)
          throw new SyntaxError(`expected ':' after case expression at byte ${tokens.starts[token]}`);
        token++;
      } else if (tokens.kinds[token] === SyntaxKind.DefaultKeyword) {
        if (hasDefault)
          throw new SyntaxError(`duplicate default clause at byte ${clauseStart}`);
        hasDefault = true;
        clause = appendNode(ast, SyntaxKind.DefaultClause, statement, clauseStart, 0);
        token++;
        if (tokens.kinds[token] !== SyntaxKind.ColonToken)
          throw new SyntaxError(`expected ':' after default at byte ${tokens.starts[token]}`);
        token++;
      } else {
        throw new SyntaxError(`expected 'case' or 'default' in switch at byte ${tokens.starts[token]}`);
      }

      while (tokens.kinds[token] !== SyntaxKind.CaseKeyword &&
          tokens.kinds[token] !== SyntaxKind.DefaultKeyword &&
          tokens.kinds[token] !== SyntaxKind.CloseBraceToken) {
        if (tokens.kinds[token] === SyntaxKind.EndOfFileToken)
          throw new SyntaxError(`expected '}' after switch clauses at byte ${tokens.starts[token]}`);
        parseStatement(clause);
      }
      const end = tokens.starts[token - 1] + tokenLength(tokens, tokenLengths, token - 1);
      setNodeLength(ast, clause, end - clauseStart);
    }

    const end = tokens.starts[token] + tokenLength(tokens, tokenLengths, token);
    setNodeLength(ast, statement, end - start);
    token++;
  };

  const parseReturn = (parent: number): void => {
    const start = tokens.starts[token++];
    const statement = appendNode(ast, SyntaxKind.ReturnStatement, parent, start, 0);
    const keywordEnd = start + tokenLength(tokens, tokenLengths, token - 1);
    const noExpression = tokens.kinds[token] === SyntaxKind.SemicolonToken ||
      tokens.kinds[token] === SyntaxKind.CloseBraceToken ||
      tokens.kinds[token] === SyntaxKind.EndOfFileToken ||
      hasLineBreak(source, keywordEnd, tokens.starts[token]);
    if (noExpression) {
      if (tokens.kinds[token] === SyntaxKind.SemicolonToken) {
        setNodeLength(ast, statement, tokens.starts[token] + tokenLength(tokens, tokenLengths, token) - start);
        token++;
      } else {
        setNodeLength(ast, statement, keywordEnd - start);
      }
      return;
    }

    const expression = parseBinary(1);
    attachChild(ast, statement, expression);
    const expressionEnd = ast.starts[expression] + nodeLength(ast, expression);
    if (tokens.kinds[token] === SyntaxKind.SemicolonToken) {
      setNodeLength(ast, statement, tokens.starts[token] + tokenLength(tokens, tokenLengths, token) - start);
      token++;
    } else if (tokens.kinds[token] === SyntaxKind.CloseBraceToken || tokens.kinds[token] === SyntaxKind.EndOfFileToken ||
        hasLineBreak(source, expressionEnd, tokens.starts[token])) {
      setNodeLength(ast, statement, expressionEnd - start);
    } else {
      throw new SyntaxError(`expected ';' after return at byte ${tokens.starts[token]}`);
    }
  };

  const parseFunctionDeclaration = (parent: number, isAsync = false): void => {
    const start = tokens.starts[token];
    if (isAsync) token++;
    if (tokens.kinds[token] !== SyntaxKind.FunctionKeyword)
      throw new SyntaxError(`expected function keyword at byte ${tokens.starts[token]}`);
    token++;
    const declaration = appendNode(ast, SyntaxKind.FunctionDeclaration, parent, start, 0);
    if (!isIdentifierName(tokens.kinds[token]))
      throw new SyntaxError(`expected function name at byte ${tokens.starts[token]}`);
    appendNode(ast, SyntaxKind.Identifier, declaration, tokens.starts[token], tokenLength(tokens, tokenLengths, token));
    token++;
    if (tokens.kinds[token] === SyntaxKind.LessThanToken) {
      let angle = 0;
      while (true) {
        const kind = tokens.kinds[token];
        if (kind === SyntaxKind.LessThanToken) angle++;
        else if (kind === SyntaxKind.GreaterThanToken) angle--;
        else if (kind === SyntaxKind.GreaterThanGreaterThanToken) angle -= 2;
        else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) angle -= 3;
        if (kind === SyntaxKind.EndOfFileToken)
          throw new SyntaxError(`expected '>' in function type parameters at byte ${tokens.starts[token]}`);
        token++;
        if (angle <= 0) break;
      }
      if (angle < 0)
        throw new SyntaxError(`unexpected '>' in function type parameters at byte ${tokens.starts[token - 1]}`);
    }
    if (tokens.kinds[token] !== SyntaxKind.OpenParenToken)
      throw new SyntaxError(`expected '(' after function name at byte ${tokens.starts[token]}`);
    token++;
    const skipType = (stops: number[]): void => {
      let angle = 0, square = 0, brace = 0, paren = 0;
      while (tokens.kinds[token] !== SyntaxKind.EndOfFileToken) {
        const kind = tokens.kinds[token];
        if (angle === 0 && square === 0 && brace === 0 && paren === 0 && stops.includes(kind)) return;
        if (kind === SyntaxKind.LessThanToken) angle++;
        else if (kind === SyntaxKind.GreaterThanToken && angle > 0) angle--;
        else if (kind === SyntaxKind.GreaterThanGreaterThanToken && angle > 0)
          angle = Math.max(0, angle - 2);
        else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken && angle > 0)
          angle = Math.max(0, angle - 3);
        else if (kind === SyntaxKind.OpenBracketToken) square++;
        else if (kind === SyntaxKind.CloseBracketToken && square > 0) square--;
        else if (kind === SyntaxKind.OpenBraceToken) brace++;
        else if (kind === SyntaxKind.CloseBraceToken && brace > 0) brace--;
        else if (kind === SyntaxKind.OpenParenToken) paren++;
        else if (kind === SyntaxKind.CloseParenToken && paren > 0) paren--;
        token++;
      }
    };
    while (tokens.kinds[token] !== SyntaxKind.CloseParenToken) {
      if (!isIdentifierName(tokens.kinds[token]))
        throw new SyntaxError(`expected parameter name at byte ${tokens.starts[token]}`);
      const parameter = appendNode(ast, SyntaxKind.Identifier, declaration, tokens.starts[token], tokenLength(tokens, tokenLengths, token));
      token++;
      if (tokens.kinds[token] === SyntaxKind.QuestionToken) token++;
      if (tokens.kinds[token] === SyntaxKind.ColonToken) {
        token++;
        const typeStart = token;
        skipType([SyntaxKind.CommaToken, SyntaxKind.CloseParenToken, SyntaxKind.EqualsToken]);
        ast.parameterTypes[parameter] = parameterTypeKind(source, tokens, tokenLengths, typeStart, token);
      }
      if (tokens.kinds[token] === SyntaxKind.EqualsToken) {
        token++;
        parseBinary(1);
      }
      if (tokens.kinds[token] === SyntaxKind.CommaToken) token++;
      else break;
    }
    if (tokens.kinds[token] !== SyntaxKind.CloseParenToken)
      throw new SyntaxError(`expected ')' after function parameters at byte ${tokens.starts[token]}`);
    token++;
    if (tokens.kinds[token] === SyntaxKind.ColonToken) {
      token++;
      const returnTypeStart = token;
      if (tokens.kinds[token] === SyntaxKind.OpenBraceToken) {
        let depth = 0;
        while (true) {
          const kind = tokens.kinds[token];
          if (kind === SyntaxKind.OpenBraceToken) depth++;
          else if (kind === SyntaxKind.CloseBraceToken) depth--;
          token++;
          if (depth === 0) break;
          if (tokens.kinds[token] === SyntaxKind.EndOfFileToken)
            throw new SyntaxError(`unterminated object return type at byte ${start}`);
        }
      }
      skipType([SyntaxKind.OpenBraceToken, SyntaxKind.SemicolonToken]);
      ast.returnTypes[declaration] = parameterTypeKind(source, tokens, tokenLengths, returnTypeStart, token);
    }
    if (tokens.kinds[token] === SyntaxKind.SemicolonToken) {
      setNodeLength(ast, declaration,
        tokens.starts[token] + tokenLength(tokens, tokenLengths, token) - start);
      token++;
      return;
    }
    const body = parseBlock(declaration);
    setNodeLength(ast, declaration, ast.starts[body] + nodeLength(ast, body) - start);
  };

  const parseBlock = (parent: number): number => {
    const start = tokens.starts[token];
    if (tokens.kinds[token] !== SyntaxKind.OpenBraceToken)
      throw new SyntaxError(`expected '{' at byte ${start}`);
    const block = appendNode(ast, SyntaxKind.Block, parent, start, 0);
    token++;
    while (tokens.kinds[token] !== SyntaxKind.CloseBraceToken) {
      if (tokens.kinds[token] === SyntaxKind.EndOfFileToken)
        throw new SyntaxError(`expected '}' at byte ${tokens.starts[token]}`);
      parseStatement(block);
    }
    const end = tokens.starts[token] + tokenLength(tokens, tokenLengths, token);
    setNodeLength(ast, block, end - start);
    token++;
    return block;
  };

  const parseTypeAlias = (parent: number): void => {
    const start = tokens.starts[token++];
    const declaration = appendNode(ast, SyntaxKind.TypeAliasDeclaration, parent, start, 0);
    if (!isIdentifierName(tokens.kinds[token]))
      throw new SyntaxError(`expected type alias name at byte ${tokens.starts[token]}`);
    appendNode(ast, SyntaxKind.Identifier, declaration, tokens.starts[token], tokenLength(tokens, tokenLengths, token));
    token++;

    // Generic parameters and the right-hand type are syntax-only for this
    // compiler phase. Consume their balanced delimiters without reparsing raw
    // source or confusing object-type braces with statement boundaries.
    let angle = 0, square = 0, brace = 0, paren = 0;
    if (tokens.kinds[token] === SyntaxKind.LessThanToken) {
      while (true) {
        const kind = tokens.kinds[token];
        if (kind === SyntaxKind.LessThanToken) angle++;
        else if (kind === SyntaxKind.GreaterThanToken) angle--;
        else if (kind === SyntaxKind.GreaterThanGreaterThanToken) angle -= 2;
        else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) angle -= 3;
        else if (kind === SyntaxKind.EndOfFileToken)
          throw new SyntaxError(`expected '>' in type alias at byte ${tokens.starts[token]}`);
        token++;
        if (angle <= 0) break;
      }
    }
    if (tokens.kinds[token] !== SyntaxKind.EqualsToken)
      throw new SyntaxError(`expected '=' in type alias at byte ${tokens.starts[token]}`);
    token++;
    const typeStart = token;
    while (tokens.kinds[token] !== SyntaxKind.EndOfFileToken) {
      const kind = tokens.kinds[token];
      if (angle === 0 && square === 0 && brace === 0 && paren === 0) {
        if (kind === SyntaxKind.SemicolonToken) break;
        const previous = token > typeStart ? tokens.kinds[token - 1] : -1;
        const continuesUnion = kind === SyntaxKind.BarToken || kind === SyntaxKind.AmpersandToken ||
          previous === SyntaxKind.BarToken || previous === SyntaxKind.AmpersandToken;
        if (token > typeStart && !continuesUnion && hasLineBreak(source,
          tokens.starts[token - 1] + tokenLength(tokens, tokenLengths, token - 1),
          tokens.starts[token])) break;
      }
      if (kind === SyntaxKind.LessThanToken) angle++;
      else if (kind === SyntaxKind.GreaterThanToken) {
        if (angle === 0) throw new SyntaxError(`unexpected '>' in type alias at byte ${tokens.starts[token]}`);
        angle--;
      } else if (kind === SyntaxKind.GreaterThanGreaterThanToken) {
        if (angle < 2) throw new SyntaxError(`unexpected '>>' in type alias at byte ${tokens.starts[token]}`);
        angle -= 2;
      } else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) {
        if (angle < 3) throw new SyntaxError(`unexpected '>>>' in type alias at byte ${tokens.starts[token]}`);
        angle -= 3;
      } else if (kind === SyntaxKind.OpenBracketToken) square++;
      else if (kind === SyntaxKind.CloseBracketToken) {
        if (square === 0) throw new SyntaxError(`unexpected ']' in type alias at byte ${tokens.starts[token]}`);
        square--;
      } else if (kind === SyntaxKind.OpenBraceToken) brace++;
      else if (kind === SyntaxKind.CloseBraceToken) {
        if (brace === 0) break;
        brace--;
      } else if (kind === SyntaxKind.OpenParenToken) paren++;
      else if (kind === SyntaxKind.CloseParenToken) {
        if (paren === 0) throw new SyntaxError(`unexpected ')' in type alias at byte ${tokens.starts[token]}`);
        paren--;
      }
      token++;
    }
    if (token === typeStart || angle !== 0 || square !== 0 || brace !== 0 || paren !== 0)
      throw new SyntaxError(`incomplete type alias at byte ${tokens.starts[token]}`);
    if (tokens.kinds[token] === SyntaxKind.SemicolonToken) token++;
    const endToken = token - 1;
    setNodeLength(ast, declaration,
      tokens.starts[endToken] + tokenLength(tokens, tokenLengths, endToken) - start);
  };

  const parseClassDeclaration = (parent: number): void => {
    const start = tokens.starts[token++];
    if (!isIdentifierName(tokens.kinds[token]))
      throw new SyntaxError(`expected class name at byte ${tokens.starts[token]}`);
    const declaration = appendNode(ast, SyntaxKind.ClassDeclaration, parent, start, 0);
    appendNode(ast, SyntaxKind.Identifier, declaration, tokens.starts[token], tokenLength(tokens, tokenLengths, token));
    token++;

    let heritageAngle = 0, heritageParen = 0, heritageSquare = 0;
    while (tokens.kinds[token] !== SyntaxKind.EndOfFileToken &&
        tokens.kinds[token] !== SyntaxKind.OpenBraceToken) {
      const kind = tokens.kinds[token];
      if (kind === SyntaxKind.LessThanToken) heritageAngle++;
      else if (kind === SyntaxKind.GreaterThanToken && heritageAngle > 0) heritageAngle--;
      else if (kind === SyntaxKind.GreaterThanGreaterThanToken && heritageAngle >= 2) heritageAngle -= 2;
      else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken && heritageAngle >= 3) heritageAngle -= 3;
      else if (kind === SyntaxKind.OpenParenToken) heritageParen++;
      else if (kind === SyntaxKind.CloseParenToken && heritageParen > 0) heritageParen--;
      else if (kind === SyntaxKind.OpenBracketToken) heritageSquare++;
      else if (kind === SyntaxKind.CloseBracketToken && heritageSquare > 0) heritageSquare--;
      token++;
    }
    if (tokens.kinds[token] !== SyntaxKind.OpenBraceToken)
      throw new SyntaxError(`expected class body at byte ${tokens.starts[token]}`);
    token++;

    const classBodyStart = token - 1;
    while (tokens.kinds[token] !== SyntaxKind.CloseBraceToken) {
      if (tokens.kinds[token] === SyntaxKind.EndOfFileToken)
        throw new SyntaxError(`unterminated class body at byte ${start}`);
      if (tokens.kinds[token] === SyntaxKind.SemicolonToken) {
        token++;
        continue;
      }

      const memberStartToken = token;
      while (tokenTextEquals(source, tokens, tokenLengths, token, "public") ||
          tokenTextEquals(source, tokens, tokenLengths, token, "private") ||
          tokenTextEquals(source, tokens, tokenLengths, token, "protected") ||
          tokenTextEquals(source, tokens, tokenLengths, token, "static") ||
          tokenTextEquals(source, tokens, tokenLengths, token, "readonly") ||
          tokenTextEquals(source, tokens, tokenLengths, token, "abstract") ||
          tokenTextEquals(source, tokens, tokenLengths, token, "declare") ||
          tokenTextEquals(source, tokens, tokenLengths, token, "override") ||
          tokenTextEquals(source, tokens, tokenLengths, token, "async"))
        token++;
      if (tokens.kinds[token] === SyntaxKind.AsteriskToken) token++;

      const memberNameToken = token;
      const memberNameKind = tokens.kinds[memberNameToken];
      let nameNodeKind = SyntaxKind.Identifier;
      if (memberNameKind === SyntaxKind.StringLiteral || memberNameKind === SyntaxKind.NumericLiteral)
        nameNodeKind = memberNameKind;
      if (!isIdentifierName(memberNameKind) && memberNameKind !== SyntaxKind.StringLiteral &&
          memberNameKind !== SyntaxKind.NumericLiteral && memberNameKind !== SyntaxKind.OpenBracketToken) {
        token++;
        continue;
      }

      let computedName = false;
      if (memberNameKind === SyntaxKind.OpenBracketToken) {
        computedName = true;
        let squareDepth = 0;
        while (true) {
          if (tokens.kinds[token] === SyntaxKind.OpenBracketToken) squareDepth++;
          else if (tokens.kinds[token] === SyntaxKind.CloseBracketToken) squareDepth--;
          token++;
          if (squareDepth === 0) break;
          if (tokens.kinds[token] === SyntaxKind.EndOfFileToken)
            throw new SyntaxError(`unterminated computed class member name at byte ${tokens.starts[memberNameToken]}`);
        }
      } else {
        token++;
      }

      let scan = token;
      let angle = 0;
      let method = false;
      while (tokens.kinds[scan] !== SyntaxKind.EndOfFileToken &&
          tokens.kinds[scan] !== SyntaxKind.SemicolonToken &&
          tokens.kinds[scan] !== SyntaxKind.EqualsToken &&
          tokens.kinds[scan] !== SyntaxKind.CloseBraceToken) {
        const kind = tokens.kinds[scan];
        if (kind === SyntaxKind.LessThanToken) angle++;
        else if (kind === SyntaxKind.GreaterThanToken && angle > 0) angle--;
        else if (kind === SyntaxKind.GreaterThanGreaterThanToken && angle >= 2) angle -= 2;
        else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken && angle >= 3) angle -= 3;
        else if (kind === SyntaxKind.ColonToken && angle === 0) break;
        else if (kind === SyntaxKind.OpenParenToken && angle === 0) {
          method = true;
          break;
        }
        scan++;
      }

      const isConstructor = !computedName &&
        tokenTextEquals(source, tokens, tokenLengths, memberNameToken, "constructor");
      const memberKind = method
        ? isConstructor ? SyntaxKind.Constructor : SyntaxKind.MethodDeclaration
        : SyntaxKind.PropertyDeclaration;
      const memberStart = tokens.starts[memberStartToken];
      const member = appendNode(ast, memberKind, declaration, memberStart, 0);
      if (computedName) {
        appendNode(ast, SyntaxKind.ComputedPropertyName, member,
          tokens.starts[memberNameToken], tokens.starts[token - 1] +
            tokenLength(tokens, tokenLengths, token - 1) - tokens.starts[memberNameToken]);
      } else {
        appendNode(ast, nameNodeKind, member, tokens.starts[memberNameToken],
          tokenLength(tokens, tokenLengths, memberNameToken));
      }

      if (method) {
        token = scan;
        let parenDepth = 0;
        while (true) {
          if (tokens.kinds[token] === SyntaxKind.OpenParenToken) parenDepth++;
          else if (tokens.kinds[token] === SyntaxKind.CloseParenToken) parenDepth--;
          token++;
          if (parenDepth === 0) break;
          if (tokens.kinds[token] === SyntaxKind.EndOfFileToken)
            throw new SyntaxError(`unterminated class method parameters at byte ${memberStart}`);
        }

        let angleDepth = 0, squareDepth = 0;
        while (tokens.kinds[token] !== SyntaxKind.EndOfFileToken &&
            tokens.kinds[token] !== SyntaxKind.OpenBraceToken &&
            tokens.kinds[token] !== SyntaxKind.SemicolonToken &&
            tokens.kinds[token] !== SyntaxKind.CloseBraceToken) {
          const kind = tokens.kinds[token];
          if (kind === SyntaxKind.LessThanToken) angleDepth++;
          else if (kind === SyntaxKind.GreaterThanToken && angleDepth > 0) angleDepth--;
          else if (kind === SyntaxKind.GreaterThanGreaterThanToken && angleDepth >= 2) angleDepth -= 2;
          else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken && angleDepth >= 3) angleDepth -= 3;
          else if (kind === SyntaxKind.OpenBracketToken) squareDepth++;
          else if (kind === SyntaxKind.CloseBracketToken && squareDepth > 0) squareDepth--;
          token++;
        }
        if (tokens.kinds[token] === SyntaxKind.OpenBraceToken) {
          let depth = 0;
          while (true) {
            if (tokens.kinds[token] === SyntaxKind.OpenBraceToken) depth++;
            else if (tokens.kinds[token] === SyntaxKind.CloseBraceToken) depth--;
            token++;
            if (depth === 0) break;
            if (tokens.kinds[token] === SyntaxKind.EndOfFileToken)
              throw new SyntaxError(`unterminated class method body at byte ${memberStart}`);
          }
        } else if (tokens.kinds[token] === SyntaxKind.SemicolonToken) {
          token++;
        }
      } else {
        let parenDepth = 0, squareDepth = 0, braceDepth = 0, angleDepth = 0;
        while (tokens.kinds[token] !== SyntaxKind.EndOfFileToken) {
          const kind = tokens.kinds[token];
          if (kind === SyntaxKind.SemicolonToken && parenDepth === 0 &&
              squareDepth === 0 && braceDepth === 0 && angleDepth === 0) {
            token++;
            break;
          }
          if (kind === SyntaxKind.CloseBraceToken && parenDepth === 0 &&
              squareDepth === 0 && braceDepth === 0 && angleDepth === 0) break;
          if (token > memberNameToken + 1 && parenDepth === 0 && squareDepth === 0 &&
              braceDepth === 0 && angleDepth === 0 &&
              hasLineBreak(source, tokens.starts[token - 1] +
                tokenLength(tokens, tokenLengths, token - 1), tokens.starts[token]) &&
              isIdentifierName(kind)) break;
          if (kind === SyntaxKind.OpenParenToken) parenDepth++;
          else if (kind === SyntaxKind.CloseParenToken && parenDepth > 0) parenDepth--;
          else if (kind === SyntaxKind.OpenBracketToken) squareDepth++;
          else if (kind === SyntaxKind.CloseBracketToken && squareDepth > 0) squareDepth--;
          else if (kind === SyntaxKind.OpenBraceToken) braceDepth++;
          else if (kind === SyntaxKind.CloseBraceToken && braceDepth > 0) braceDepth--;
          else if (kind === SyntaxKind.LessThanToken) angleDepth++;
          else if (kind === SyntaxKind.GreaterThanToken && angleDepth > 0) angleDepth--;
          else if (kind === SyntaxKind.GreaterThanGreaterThanToken && angleDepth >= 2) angleDepth -= 2;
          else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken && angleDepth >= 3) angleDepth -= 3;
          token++;
        }
      }

      const memberEndToken = token - 1;
      if (memberEndToken >= memberNameToken)
        setNodeLength(ast, member,
          tokens.starts[memberEndToken] + tokenLength(tokens, tokenLengths, memberEndToken) - memberStart);
    }

    const endToken = token++;
    setNodeLength(ast, declaration,
      tokens.starts[endToken] + tokenLength(tokens, tokenLengths, endToken) - start);
    if (classBodyStart < 0) throw new SyntaxError(`invalid class body at byte ${start}`);
  };

  const parseInterfaceDeclaration = (parent: number): void => {
    const start = tokens.starts[token++];
    if (!isIdentifierName(tokens.kinds[token]))
      throw new SyntaxError(`expected interface name at byte ${tokens.starts[token]}`);
    const declaration = appendNode(ast, SyntaxKind.InterfaceDeclaration, parent, start, 0);
    appendNode(ast, SyntaxKind.Identifier, declaration, tokens.starts[token], tokenLength(tokens, tokenLengths, token));
    token++;
    let angle = 0, paren = 0, square = 0;
    while (tokens.kinds[token] !== SyntaxKind.EndOfFileToken &&
        tokens.kinds[token] !== SyntaxKind.OpenBraceToken) {
      const kind = tokens.kinds[token];
      if (kind === SyntaxKind.LessThanToken) angle++;
      else if (kind === SyntaxKind.GreaterThanToken && angle > 0) angle--;
          else if (kind === SyntaxKind.GreaterThanGreaterThanToken && angle >= 2) angle -= 2;
          else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken && angle >= 3) angle -= 3;
      else if (kind === SyntaxKind.OpenParenToken) paren++;
      else if (kind === SyntaxKind.CloseParenToken && paren > 0) paren--;
      else if (kind === SyntaxKind.OpenBracketToken) square++;
      else if (kind === SyntaxKind.CloseBracketToken && square > 0) square--;
      token++;
    }
    if (tokens.kinds[token] !== SyntaxKind.OpenBraceToken)
      throw new SyntaxError(`expected interface body at byte ${tokens.starts[token]}`);
    let depth = 0;
    while (true) {
      const kind = tokens.kinds[token];
      if (kind === SyntaxKind.OpenBraceToken) depth++;
      else if (kind === SyntaxKind.CloseBraceToken) depth--;
      token++;
      if (depth === 0) break;
      if (tokens.kinds[token] === SyntaxKind.EndOfFileToken)
        throw new SyntaxError(`unterminated interface body at byte ${start}`);
    }
    setNodeLength(ast, declaration,
      tokens.starts[token - 1] + tokenLength(tokens, tokenLengths, token - 1) - start);
  };

  const parseEnumDeclaration = (parent: number): void => {
    const start = tokens.starts[token++];
    if (!isIdentifierName(tokens.kinds[token]))
      throw new SyntaxError(`expected enum name at byte ${tokens.starts[token]}`);
    const declaration = appendNode(ast, SyntaxKind.EnumDeclaration, parent, start, 0);
    appendNode(ast, SyntaxKind.Identifier, declaration, tokens.starts[token], tokenLength(tokens, tokenLengths, token));
    token++;
    if (tokens.kinds[token] !== SyntaxKind.OpenBraceToken)
      throw new SyntaxError(`expected '{' after enum name at byte ${tokens.starts[token]}`);
    token++;
    while (tokens.kinds[token] !== SyntaxKind.CloseBraceToken) {
      if (tokens.kinds[token] === SyntaxKind.EndOfFileToken)
        throw new SyntaxError(`expected '}' after enum members at byte ${tokens.starts[token]}`);
      if (!isIdentifierName(tokens.kinds[token]) && tokens.kinds[token] !== SyntaxKind.StringLiteral &&
          tokens.kinds[token] !== SyntaxKind.NumericLiteral)
        throw new SyntaxError(`expected enum member name at byte ${tokens.starts[token]}`);
      const memberStart = tokens.starts[token];
      const member = appendNode(ast, SyntaxKind.EnumMember, declaration, memberStart, 0);
      const memberKind = tokens.kinds[token];
      appendNode(ast, memberKind === SyntaxKind.StringLiteral || memberKind === SyntaxKind.NumericLiteral
        ? memberKind : SyntaxKind.Identifier, member, memberStart, tokenLength(tokens, tokenLengths, token));
      token++;
      if (tokens.kinds[token] === SyntaxKind.EqualsToken) {
        token++;
        const value = parseBinary(1);
        attachChild(ast, member, value);
        setNodeLength(ast, member, ast.starts[value] + nodeLength(ast, value) - memberStart);
      } else {
        setNodeLength(ast, member, tokenLength(tokens, tokenLengths, token - 1));
      }
      if (tokens.kinds[token] === SyntaxKind.CommaToken) token++;
      else if (tokens.kinds[token] !== SyntaxKind.CloseBraceToken &&
          !hasLineBreak(source,
            tokens.starts[token - 1] + tokenLength(tokens, tokenLengths, token - 1),
            tokens.starts[token]))
        throw new SyntaxError(`expected ',' or line break after enum member at byte ${tokens.starts[token]}`);
    }
    const end = tokens.starts[token] + tokenLength(tokens, tokenLengths, token++);
    setNodeLength(ast, declaration, end - start);
  };

  const skipTypeAnnotation = (): void => {
    const start = token;
    let angle = 0, square = 0, brace = 0, paren = 0;
    while (tokens.kinds[token] !== SyntaxKind.EndOfFileToken) {
      const kind = tokens.kinds[token];
      if (angle === 0 && square === 0 && brace === 0 && paren === 0 &&
          (kind === SyntaxKind.EqualsToken || kind === SyntaxKind.CommaToken || kind === SyntaxKind.SemicolonToken ||
           kind === SyntaxKind.CloseBraceToken)) break;
      if (angle === 0 && square === 0 && brace === 0 && paren === 0 && token > start &&
          [SyntaxKind.ConstKeyword, SyntaxKind.LetKeyword, SyntaxKind.VarKeyword,
           SyntaxKind.ReturnKeyword, SyntaxKind.ThrowKeyword, SyntaxKind.IfKeyword,
           SyntaxKind.SwitchKeyword, SyntaxKind.WhileKeyword, SyntaxKind.ForKeyword]
            .includes(kind) &&
          hasLineBreak(source,
            tokens.starts[token - 1] + tokenLength(tokens, tokenLengths, token - 1),
            tokens.starts[token])) break;
      if (kind === SyntaxKind.LessThanToken) angle++;
      else if (kind === SyntaxKind.GreaterThanToken) {
        if (angle === 0) throw new SyntaxError("unexpected '>' in type annotation at byte " + tokens.starts[token]);
        angle--;
      } else if (kind === SyntaxKind.GreaterThanGreaterThanToken) {
        if (angle < 2) throw new SyntaxError("unexpected '>>' in type annotation at byte " + tokens.starts[token]);
        angle -= 2;
      } else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) {
        if (angle < 3) throw new SyntaxError("unexpected '>>>' in type annotation at byte " + tokens.starts[token]);
        angle -= 3;
      } else if (kind === SyntaxKind.OpenBracketToken) square++;
      else if (kind === SyntaxKind.CloseBracketToken) {
        if (square === 0) throw new SyntaxError("unexpected ']' in type annotation at byte " + tokens.starts[token]);
        square--;
      } else if (kind === SyntaxKind.OpenBraceToken) brace++;
      else if (kind === SyntaxKind.CloseBraceToken) {
        if (brace === 0) throw new SyntaxError("unexpected '}' in type annotation at byte " + tokens.starts[token]);
        brace--;
      } else if (kind === SyntaxKind.OpenParenToken) paren++;
      else if (kind === SyntaxKind.CloseParenToken) {
        if (paren === 0) throw new SyntaxError("unexpected ')' in type annotation at byte " + tokens.starts[token]);
        paren--;
      }
      token++;
    }
    if (token === start || angle !== 0 || square !== 0 || brace !== 0 || paren !== 0)
      throw new SyntaxError("incomplete type annotation at byte " + tokens.starts[token]);
  };

  const parseContinue = (parent: number): void => {
    const start = tokens.starts[token++];
    const statement = appendNode(ast, SyntaxKind.ContinueStatement, parent, start, tokenLength(tokens, tokenLengths, token - 1));
    if (isIdentifierName(tokens.kinds[token]) && !hasLineBreak(source,
      tokens.starts[token - 1] + tokenLength(tokens, tokenLengths, token - 1), tokens.starts[token]))
      throw new SyntaxError("continue labels are not supported at byte " + tokens.starts[token]);
    if (tokens.kinds[token] === SyntaxKind.SemicolonToken) {
      setNodeLength(ast, statement, tokens.starts[token] + tokenLength(tokens, tokenLengths, token) - start);
      token++;
    }
  };

  const parseStatement = (parent: number): void => {
    if (tokens.kinds[token] === SyntaxKind.OpenBraceToken) {
      parseBlock(parent);
      return;
    }
    const statementStart = tokens.starts[token];
    if (tokens.kinds[token] === SyntaxKind.ExportKeyword) {
      const exportedNode = ast.nodeCount;
      token++;
      // Type-only export lists are erased from the runtime AST, matching the
      // TypeScript frontend. Keep exported type aliases on the ordinary path.
      if (tokens.kinds[token] === SyntaxKind.TypeKeyword &&
          (tokens.kinds[token + 1] === SyntaxKind.OpenBraceToken ||
           tokens.kinds[token + 1] === SyntaxKind.AsteriskToken)) {
        token++;
        if (tokens.kinds[token] === SyntaxKind.AsteriskToken) {
          token++;
          if (tokens.kinds[token] === SyntaxKind.AsKeyword) {
            token++;
            if (!isIdentifierName(tokens.kinds[token]))
              throw new SyntaxError(`expected type export namespace at byte ${tokens.starts[token]}`);
            token++;
          }
        } else {
          token++;
          while (tokens.kinds[token] !== SyntaxKind.CloseBraceToken) {
            if (!isIdentifierName(tokens.kinds[token]))
              throw new SyntaxError(`expected type export name at byte ${tokens.starts[token]}`);
            token++;
            if (tokens.kinds[token] === SyntaxKind.AsKeyword) {
              token++;
              if (!isIdentifierName(tokens.kinds[token]))
                throw new SyntaxError(`expected type export alias at byte ${tokens.starts[token]}`);
              token++;
            }
            if (tokens.kinds[token] === SyntaxKind.CommaToken) token++;
            else break;
          }
          if (tokens.kinds[token] !== SyntaxKind.CloseBraceToken)
            throw new SyntaxError(`expected '}' in type export at byte ${tokens.starts[token]}`);
          token++;
        }
        if (tokens.kinds[token] === SyntaxKind.FromKeyword) {
          token++;
          if (tokens.kinds[token] !== SyntaxKind.StringLiteral)
            throw new SyntaxError(`expected module string in type export at byte ${tokens.starts[token]}`);
          token++;
        }
        if (tokens.kinds[token] === SyntaxKind.SemicolonToken) token++;
        return;
      }
      if (tokens.kinds[token] === SyntaxKind.DefaultKeyword) {
        const defaultStart = tokens.starts[token++];
        if (!isIdentifierName(tokens.kinds[token]))
          throw new SyntaxError("expected identifier in default export at byte " + tokens.starts[token]);
        const declaration = appendNode(ast, SyntaxKind.ExportDeclaration, parent, statementStart, 0);
        const named = appendNode(ast, SyntaxKind.NamedExports, declaration, defaultStart, 0);
        const specifier = appendNode(ast, SyntaxKind.ExportSpecifier, named, tokens.starts[token], 0);
        appendNode(ast, SyntaxKind.Identifier, specifier, tokens.starts[token], tokenLength(tokens, tokenLengths, token));
        token++;
        appendNode(ast, SyntaxKind.Identifier, specifier, defaultStart, tokenLength(tokens, tokenLengths, token - 2));
        if (tokens.kinds[token] === SyntaxKind.SemicolonToken) token++;
        setNodeLength(ast, declaration,
          tokens.starts[token - 1] + tokenLength(tokens, tokenLengths, token - 1) - statementStart);
        return;
      }
      if (tokens.kinds[token] === SyntaxKind.AsteriskToken) {
        const declaration = appendNode(ast, SyntaxKind.ExportDeclaration, parent, statementStart, 0);
        const namespaceExport = appendNode(ast, SyntaxKind.NamespaceExport, declaration, tokens.starts[token], tokenLength(tokens, tokenLengths, token));
        token++;
        if (tokens.kinds[token] === SyntaxKind.AsKeyword) {
          token++;
          if (!isIdentifierName(tokens.kinds[token]))
            throw new SyntaxError(`expected namespace export name at byte ${tokens.starts[token]}`);
          appendNode(ast, SyntaxKind.Identifier, namespaceExport, tokens.starts[token], tokenLength(tokens, tokenLengths, token));
          token++;
        }
        if (tokens.kinds[token] !== SyntaxKind.FromKeyword)
          throw new SyntaxError(`expected 'from' in export at byte ${tokens.starts[token]}`);
        token++;
        if (tokens.kinds[token] !== SyntaxKind.StringLiteral)
          throw new SyntaxError(`expected module string in export at byte ${tokens.starts[token]}`);
        appendNode(ast, SyntaxKind.StringLiteral, declaration, tokens.starts[token], tokenLength(tokens, tokenLengths, token));
        token++;
        if (tokens.kinds[token] === SyntaxKind.SemicolonToken) token++;
        setNodeLength(ast, declaration, tokens.starts[token - 1] + tokenLength(tokens, tokenLengths, token - 1) - statementStart);
        return;
      }
      if (tokens.kinds[token] === SyntaxKind.OpenBraceToken) {
        const declaration = appendNode(ast, SyntaxKind.ExportDeclaration, parent, statementStart, 0);
        const named = appendNode(ast, SyntaxKind.NamedExports, declaration, tokens.starts[token], 0);
        token++;
        while (tokens.kinds[token] !== SyntaxKind.CloseBraceToken) {
          if (!isIdentifierName(tokens.kinds[token]))
            throw new SyntaxError(`expected exported name at byte ${tokens.starts[token]}`);
          const start = tokens.starts[token];
          const end = start + tokenLength(tokens, tokenLengths, token);
          const specifier = appendNode(ast, SyntaxKind.ExportSpecifier, named, start, 0);
          appendNode(ast, SyntaxKind.Identifier, specifier, start, end - start);
          token++;
          if (tokens.kinds[token] === SyntaxKind.AsKeyword) {
            token++;
            if (!isIdentifierName(tokens.kinds[token]))
              throw new SyntaxError(`expected export alias at byte ${tokens.starts[token]}`);
            const aliasStart = tokens.starts[token];
            appendNode(ast, SyntaxKind.Identifier, specifier, aliasStart, tokenLength(tokens, tokenLengths, token));
            token++;
          }
          if (tokens.kinds[token] === SyntaxKind.CommaToken) token++;
          else break;
        }
        if (tokens.kinds[token] !== SyntaxKind.CloseBraceToken)
          throw new SyntaxError(`expected '}' in export at byte ${tokens.starts[token]}`);
        token++;
        if (tokens.kinds[token] === SyntaxKind.FromKeyword) {
          token++;
          if (tokens.kinds[token] !== SyntaxKind.StringLiteral)
            throw new SyntaxError(`expected module string in export at byte ${tokens.starts[token]}`);
          appendNode(ast, SyntaxKind.StringLiteral, declaration, tokens.starts[token], tokenLength(tokens, tokenLengths, token));
          token++;
        }
        if (tokens.kinds[token] === SyntaxKind.SemicolonToken) token++;
        setNodeLength(ast, declaration, tokens.starts[token - 1] + tokenLength(tokens, tokenLengths, token - 1) - statementStart);
        return;
      }
      parseStatement(parent);
      if (ast.nodeCount > exportedNode) addAstFlags(ast, exportedNode, AST_FLAG_EXPORTED);
      return;
    }
    if (tokens.kinds[token] === SyntaxKind.ClassKeyword) {
      parseClassDeclaration(parent);
      return;
    }
    if (tokens.kinds[token] === SyntaxKind.InterfaceKeyword) {
      parseInterfaceDeclaration(parent);
      return;
    }
    if (tokens.kinds[token] === SyntaxKind.EnumKeyword) {
      parseEnumDeclaration(parent);
      return;
    }
    if (tokens.kinds[token] === SyntaxKind.TypeKeyword &&
        isIdentifierName(tokens.kinds[token + 1])) {
      parseTypeAlias(parent);
      return;
    }
    if (tokens.kinds[token] === SyntaxKind.FunctionKeyword) {
      parseFunctionDeclaration(parent);
      return;
    }
    if (tokens.kinds[token] === SyntaxKind.AsyncKeyword && tokens.kinds[token + 1] === SyntaxKind.FunctionKeyword) {
      parseFunctionDeclaration(parent, true);
      return;
    }
    if (tokens.kinds[token] === SyntaxKind.ImportKeyword) {
      parseImport(parent);
      return;
    }
    if (tokens.kinds[token] === SyntaxKind.IfKeyword) {
      parseIf(parent);
      return;
    }
    if (tokens.kinds[token] === SyntaxKind.SwitchKeyword) {
      parseSwitch(parent);
      return;
    }
    if (tokens.kinds[token] === SyntaxKind.WhileKeyword) {
      parseWhile(parent);
      return;
    }
    if (tokens.kinds[token] === SyntaxKind.ForKeyword) {
      parseFor(parent);
      return;
    }
    if (tokens.kinds[token] === SyntaxKind.TryKeyword) {
      parseTry(parent);
      return;
    }
    if (tokens.kinds[token] === SyntaxKind.ThrowKeyword) {
      parseThrow(parent);
      return;
    }
    if (tokens.kinds[token] === SyntaxKind.ContinueKeyword) {
      parseContinue(parent);
      return;
    }
    if (tokens.kinds[token] === SyntaxKind.ReturnKeyword) {
      parseReturn(parent);
      return;
    }
    if (tokens.kinds[token] === SyntaxKind.BreakKeyword) {
      parseBreak(parent);
      return;
    }
    if (tokens.kinds[token] === SyntaxKind.ConstKeyword || tokens.kinds[token] === SyntaxKind.LetKeyword ||
        tokens.kinds[token] === SyntaxKind.VarKeyword) {
      const declarationKind = tokens.kinds[token];
      token++;
      if (!isIdentifierName(tokens.kinds[token]) && tokens.kinds[token] !== SyntaxKind.OpenBraceToken &&
          tokens.kinds[token] !== SyntaxKind.OpenBracketToken)
        throw new SyntaxError(`expected variable name at byte ${tokens.starts[token]}`);
      const statement = appendNode(ast, SyntaxKind.VariableStatement, parent, statementStart, 0);
      addAstFlags(ast, statement, declarationKind === SyntaxKind.ConstKeyword ? AST_FLAG_CONST :
        declarationKind === SyntaxKind.LetKeyword ? AST_FLAG_LET : AST_FLAG_VAR);
      let statementEnd = statementStart;
      while (true) {
        if (!isIdentifierName(tokens.kinds[token]) && tokens.kinds[token] !== SyntaxKind.OpenBraceToken &&
            tokens.kinds[token] !== SyntaxKind.OpenBracketToken)
          throw new SyntaxError(`expected variable name at byte ${tokens.starts[token]}`);
        const declarationStart = tokens.starts[token];
        const declaration = appendNode(ast, SyntaxKind.VariableDeclaration, statement, declarationStart, 0);
        let declarationEnd: number;
        if (tokens.kinds[token] === SyntaxKind.OpenBraceToken || tokens.kinds[token] === SyntaxKind.OpenBracketToken) {
          parseBindingPattern(declaration);
          declarationEnd = tokens.starts[token - 1] + tokenLength(tokens, tokenLengths, token - 1);
        } else {
          appendNode(ast, SyntaxKind.Identifier, declaration, declarationStart,
            tokenLength(tokens, tokenLengths, token));
          declarationEnd = declarationStart + tokenLength(tokens, tokenLengths, token);
          token++;
        }
        if (tokens.kinds[token] === SyntaxKind.ColonToken) {
          token++;
          const typeStart = token;
          skipTypeAnnotation();
          if (token > typeStart)
            declarationEnd = tokens.starts[token - 1] + tokenLength(tokens, tokenLengths, token - 1);
        }
        if (tokens.kinds[token] === SyntaxKind.EqualsToken) {
          token++;
          const expression = parseBinary(1);
          attachChild(ast, declaration, expression);
          declarationEnd = ast.starts[expression] + nodeLength(ast, expression);
        } else if (declarationKind === SyntaxKind.ConstKeyword) {
          throw new SyntaxError(`expected initializer for const at byte ${tokens.starts[token]}`);
        }
        setNodeLength(ast, declaration, declarationEnd - declarationStart);
        statementEnd = declarationEnd;
        if (tokens.kinds[token] !== SyntaxKind.CommaToken) break;
        token++;
      }
      if (tokens.kinds[token] === SyntaxKind.SemicolonToken) {
        setNodeLength(ast, statement, tokens.starts[token] + tokenLength(tokens, tokenLengths, token) - statementStart);
        token++;
      } else if (tokens.kinds[token] === SyntaxKind.EndOfFileToken ||
          tokens.kinds[token] === SyntaxKind.CloseBraceToken ||
          hasLineBreak(source, statementEnd, tokens.starts[token])) {
        setNodeLength(ast, statement, statementEnd - statementStart);
      } else {
        throw new SyntaxError(`expected ';' after variable declaration at byte ${tokens.starts[token]}`);
      }
      return;
    }

    const statement = appendNode(ast, SyntaxKind.ExpressionStatement, parent, statementStart, 0);
    const expression = parseBinary(1);
    attachChild(ast, statement, expression);
    const expressionEnd = ast.starts[expression] + nodeLength(ast, expression);
    if (tokens.kinds[token] === SyntaxKind.SemicolonToken) {
      setNodeLength(ast, statement, tokens.starts[token] + tokenLength(tokens, tokenLengths, token) - statementStart);
      token++;
    } else if (tokens.kinds[token] === SyntaxKind.EndOfFileToken || hasLineBreak(source, expressionEnd, tokens.starts[token])) {
      setNodeLength(ast, statement, expressionEnd - statementStart);
    } else {
      throw new SyntaxError(`expected ';' after expression at byte ${tokens.starts[token]}`);
    }
  };

  while (tokens.kinds[token] !== SyntaxKind.EndOfFileToken) {
    parseStatement(root);
  }

  return finalizeAstTable(ast);
}

// Read directly from an existing file or mmap buffer without copying its
// bytes into another growable allocation.
export function parseBuffer(buffer: Uint8Array, length = buffer.length): AstTable {
  return parse(new Bytes(buffer, length));
}
