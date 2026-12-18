// import { Bytes } from "../bytes";
import { addAstFlags, appendNode, attachChild, setNodeOperatorKind, AST_FLAG_CONST, AST_FLAG_EXPORTED, AST_FLAG_LET, AST_FLAG_VAR, AST_FLAG_OPTIONAL_ACCESS, AST_FLAG_LOGICAL_AND, AST_FLAG_LOGICAL_OR, AST_PARAMETER_ARRAY, AST_PARAMETER_AST_TABLE, AST_PARAMETER_BOOLEAN, AST_PARAMETER_BYTES, AST_PARAMETER_LINKED_IMPORT_ARRAY, AST_PARAMETER_LINKED_SOURCE_ARRAY, AST_PARAMETER_NUMBER, AST_PARAMETER_STRING, AST_PARAMETER_STRING_ARRAY, AST_PARAMETER_UNDEFINED, createAstTable, finalizeAstTable, lastChild, nodeEnd, nodeLength, setNodeLength } from "./ast";
import type { AstTable } from "./ast";
import { lex, syntaxKindForText, tokenLength } from "./lexer";
import { Bytes } from "../bytes";
import { SyntaxKind } from "./syntax";

type TokenTable = { kinds: Uint8Array; starts: Uint32Array };
type ParserState = { source: Bytes; tokens: TokenTable; tokenLengths: Uint32Array; ast: AstTable; root: number; token: number };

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
    if (tokenTextEquals(source, tokens, lengths, start, "AstTable")) return AST_PARAMETER_AST_TABLE;
  }
  if (count >= 3 && tokens.kinds[end - 2] === SyntaxKind.OpenBracketToken &&
      tokens.kinds[end - 1] === SyntaxKind.CloseBracketToken) {
    if (tokenTextEquals(source, tokens, lengths, start, "string")) return AST_PARAMETER_STRING_ARRAY;
    if (tokenTextEquals(source, tokens, lengths, start, "LinkedSource")) return AST_PARAMETER_LINKED_SOURCE_ARRAY;
    if (tokenTextEquals(source, tokens, lengths, start, "LinkedImport")) return AST_PARAMETER_LINKED_IMPORT_ARRAY;
    return AST_PARAMETER_ARRAY;
  }
  if (count >= 4 && (tokenTextEquals(source, tokens, lengths, start, "Array") ||
      tokenTextEquals(source, tokens, lengths, start, "ReadonlyArray")) &&
      tokens.kinds[start + 1] === SyntaxKind.LessThanToken)
    return tokenTextEquals(source, tokens, lengths, start + 2, "string")
      ? AST_PARAMETER_STRING_ARRAY : tokenTextEquals(source, tokens, lengths, start + 2, "LinkedImport")
        ? AST_PARAMETER_LINKED_IMPORT_ARRAY : AST_PARAMETER_ARRAY;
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
function parseStatement(state: ParserState, parent: number) : void {
    if (state.tokens.kinds[state.token] === SyntaxKind.OpenBraceToken) {
      parseBlock(state, parent);
      return;
    }
    const statementStart = state.tokens.starts[state.token];
    if (state.tokens.kinds[state.token] === SyntaxKind.ExportKeyword) {
      const exportedNode = state.ast.nodeCount;
      state.token++;
      // Type-only export lists are erased from the runtime AST, matching the
      // TypeScript frontend. Keep exported type aliases on the ordinary path.
      if (state.tokens.kinds[state.token] === SyntaxKind.TypeKeyword &&
          (state.tokens.kinds[state.token + 1] === SyntaxKind.OpenBraceToken ||
           state.tokens.kinds[state.token + 1] === SyntaxKind.AsteriskToken)) {
        state.token++;
        if (state.tokens.kinds[state.token] === SyntaxKind.AsteriskToken) {
          state.token++;
          if (state.tokens.kinds[state.token] === SyntaxKind.AsKeyword) {
            state.token++;
            if (!isIdentifierName(state.tokens.kinds[state.token]))
              throw new SyntaxError(`expected type export namespace at byte ${state.tokens.starts[state.token]}`);
            state.token++;
          }
        } else {
          state.token++;
          while (state.tokens.kinds[state.token] !== SyntaxKind.CloseBraceToken) {
            if (!isIdentifierName(state.tokens.kinds[state.token]))
              throw new SyntaxError(`expected type export name at byte ${state.tokens.starts[state.token]}`);
            state.token++;
            if (state.tokens.kinds[state.token] === SyntaxKind.AsKeyword) {
              state.token++;
              if (!isIdentifierName(state.tokens.kinds[state.token]))
                throw new SyntaxError(`expected type export alias at byte ${state.tokens.starts[state.token]}`);
              state.token++;
            }
            if (state.tokens.kinds[state.token] === SyntaxKind.CommaToken) state.token++;
            else break;
          }
          if (state.tokens.kinds[state.token] !== SyntaxKind.CloseBraceToken)
            throw new SyntaxError(`expected '}' in type export at byte ${state.tokens.starts[state.token]}`);
          state.token++;
        }
        if (state.tokens.kinds[state.token] === SyntaxKind.FromKeyword) {
          state.token++;
          if (state.tokens.kinds[state.token] !== SyntaxKind.StringLiteral)
            throw new SyntaxError(`expected module string in type export at byte ${state.tokens.starts[state.token]}`);
          state.token++;
        }
        if (state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken) state.token++;
        return;
      }
      if (state.tokens.kinds[state.token] === SyntaxKind.DefaultKeyword) {
        const defaultStart = state.tokens.starts[state.token++];
        if (!isIdentifierName(state.tokens.kinds[state.token]))
          throw new SyntaxError("expected identifier in default export at byte " + state.tokens.starts[state.token]);
        const declaration = appendNode(state.ast, SyntaxKind.ExportDeclaration, parent, statementStart, 0);
        const named = appendNode(state.ast, SyntaxKind.NamedExports, declaration, defaultStart, 0);
        const specifier = appendNode(state.ast, SyntaxKind.ExportSpecifier, named, state.tokens.starts[state.token], 0);
        appendNode(state.ast, SyntaxKind.Identifier, specifier, state.tokens.starts[state.token], tokenLength(state.tokens, state.tokenLengths, state.token));
        state.token++;
        appendNode(state.ast, SyntaxKind.Identifier, specifier, defaultStart, tokenLength(state.tokens, state.tokenLengths, state.token - 2));
        if (state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken) state.token++;
        setNodeLength(state.ast, declaration,
          state.tokens.starts[state.token - 1] + tokenLength(state.tokens, state.tokenLengths, state.token - 1) - statementStart);
        return;
      }
      if (state.tokens.kinds[state.token] === SyntaxKind.AsteriskToken) {
        const declaration = appendNode(state.ast, SyntaxKind.ExportDeclaration, parent, statementStart, 0);
        const namespaceExport = appendNode(state.ast, SyntaxKind.NamespaceExport, declaration, state.tokens.starts[state.token], tokenLength(state.tokens, state.tokenLengths, state.token));
        state.token++;
        if (state.tokens.kinds[state.token] === SyntaxKind.AsKeyword) {
          state.token++;
          if (!isIdentifierName(state.tokens.kinds[state.token]))
            throw new SyntaxError(`expected namespace export name at byte ${state.tokens.starts[state.token]}`);
          appendNode(state.ast, SyntaxKind.Identifier, namespaceExport, state.tokens.starts[state.token], tokenLength(state.tokens, state.tokenLengths, state.token));
          state.token++;
        }
        if (state.tokens.kinds[state.token] !== SyntaxKind.FromKeyword)
          throw new SyntaxError(`expected 'from' in export at byte ${state.tokens.starts[state.token]}`);
        state.token++;
        if (state.tokens.kinds[state.token] !== SyntaxKind.StringLiteral)
          throw new SyntaxError(`expected module string in export at byte ${state.tokens.starts[state.token]}`);
        appendNode(state.ast, SyntaxKind.StringLiteral, declaration, state.tokens.starts[state.token], tokenLength(state.tokens, state.tokenLengths, state.token));
        state.token++;
        if (state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken) state.token++;
        setNodeLength(state.ast, declaration, state.tokens.starts[state.token - 1] + tokenLength(state.tokens, state.tokenLengths, state.token - 1) - statementStart);
        return;
      }
      if (state.tokens.kinds[state.token] === SyntaxKind.OpenBraceToken) {
        const declaration = appendNode(state.ast, SyntaxKind.ExportDeclaration, parent, statementStart, 0);
        const named = appendNode(state.ast, SyntaxKind.NamedExports, declaration, state.tokens.starts[state.token], 0);
        state.token++;
        while (state.tokens.kinds[state.token] !== SyntaxKind.CloseBraceToken) {
          if (!isIdentifierName(state.tokens.kinds[state.token]))
            throw new SyntaxError(`expected exported name at byte ${state.tokens.starts[state.token]}`);
          const start = state.tokens.starts[state.token];
          const end = start + tokenLength(state.tokens, state.tokenLengths, state.token);
          const specifier = appendNode(state.ast, SyntaxKind.ExportSpecifier, named, start, 0);
          appendNode(state.ast, SyntaxKind.Identifier, specifier, start, end - start);
          state.token++;
          if (state.tokens.kinds[state.token] === SyntaxKind.AsKeyword) {
            state.token++;
            if (!isIdentifierName(state.tokens.kinds[state.token]))
              throw new SyntaxError(`expected export alias at byte ${state.tokens.starts[state.token]}`);
            const aliasStart = state.tokens.starts[state.token];
            appendNode(state.ast, SyntaxKind.Identifier, specifier, aliasStart, tokenLength(state.tokens, state.tokenLengths, state.token));
            state.token++;
          }
          if (state.tokens.kinds[state.token] === SyntaxKind.CommaToken) state.token++;
          else break;
        }
        if (state.tokens.kinds[state.token] !== SyntaxKind.CloseBraceToken)
          throw new SyntaxError(`expected '}' in export at byte ${state.tokens.starts[state.token]}`);
        state.token++;
        if (state.tokens.kinds[state.token] === SyntaxKind.FromKeyword) {
          state.token++;
          if (state.tokens.kinds[state.token] !== SyntaxKind.StringLiteral)
            throw new SyntaxError(`expected module string in export at byte ${state.tokens.starts[state.token]}`);
          appendNode(state.ast, SyntaxKind.StringLiteral, declaration, state.tokens.starts[state.token], tokenLength(state.tokens, state.tokenLengths, state.token));
          state.token++;
        }
        if (state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken) state.token++;
        setNodeLength(state.ast, declaration, state.tokens.starts[state.token - 1] + tokenLength(state.tokens, state.tokenLengths, state.token - 1) - statementStart);
        return;
      }
      parseStatement(state, parent);
      if (state.ast.nodeCount > exportedNode) addAstFlags(state.ast, exportedNode, AST_FLAG_EXPORTED);
      return;
    }
    if (state.tokens.kinds[state.token] === SyntaxKind.ClassKeyword) {
      parseClassDeclaration(state, parent);
      return;
    }
    if (state.tokens.kinds[state.token] === SyntaxKind.InterfaceKeyword) {
      parseInterfaceDeclaration(state, parent);
      return;
    }
    if (state.tokens.kinds[state.token] === SyntaxKind.EnumKeyword) {
      parseEnumDeclaration(state, parent);
      return;
    }
    if (state.tokens.kinds[state.token] === SyntaxKind.TypeKeyword &&
        isIdentifierName(state.tokens.kinds[state.token + 1])) {
      parseTypeAlias(state, parent);
      return;
    }
    if (state.tokens.kinds[state.token] === SyntaxKind.FunctionKeyword) {
      parseFunctionDeclaration(state, parent, false);
      return;
    }
    if (state.tokens.kinds[state.token] === SyntaxKind.AsyncKeyword && state.tokens.kinds[state.token + 1] === SyntaxKind.FunctionKeyword) {
      parseFunctionDeclaration(state, parent, true);
      return;
    }
    if (state.tokens.kinds[state.token] === SyntaxKind.ImportKeyword) {
      parseImport(state, parent);
      return;
    }
    if (state.tokens.kinds[state.token] === SyntaxKind.IfKeyword) {
      parseIf(state, parent);
      return;
    }
    if (state.tokens.kinds[state.token] === SyntaxKind.SwitchKeyword) {
      parseSwitch(state, parent);
      return;
    }
    if (state.tokens.kinds[state.token] === SyntaxKind.WhileKeyword) {
      parseWhile(state, parent);
      return;
    }
    if (state.tokens.kinds[state.token] === SyntaxKind.ForKeyword) {
      parseFor(state, parent);
      return;
    }
    if (state.tokens.kinds[state.token] === SyntaxKind.TryKeyword) {
      parseTry(state, parent);
      return;
    }
    if (state.tokens.kinds[state.token] === SyntaxKind.ThrowKeyword) {
      parseThrow(state, parent);
      return;
    }
    if (state.tokens.kinds[state.token] === SyntaxKind.ContinueKeyword) {
      parseContinue(state, parent);
      return;
    }
    if (state.tokens.kinds[state.token] === SyntaxKind.ReturnKeyword) {
      parseReturn(state, parent);
      return;
    }
    if (state.tokens.kinds[state.token] === SyntaxKind.BreakKeyword) {
      parseBreak(state, parent);
      return;
    }
    if (state.tokens.kinds[state.token] === SyntaxKind.ConstKeyword || state.tokens.kinds[state.token] === SyntaxKind.LetKeyword ||
        state.tokens.kinds[state.token] === SyntaxKind.VarKeyword) {
      const declarationKind = state.tokens.kinds[state.token];
      state.token++;
      if (!isIdentifierName(state.tokens.kinds[state.token]) && state.tokens.kinds[state.token] !== SyntaxKind.OpenBraceToken &&
          state.tokens.kinds[state.token] !== SyntaxKind.OpenBracketToken)
        throw new SyntaxError(`expected variable name at byte ${state.tokens.starts[state.token]}`);
      const statement = appendNode(state.ast, SyntaxKind.VariableStatement, parent, statementStart, 0);
      addAstFlags(state.ast, statement, declarationKind === SyntaxKind.ConstKeyword ? AST_FLAG_CONST :
        declarationKind === SyntaxKind.LetKeyword ? AST_FLAG_LET : AST_FLAG_VAR);
      let statementEnd = statementStart;
      while (true) {
        if (!isIdentifierName(state.tokens.kinds[state.token]) && state.tokens.kinds[state.token] !== SyntaxKind.OpenBraceToken &&
            state.tokens.kinds[state.token] !== SyntaxKind.OpenBracketToken)
          throw new SyntaxError(`expected variable name at byte ${state.tokens.starts[state.token]}`);
        const declarationStart = state.tokens.starts[state.token];
        const declaration = appendNode(state.ast, SyntaxKind.VariableDeclaration, statement, declarationStart, 0);
        let declarationEnd: number;
        if (state.tokens.kinds[state.token] === SyntaxKind.OpenBraceToken || state.tokens.kinds[state.token] === SyntaxKind.OpenBracketToken) {
          parseBindingPattern(state, declaration);
          declarationEnd = state.tokens.starts[state.token - 1] + tokenLength(state.tokens, state.tokenLengths, state.token - 1);
        } else {
          appendNode(state.ast, SyntaxKind.Identifier, declaration, declarationStart,
            tokenLength(state.tokens, state.tokenLengths, state.token));
          declarationEnd = declarationStart + tokenLength(state.tokens, state.tokenLengths, state.token);
          state.token++;
        }
        if (state.tokens.kinds[state.token] === SyntaxKind.ColonToken) {
          state.token++;
          const typeStart = state.token;
          skipTypeAnnotation(state);
          if (state.token > typeStart)
            declarationEnd = state.tokens.starts[state.token - 1] + tokenLength(state.tokens, state.tokenLengths, state.token - 1);
        }
        if (state.tokens.kinds[state.token] === SyntaxKind.EqualsToken) {
          state.token++;
          const expression = parseBinary(state, 1, true);
          attachChild(state.ast, declaration, expression);
          declarationEnd = state.ast.starts[expression] + nodeLength(state.ast, expression);
        } else if (declarationKind === SyntaxKind.ConstKeyword) {
          throw new SyntaxError(`expected initializer for const at byte ${state.tokens.starts[state.token]}`);
        }
        setNodeLength(state.ast, declaration, declarationEnd - declarationStart);
        statementEnd = declarationEnd;
        if (state.tokens.kinds[state.token] !== SyntaxKind.CommaToken) break;
        state.token++;
      }
      if (state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken) {
        setNodeLength(state.ast, statement, state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token) - statementStart);
        state.token++;
      } else if (state.tokens.kinds[state.token] === SyntaxKind.EndOfFileToken ||
          state.tokens.kinds[state.token] === SyntaxKind.CloseBraceToken ||
          hasLineBreak(state.source, statementEnd, state.tokens.starts[state.token])) {
        setNodeLength(state.ast, statement, statementEnd - statementStart);
      } else {
        throw new SyntaxError(`expected ';' after variable declaration at byte ${state.tokens.starts[state.token]}`);
      }
      return;
    }

    const statement = appendNode(state.ast, SyntaxKind.ExpressionStatement, parent, statementStart, 0);
    const expression = parseBinary(state, 1, true);
    attachChild(state.ast, statement, expression);
    const expressionEnd = state.ast.starts[expression] + nodeLength(state.ast, expression);
    if (state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken) {
      setNodeLength(state.ast, statement, state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token) - statementStart);
      state.token++;
    } else if (state.tokens.kinds[state.token] === SyntaxKind.EndOfFileToken || hasLineBreak(state.source, expressionEnd, state.tokens.starts[state.token])) {
      setNodeLength(state.ast, statement, expressionEnd - statementStart);
    } else {
      throw new SyntaxError(`expected ';' after expression at byte ${state.tokens.starts[state.token]}`);
    }
  }

function parseContinue(state: ParserState, parent: number) : void {
    const start = state.tokens.starts[state.token++];
    const statement = appendNode(state.ast, SyntaxKind.ContinueStatement, parent, start, tokenLength(state.tokens, state.tokenLengths, state.token - 1));
    if (isIdentifierName(state.tokens.kinds[state.token]) && !hasLineBreak(state.source,
      state.tokens.starts[state.token - 1] + tokenLength(state.tokens, state.tokenLengths, state.token - 1), state.tokens.starts[state.token]))
      throw new SyntaxError("continue labels are not supported at byte " + state.tokens.starts[state.token]);
    if (state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken) {
      setNodeLength(state.ast, statement, state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token) - start);
      state.token++;
    }
  }

function skipTypeAnnotation(state: ParserState) : void {
    const start = state.token;
    let angle = 0, square = 0, brace = 0, paren = 0;
    while (state.tokens.kinds[state.token] !== SyntaxKind.EndOfFileToken) {
      const kind = state.tokens.kinds[state.token];
      if (angle === 0 && square === 0 && brace === 0 && paren === 0 &&
          (kind === SyntaxKind.EqualsToken || kind === SyntaxKind.CommaToken || kind === SyntaxKind.SemicolonToken ||
           kind === SyntaxKind.CloseBraceToken)) break;
      if (angle === 0 && square === 0 && brace === 0 && paren === 0 && state.token > start &&
          [SyntaxKind.ConstKeyword, SyntaxKind.LetKeyword, SyntaxKind.VarKeyword,
           SyntaxKind.ReturnKeyword, SyntaxKind.ThrowKeyword, SyntaxKind.IfKeyword,
           SyntaxKind.SwitchKeyword, SyntaxKind.WhileKeyword, SyntaxKind.ForKeyword]
            .includes(kind) &&
          hasLineBreak(state.source,
            state.tokens.starts[state.token - 1] + tokenLength(state.tokens, state.tokenLengths, state.token - 1),
            state.tokens.starts[state.token])) break;
      if (kind === SyntaxKind.LessThanToken) angle++;
      else if (kind === SyntaxKind.GreaterThanToken) {
        if (angle === 0) throw new SyntaxError("unexpected '>' in type annotation at byte " + state.tokens.starts[state.token]);
        angle--;
      } else if (kind === SyntaxKind.GreaterThanGreaterThanToken) {
        if (angle < 2) throw new SyntaxError("unexpected '>>' in type annotation at byte " + state.tokens.starts[state.token]);
        angle -= 2;
      } else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) {
        if (angle < 3) throw new SyntaxError("unexpected '>>>' in type annotation at byte " + state.tokens.starts[state.token]);
        angle -= 3;
      } else if (kind === SyntaxKind.OpenBracketToken) square++;
      else if (kind === SyntaxKind.CloseBracketToken) {
        if (square === 0) throw new SyntaxError("unexpected ']' in type annotation at byte " + state.tokens.starts[state.token]);
        square--;
      } else if (kind === SyntaxKind.OpenBraceToken) brace++;
      else if (kind === SyntaxKind.CloseBraceToken) {
        if (brace === 0) throw new SyntaxError("unexpected '}' in type annotation at byte " + state.tokens.starts[state.token]);
        brace--;
      } else if (kind === SyntaxKind.OpenParenToken) paren++;
      else if (kind === SyntaxKind.CloseParenToken) {
        if (paren === 0) throw new SyntaxError("unexpected ')' in type annotation at byte " + state.tokens.starts[state.token]);
        paren--;
      }
      state.token++;
    }
    if (state.token === start || angle !== 0 || square !== 0 || brace !== 0 || paren !== 0)
      throw new SyntaxError("incomplete type annotation at byte " + state.tokens.starts[state.token]);
  }

function parseEnumDeclaration(state: ParserState, parent: number) : void {
    const start = state.tokens.starts[state.token++];
    if (!isIdentifierName(state.tokens.kinds[state.token]))
      throw new SyntaxError(`expected enum name at byte ${state.tokens.starts[state.token]}`);
    const declaration = appendNode(state.ast, SyntaxKind.EnumDeclaration, parent, start, 0);
    appendNode(state.ast, SyntaxKind.Identifier, declaration, state.tokens.starts[state.token], tokenLength(state.tokens, state.tokenLengths, state.token));
    state.token++;
    if (state.tokens.kinds[state.token] !== SyntaxKind.OpenBraceToken)
      throw new SyntaxError(`expected '{' after enum name at byte ${state.tokens.starts[state.token]}`);
    state.token++;
    while (state.tokens.kinds[state.token] !== SyntaxKind.CloseBraceToken) {
      if (state.tokens.kinds[state.token] === SyntaxKind.EndOfFileToken)
        throw new SyntaxError(`expected '}' after enum members at byte ${state.tokens.starts[state.token]}`);
      if (!isIdentifierName(state.tokens.kinds[state.token]) && state.tokens.kinds[state.token] !== SyntaxKind.StringLiteral &&
          state.tokens.kinds[state.token] !== SyntaxKind.NumericLiteral &&
        state.tokens.kinds[state.token] !== SyntaxKind.BigIntLiteral)
        throw new SyntaxError(`expected enum member name at byte ${state.tokens.starts[state.token]}`);
      const memberStart = state.tokens.starts[state.token];
      const member = appendNode(state.ast, SyntaxKind.EnumMember, declaration, memberStart, 0);
      const memberKind = state.tokens.kinds[state.token];
      appendNode(state.ast, memberKind === SyntaxKind.StringLiteral || memberKind === SyntaxKind.NumericLiteral ||
        memberKind === SyntaxKind.BigIntLiteral
        ? memberKind : SyntaxKind.Identifier, member, memberStart, tokenLength(state.tokens, state.tokenLengths, state.token));
      state.token++;
      if (state.tokens.kinds[state.token] === SyntaxKind.EqualsToken) {
        state.token++;
        const value = parseBinary(state, 1, true);
        attachChild(state.ast, member, value);
        setNodeLength(state.ast, member, state.ast.starts[value] + nodeLength(state.ast, value) - memberStart);
      } else {
        setNodeLength(state.ast, member, tokenLength(state.tokens, state.tokenLengths, state.token - 1));
      }
      if (state.tokens.kinds[state.token] === SyntaxKind.CommaToken) state.token++;
      else if (state.tokens.kinds[state.token] !== SyntaxKind.CloseBraceToken &&
          !hasLineBreak(state.source,
            state.tokens.starts[state.token - 1] + tokenLength(state.tokens, state.tokenLengths, state.token - 1),
            state.tokens.starts[state.token]))
        throw new SyntaxError(`expected ',' or line break after enum member at byte ${state.tokens.starts[state.token]}`);
    }
    const end = state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token++);
    setNodeLength(state.ast, declaration, end - start);
  }

function parseInterfaceDeclaration(state: ParserState, parent: number) : void {
    const start = state.tokens.starts[state.token++];
    if (!isIdentifierName(state.tokens.kinds[state.token]))
      throw new SyntaxError(`expected interface name at byte ${state.tokens.starts[state.token]}`);
    const declaration = appendNode(state.ast, SyntaxKind.InterfaceDeclaration, parent, start, 0);
    appendNode(state.ast, SyntaxKind.Identifier, declaration, state.tokens.starts[state.token], tokenLength(state.tokens, state.tokenLengths, state.token));
    state.token++;
    let angle = 0, paren = 0, square = 0;
    while (state.tokens.kinds[state.token] !== SyntaxKind.EndOfFileToken &&
        state.tokens.kinds[state.token] !== SyntaxKind.OpenBraceToken) {
      const kind = state.tokens.kinds[state.token];
      if (kind === SyntaxKind.LessThanToken) angle++;
      else if (kind === SyntaxKind.GreaterThanToken && angle > 0) angle--;
          else if (kind === SyntaxKind.GreaterThanGreaterThanToken && angle >= 2) angle -= 2;
          else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken && angle >= 3) angle -= 3;
      else if (kind === SyntaxKind.OpenParenToken) paren++;
      else if (kind === SyntaxKind.CloseParenToken && paren > 0) paren--;
      else if (kind === SyntaxKind.OpenBracketToken) square++;
      else if (kind === SyntaxKind.CloseBracketToken && square > 0) square--;
      state.token++;
    }
    if (state.tokens.kinds[state.token] !== SyntaxKind.OpenBraceToken)
      throw new SyntaxError(`expected interface body at byte ${state.tokens.starts[state.token]}`);
    let depth = 0;
    while (true) {
      const kind = state.tokens.kinds[state.token];
      if (kind === SyntaxKind.OpenBraceToken) depth++;
      else if (kind === SyntaxKind.CloseBraceToken) depth--;
      state.token++;
      if (depth === 0) break;
      if (state.tokens.kinds[state.token] === SyntaxKind.EndOfFileToken)
        throw new SyntaxError(`unterminated interface body at byte ${start}`);
    }
    setNodeLength(state.ast, declaration,
      state.tokens.starts[state.token - 1] + tokenLength(state.tokens, state.tokenLengths, state.token - 1) - start);
  }

function parseClassDeclaration(state: ParserState, parent: number) : void {
    const start = state.tokens.starts[state.token++];
    if (!isIdentifierName(state.tokens.kinds[state.token]))
      throw new SyntaxError(`expected class name at byte ${state.tokens.starts[state.token]}`);
    const declaration = appendNode(state.ast, SyntaxKind.ClassDeclaration, parent, start, 0);
    appendNode(state.ast, SyntaxKind.Identifier, declaration, state.tokens.starts[state.token], tokenLength(state.tokens, state.tokenLengths, state.token));
    state.token++;

    // Retain class identity and span without expanding unused members.
    let angle = 0, paren = 0, square = 0;
    while (state.tokens.kinds[state.token] !== SyntaxKind.EndOfFileToken &&
        state.tokens.kinds[state.token] !== SyntaxKind.OpenBraceToken) {
      const kind = state.tokens.kinds[state.token];
      if (kind === SyntaxKind.LessThanToken) angle++;
      else if (kind === SyntaxKind.GreaterThanToken && angle > 0) angle--;
      else if (kind === SyntaxKind.GreaterThanGreaterThanToken && angle >= 2) angle -= 2;
      else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken && angle >= 3) angle -= 3;
      else if (kind === SyntaxKind.OpenParenToken) paren++;
      else if (kind === SyntaxKind.CloseParenToken && paren > 0) paren--;
      else if (kind === SyntaxKind.OpenBracketToken) square++;
      else if (kind === SyntaxKind.CloseBracketToken && square > 0) square--;
      state.token++;
    }
    if (state.tokens.kinds[state.token] !== SyntaxKind.OpenBraceToken)
      throw new SyntaxError(`expected class body at byte ${state.tokens.starts[state.token]}`);

    let depth = 0;
    while (true) {
      const kind = state.tokens.kinds[state.token];
      if (kind === SyntaxKind.OpenBraceToken) depth++;
      else if (kind === SyntaxKind.CloseBraceToken) depth--;
      state.token++;
      if (depth === 0) break;
      if (state.tokens.kinds[state.token] === SyntaxKind.EndOfFileToken)
        throw new SyntaxError(`unterminated class body at byte ${start}`);
    }
    setNodeLength(state.ast, declaration,
      state.tokens.starts[state.token - 1] + tokenLength(state.tokens, state.tokenLengths, state.token - 1) - start);
  }

function parseTypeAlias(state: ParserState, parent: number) : void {
    const start = state.tokens.starts[state.token++];
    const declaration = appendNode(state.ast, SyntaxKind.TypeAliasDeclaration, parent, start, 0);
    if (!isIdentifierName(state.tokens.kinds[state.token]))
      throw new SyntaxError(`expected type alias name at byte ${state.tokens.starts[state.token]}`);
    appendNode(state.ast, SyntaxKind.Identifier, declaration, state.tokens.starts[state.token], tokenLength(state.tokens, state.tokenLengths, state.token));
    state.token++;

    // Generic parameters and the right-hand type are syntax-only for this
    // compiler phase. Consume their balanced delimiters without reparsing raw
    // source or confusing object-type braces with statement boundaries.
    let angle = 0, square = 0, brace = 0, paren = 0;
    if (state.tokens.kinds[state.token] === SyntaxKind.LessThanToken) {
      while (true) {
        const kind = state.tokens.kinds[state.token];
        if (kind === SyntaxKind.LessThanToken) angle++;
        else if (kind === SyntaxKind.GreaterThanToken) angle--;
        else if (kind === SyntaxKind.GreaterThanGreaterThanToken) angle -= 2;
        else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) angle -= 3;
        else if (kind === SyntaxKind.EndOfFileToken)
          throw new SyntaxError(`expected '>' in type alias at byte ${state.tokens.starts[state.token]}`);
        state.token++;
        if (angle <= 0) break;
      }
    }
    if (state.tokens.kinds[state.token] !== SyntaxKind.EqualsToken)
      throw new SyntaxError(`expected '=' in type alias at byte ${state.tokens.starts[state.token]}`);
    state.token++;
    const typeStart = state.token;
    while (state.tokens.kinds[state.token] !== SyntaxKind.EndOfFileToken) {
      const kind = state.tokens.kinds[state.token];
      if (angle === 0 && square === 0 && brace === 0 && paren === 0) {
        if (kind === SyntaxKind.SemicolonToken) break;
        const previous = state.token > typeStart ? state.tokens.kinds[state.token - 1] : -1;
        const continuesUnion = kind === SyntaxKind.BarToken || kind === SyntaxKind.AmpersandToken ||
          previous === SyntaxKind.BarToken || previous === SyntaxKind.AmpersandToken;
        if (state.token > typeStart && !continuesUnion && hasLineBreak(state.source,
          state.tokens.starts[state.token - 1] + tokenLength(state.tokens, state.tokenLengths, state.token - 1),
          state.tokens.starts[state.token])) break;
      }
      if (kind === SyntaxKind.LessThanToken) angle++;
      else if (kind === SyntaxKind.GreaterThanToken) {
        if (angle === 0) throw new SyntaxError(`unexpected '>' in type alias at byte ${state.tokens.starts[state.token]}`);
        angle--;
      } else if (kind === SyntaxKind.GreaterThanGreaterThanToken) {
        if (angle < 2) throw new SyntaxError(`unexpected '>>' in type alias at byte ${state.tokens.starts[state.token]}`);
        angle -= 2;
      } else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) {
        if (angle < 3) throw new SyntaxError(`unexpected '>>>' in type alias at byte ${state.tokens.starts[state.token]}`);
        angle -= 3;
      } else if (kind === SyntaxKind.OpenBracketToken) square++;
      else if (kind === SyntaxKind.CloseBracketToken) {
        if (square === 0) throw new SyntaxError(`unexpected ']' in type alias at byte ${state.tokens.starts[state.token]}`);
        square--;
      } else if (kind === SyntaxKind.OpenBraceToken) brace++;
      else if (kind === SyntaxKind.CloseBraceToken) {
        if (brace === 0) break;
        brace--;
      } else if (kind === SyntaxKind.OpenParenToken) paren++;
      else if (kind === SyntaxKind.CloseParenToken) {
        if (paren === 0) throw new SyntaxError(`unexpected ')' in type alias at byte ${state.tokens.starts[state.token]}`);
        paren--;
      }
      state.token++;
    }
    if (state.token === typeStart || angle !== 0 || square !== 0 || brace !== 0 || paren !== 0)
      throw new SyntaxError(`incomplete type alias at byte ${state.tokens.starts[state.token]}`);
    if (state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken) state.token++;
    const endToken = state.token - 1;
    setNodeLength(state.ast, declaration,
      state.tokens.starts[endToken] + tokenLength(state.tokens, state.tokenLengths, endToken) - start);
  }

function parseBlock(state: ParserState, parent: number) : number {
    const start = state.tokens.starts[state.token];
    if (state.tokens.kinds[state.token] !== SyntaxKind.OpenBraceToken)
      throw new SyntaxError(`expected '{' at byte ${start}`);
    const block = appendNode(state.ast, SyntaxKind.Block, parent, start, 0);
    state.token++;
    while (state.tokens.kinds[state.token] !== SyntaxKind.CloseBraceToken) {
      if (state.tokens.kinds[state.token] === SyntaxKind.EndOfFileToken)
        throw new SyntaxError(`expected '}' at byte ${state.tokens.starts[state.token]}`);
      parseStatement(state, block);
    }
    const end = state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token);
    setNodeLength(state.ast, block, end - start);
    state.token++;
    return block;
  }

function skipType(state: ParserState, stops: number[]) : void {
      let angle = 0, square = 0, brace = 0, paren = 0;
      while (state.tokens.kinds[state.token] !== SyntaxKind.EndOfFileToken) {
        const kind = state.tokens.kinds[state.token];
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
        state.token++;
      }
    }

function parseFunctionDeclaration(state: ParserState, parent: number, isAsync: boolean) : void {
    const start = state.tokens.starts[state.token];
    if (isAsync) state.token++;
    if (state.tokens.kinds[state.token] !== SyntaxKind.FunctionKeyword)
      throw new SyntaxError(`expected function keyword at byte ${state.tokens.starts[state.token]}`);
    state.token++;
    const declaration = appendNode(state.ast, SyntaxKind.FunctionDeclaration, parent, start, 0);
    if (!isIdentifierName(state.tokens.kinds[state.token]))
      throw new SyntaxError(`expected function name at byte ${state.tokens.starts[state.token]}`);
    appendNode(state.ast, SyntaxKind.Identifier, declaration, state.tokens.starts[state.token], tokenLength(state.tokens, state.tokenLengths, state.token));
    state.token++;
    if (state.tokens.kinds[state.token] === SyntaxKind.LessThanToken) {
      let angle = 0;
      while (true) {
        const kind = state.tokens.kinds[state.token];
        if (kind === SyntaxKind.LessThanToken) angle++;
        else if (kind === SyntaxKind.GreaterThanToken) angle--;
        else if (kind === SyntaxKind.GreaterThanGreaterThanToken) angle -= 2;
        else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) angle -= 3;
        if (kind === SyntaxKind.EndOfFileToken)
          throw new SyntaxError(`expected '>' in function type parameters at byte ${state.tokens.starts[state.token]}`);
        state.token++;
        if (angle <= 0) break;
      }
      if (angle < 0)
        throw new SyntaxError(`unexpected '>' in function type parameters at byte ${state.tokens.starts[state.token - 1]}`);
    }
    if (state.tokens.kinds[state.token] !== SyntaxKind.OpenParenToken)
      throw new SyntaxError(`expected '(' after function name at byte ${state.tokens.starts[state.token]}`);
    state.token++;
                                                 
                                                      
                                                                 
                                         
                                                                                                      
                                                       
                                                                            
                                                                              
                                         
                                                                                         
                                         
                                                                
                                                                               
                                                             
                                                                           
                                                             
                                                                           
                
       
      
    while (state.tokens.kinds[state.token] !== SyntaxKind.CloseParenToken) {
      if (!isIdentifierName(state.tokens.kinds[state.token]))
        throw new SyntaxError(`expected parameter name at byte ${state.tokens.starts[state.token]}`);
      const parameter = appendNode(state.ast, SyntaxKind.Identifier, declaration, state.tokens.starts[state.token], tokenLength(state.tokens, state.tokenLengths, state.token));
      state.token++;
      if (state.tokens.kinds[state.token] === SyntaxKind.QuestionToken) state.token++;
      if (state.tokens.kinds[state.token] === SyntaxKind.ColonToken) {
        state.token++;
        const typeStart = state.token;
        skipType(state, [SyntaxKind.CommaToken, SyntaxKind.CloseParenToken, SyntaxKind.EqualsToken]);
        state.ast.parameterTypes[parameter] = parameterTypeKind(state.source, state.tokens, state.tokenLengths, typeStart, state.token);
      }
      if (state.tokens.kinds[state.token] === SyntaxKind.EqualsToken) {
        state.token++;
        // Keep the default expression out of the runtime child chain while
        // retaining its AST node for the callee's parameter prologue.
        state.ast.parameterInitializers[parameter] = parseBinary(state, 1, true);
      }
      if (state.tokens.kinds[state.token] === SyntaxKind.CommaToken) state.token++;
      else break;
    }
    if (state.tokens.kinds[state.token] !== SyntaxKind.CloseParenToken)
      throw new SyntaxError(`expected ')' after function parameters at byte ${state.tokens.starts[state.token]}`);
    state.token++;
    if (state.tokens.kinds[state.token] === SyntaxKind.ColonToken) {
      state.token++;
      const returnTypeStart = state.token;
      if (state.tokens.kinds[state.token] === SyntaxKind.OpenBraceToken) {
        let depth = 0;
        while (true) {
          const kind = state.tokens.kinds[state.token];
          if (kind === SyntaxKind.OpenBraceToken) depth++;
          else if (kind === SyntaxKind.CloseBraceToken) depth--;
          state.token++;
          if (depth === 0) break;
          if (state.tokens.kinds[state.token] === SyntaxKind.EndOfFileToken)
            throw new SyntaxError(`unterminated object return type at byte ${start}`);
        }
      }
      skipType(state, [SyntaxKind.OpenBraceToken, SyntaxKind.SemicolonToken]);
      state.ast.returnTypes[declaration] = parameterTypeKind(state.source, state.tokens, state.tokenLengths, returnTypeStart, state.token);
    }
    if (state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken) {
      setNodeLength(state.ast, declaration,
        state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token) - start);
      state.token++;
      return;
    }
    const body = parseBlock(state, declaration);
    setNodeLength(state.ast, declaration, state.ast.starts[body] + nodeLength(state.ast, body) - start);
  }

function parseReturn(state: ParserState, parent: number) : void {
    const start = state.tokens.starts[state.token++];
    const statement = appendNode(state.ast, SyntaxKind.ReturnStatement, parent, start, 0);
    const keywordEnd = start + tokenLength(state.tokens, state.tokenLengths, state.token - 1);
    const noExpression = state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken ||
      state.tokens.kinds[state.token] === SyntaxKind.CloseBraceToken ||
      state.tokens.kinds[state.token] === SyntaxKind.EndOfFileToken ||
      hasLineBreak(state.source, keywordEnd, state.tokens.starts[state.token]);
    if (noExpression) {
      if (state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken) {
        setNodeLength(state.ast, statement, state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token) - start);
        state.token++;
      } else {
        setNodeLength(state.ast, statement, keywordEnd - start);
      }
      return;
    }

    const expression = parseBinary(state, 1, true);
    attachChild(state.ast, statement, expression);
    const expressionEnd = state.ast.starts[expression] + nodeLength(state.ast, expression);
    if (state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken) {
      setNodeLength(state.ast, statement, state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token) - start);
      state.token++;
    } else if (state.tokens.kinds[state.token] === SyntaxKind.CloseBraceToken || state.tokens.kinds[state.token] === SyntaxKind.EndOfFileToken ||
        hasLineBreak(state.source, expressionEnd, state.tokens.starts[state.token])) {
      setNodeLength(state.ast, statement, expressionEnd - start);
    } else {
      throw new SyntaxError(`expected ';' after return at byte ${state.tokens.starts[state.token]}`);
    }
  }

function parseSwitch(state: ParserState, parent: number) : void {
    const start = state.tokens.starts[state.token++];
    const statement = appendNode(state.ast, SyntaxKind.SwitchStatement, parent, start, 0);
    if (state.tokens.kinds[state.token] !== SyntaxKind.OpenParenToken)
      throw new SyntaxError(`expected '(' after switch at byte ${state.tokens.starts[state.token]}`);
    state.token++;
    const expression = parseBinary(state, 1, true);
    attachChild(state.ast, statement, expression);
    if (state.tokens.kinds[state.token] !== SyntaxKind.CloseParenToken)
      throw new SyntaxError(`expected ')' after switch expression at byte ${state.tokens.starts[state.token]}`);
    state.token++;
    if (state.tokens.kinds[state.token] !== SyntaxKind.OpenBraceToken)
      throw new SyntaxError(`expected '{' after switch expression at byte ${state.tokens.starts[state.token]}`);
    state.token++;

    let hasDefault = false;
    while (state.tokens.kinds[state.token] !== SyntaxKind.CloseBraceToken) {
      if (state.tokens.kinds[state.token] === SyntaxKind.EndOfFileToken)
        throw new SyntaxError(`expected '}' after switch clauses at byte ${state.tokens.starts[state.token]}`);
      const clauseStart = state.tokens.starts[state.token];
      let clause: number;
      if (state.tokens.kinds[state.token] === SyntaxKind.CaseKeyword) {
        clause = appendNode(state.ast, SyntaxKind.CaseClause, statement, clauseStart, 0);
        state.token++;
        if (state.tokens.kinds[state.token] === SyntaxKind.ColonToken)
          throw new SyntaxError(`expected case expression at byte ${state.tokens.starts[state.token]}`);
        const caseExpression = parseBinary(state, 1, true);
        attachChild(state.ast, clause, caseExpression);
        if (state.tokens.kinds[state.token] !== SyntaxKind.ColonToken)
          throw new SyntaxError(`expected ':' after case expression at byte ${state.tokens.starts[state.token]}`);
        state.token++;
      } else if (state.tokens.kinds[state.token] === SyntaxKind.DefaultKeyword) {
        if (hasDefault)
          throw new SyntaxError(`duplicate default clause at byte ${clauseStart}`);
        hasDefault = true;
        clause = appendNode(state.ast, SyntaxKind.DefaultClause, statement, clauseStart, 0);
        state.token++;
        if (state.tokens.kinds[state.token] !== SyntaxKind.ColonToken)
          throw new SyntaxError(`expected ':' after default at byte ${state.tokens.starts[state.token]}`);
        state.token++;
      } else {
        throw new SyntaxError(`expected 'case' or 'default' in switch at byte ${state.tokens.starts[state.token]}`);
      }

      while (state.tokens.kinds[state.token] !== SyntaxKind.CaseKeyword &&
          state.tokens.kinds[state.token] !== SyntaxKind.DefaultKeyword &&
          state.tokens.kinds[state.token] !== SyntaxKind.CloseBraceToken) {
        if (state.tokens.kinds[state.token] === SyntaxKind.EndOfFileToken)
          throw new SyntaxError(`expected '}' after switch clauses at byte ${state.tokens.starts[state.token]}`);
        parseStatement(state, clause);
      }
      const end = state.tokens.starts[state.token - 1] + tokenLength(state.tokens, state.tokenLengths, state.token - 1);
      setNodeLength(state.ast, clause, end - clauseStart);
    }

    const end = state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token);
    setNodeLength(state.ast, statement, end - start);
    state.token++;
  }

function parseBreak(state: ParserState, parent: number) : void {
    const start = state.tokens.starts[state.token++];
    const statement = appendNode(state.ast, SyntaxKind.BreakStatement, parent, start, 0);
    const keywordEnd = start + tokenLength(state.tokens, state.tokenLengths, state.token - 1);
    if (isIdentifierName(state.tokens.kinds[state.token]) &&
        !hasLineBreak(state.source, keywordEnd, state.tokens.starts[state.token]))
      throw new SyntaxError(`labeled break is not supported at byte ${state.tokens.starts[state.token]}`);
    if (state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken) {
      setNodeLength(state.ast, statement, state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token) - start);
      state.token++;
    } else if (state.tokens.kinds[state.token] === SyntaxKind.EndOfFileToken ||
        state.tokens.kinds[state.token] === SyntaxKind.CloseBraceToken ||
        hasLineBreak(state.source, keywordEnd, state.tokens.starts[state.token])) {
      setNodeLength(state.ast, statement, keywordEnd - start);
    } else {
      throw new SyntaxError(`expected ';' after break at byte ${state.tokens.starts[state.token]}`);
    }
  }

function parseThrow(state: ParserState, parent: number) : void {
    const start = state.tokens.starts[state.token++];
    const statement = appendNode(state.ast, SyntaxKind.ThrowStatement, parent, start, 0);
    const expression = parseBinary(state, 1, true);
    attachChild(state.ast, statement, expression);
    if (state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken) {
      setNodeLength(state.ast, statement, state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token) - start);
      state.token++;
    } else if (state.tokens.kinds[state.token] === SyntaxKind.EndOfFileToken ||
        hasLineBreak(state.source, state.ast.starts[expression] + nodeLength(state.ast, expression), state.tokens.starts[state.token])) {
      setNodeLength(state.ast, statement, state.ast.starts[expression] + nodeLength(state.ast, expression) - start);
    } else {
      throw new SyntaxError(`expected ';' after throw at byte ${state.tokens.starts[state.token]}`);
    }
  }

function parseTry(state: ParserState, parent: number) : void {
    const start = state.tokens.starts[state.token++];
    const statement = appendNode(state.ast, SyntaxKind.TryStatement, parent, start, 0);
    if (state.tokens.kinds[state.token] !== SyntaxKind.OpenBraceToken)
      throw new SyntaxError(`expected block after try at byte ${state.tokens.starts[state.token]}`);
    parseBlock(state, statement);
    let hasHandler = false;
    if (state.tokens.kinds[state.token] === SyntaxKind.CatchKeyword) {
      hasHandler = true;
      const catchStart = state.tokens.starts[state.token++];
      const clause = appendNode(state.ast, SyntaxKind.CatchClause, statement, catchStart, 0);
      if (state.tokens.kinds[state.token] === SyntaxKind.OpenParenToken) {
        state.token++;
        if (!isIdentifierName(state.tokens.kinds[state.token]))
          throw new SyntaxError(`expected catch binding at byte ${state.tokens.starts[state.token]}`);
        appendNode(state.ast, SyntaxKind.Identifier, clause, state.tokens.starts[state.token], tokenLength(state.tokens, state.tokenLengths, state.token));
        state.token++;
        if (state.tokens.kinds[state.token] !== SyntaxKind.CloseParenToken)
          throw new SyntaxError(`expected ')' after catch binding at byte ${state.tokens.starts[state.token]}`);
        state.token++;
      }
      if (state.tokens.kinds[state.token] !== SyntaxKind.OpenBraceToken)
        throw new SyntaxError(`expected catch block at byte ${state.tokens.starts[state.token]}`);
      const block = parseBlock(state, clause);
      setNodeLength(state.ast, clause, state.ast.starts[block] + nodeLength(state.ast, block) - catchStart);
    }
    if (state.tokens.kinds[state.token] === SyntaxKind.FinallyKeyword) {
      hasHandler = true;
      state.token++;
      if (state.tokens.kinds[state.token] !== SyntaxKind.OpenBraceToken)
        throw new SyntaxError(`expected finally block at byte ${state.tokens.starts[state.token]}`);
      parseBlock(state, statement);
    }
    if (!hasHandler) throw new SyntaxError(`expected catch or finally after try block at byte ${state.tokens.starts[state.token]}`);
    const end = state.tokens.starts[state.token - 1] + tokenLength(state.tokens, state.tokenLengths, state.token - 1);
    setNodeLength(state.ast, statement, end - start);
  }

function expectPunctuation(state: ParserState, value: string) : void {
      if (state.tokens.kinds[state.token] !== syntaxKindForText(value))
        throw new SyntaxError(`expected '${value}' in import at byte ${state.tokens.starts[state.token]}`);
      state.token++;
    }

function addBinding(state: ParserState, declaration: number, bindingStart: number, bindingEnd: number, importedStart?: number, importedEnd?: number, localStart?: number, localEnd?: number) : void {
      const binding = appendNode(state.ast, SyntaxKind.ImportSpecifier, declaration, bindingStart, bindingEnd - bindingStart);
      if (importedStart !== undefined && importedEnd !== undefined)
        appendNode(state.ast, SyntaxKind.Identifier, binding, importedStart, importedEnd - importedStart);
      if (localStart !== undefined && localEnd !== undefined)
        appendNode(state.ast, SyntaxKind.Identifier, binding, localStart, localEnd - localStart);
    }

function parseImport(state: ParserState, parent: number) : void {
    const start = state.tokens.starts[state.token++]; // import
    if (state.tokens.kinds[state.token] === SyntaxKind.TypeKeyword) {
      state.token++;
      while (state.tokens.kinds[state.token] !== SyntaxKind.StringLiteral && state.tokens.kinds[state.token] !== SyntaxKind.EndOfFileToken) state.token++;
      if (state.tokens.kinds[state.token] === SyntaxKind.StringLiteral) state.token++;
      if (state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken) state.token++;
      return;
    }
    const declaration = appendNode(state.ast, SyntaxKind.ImportDeclaration, parent, start, 0);
                                                                                                                                                                  
                                                                                                                        
                                                                   
                                                                                                    
                                                             
                                                                                           
      
                                                        
                                                           
                                                                                               
              
      

    // `import "module"` has no local bindings.
    if (state.tokens.kinds[state.token] === SyntaxKind.StringLiteral) {
      appendNode(state.ast, SyntaxKind.StringLiteral, declaration, state.tokens.starts[state.token], tokenLength(state.tokens, state.tokenLengths, state.token));
      state.token++;
    } else {
      if (isIdentifierName(state.tokens.kinds[state.token])) {
        const bindingStart = state.tokens.starts[state.token];
        const bindingEnd = bindingStart + tokenLength(state.tokens, state.tokenLengths, state.token++);
        const defaultClause = appendNode(state.ast, SyntaxKind.DefaultClause, declaration, bindingStart, bindingEnd - bindingStart);
        appendNode(state.ast, SyntaxKind.Identifier, defaultClause, bindingStart, bindingEnd - bindingStart);
        if (state.tokens.kinds[state.token] === SyntaxKind.CommaToken) state.token++;
      }

      if (state.tokens.kinds[state.token] === SyntaxKind.OpenBraceToken) {
        state.token++;
        if (state.tokens.kinds[state.token] === SyntaxKind.CloseBraceToken)
          throw new SyntaxError(`expected imported name at byte ${state.tokens.starts[state.token]}`);
        while (state.tokens.kinds[state.token] !== SyntaxKind.CloseBraceToken) {
          if (!isIdentifierName(state.tokens.kinds[state.token]))
            throw new SyntaxError(`expected imported name at byte ${state.tokens.starts[state.token]}`);
          const importedStart = state.tokens.starts[state.token];
          const importedEnd = importedStart + tokenLength(state.tokens, state.tokenLengths, state.token);
          state.token++;
          let localStart: number | undefined;
          let localEnd: number | undefined;
          if (state.tokens.kinds[state.token] === SyntaxKind.AsKeyword) {
            state.token++;
            if (!isIdentifierName(state.tokens.kinds[state.token]))
              throw new SyntaxError(`expected import alias at byte ${state.tokens.starts[state.token]}`);
            localStart = state.tokens.starts[state.token];
            localEnd = localStart + tokenLength(state.tokens, state.tokenLengths, state.token);
            state.token++;
          }
          addBinding(state, declaration, importedStart, localEnd ?? importedEnd, importedStart, importedEnd, localStart, localEnd);
          if (state.tokens.kinds[state.token] === SyntaxKind.CommaToken) state.token++;
          else break;
        }
        expectPunctuation(state, "}");
      } else if (state.tokens.kinds[state.token] === SyntaxKind.AsteriskToken) {
        const bindingStart = state.tokens.starts[state.token++];
        if (state.tokens.kinds[state.token] !== SyntaxKind.AsKeyword)
          throw new SyntaxError(`expected 'as' in namespace import at byte ${state.tokens.starts[state.token]}`);
        state.token++;
        if (!isIdentifierName(state.tokens.kinds[state.token]))
          throw new SyntaxError(`expected namespace import name at byte ${state.tokens.starts[state.token]}`);
        const localStart = state.tokens.starts[state.token];
        const localEnd = localStart + tokenLength(state.tokens, state.tokenLengths, state.token);
        state.token++;
        const binding = appendNode(state.ast, SyntaxKind.NamespaceImport, declaration, bindingStart, localEnd - bindingStart);
        appendNode(state.ast, SyntaxKind.Identifier, binding, localStart, localEnd - localStart);
      }

      if (state.tokens.kinds[state.token] !== SyntaxKind.FromKeyword)
        throw new SyntaxError(`expected 'from' in import at byte ${state.tokens.starts[state.token]}`);
      state.token++;
      if (state.tokens.kinds[state.token] !== SyntaxKind.StringLiteral)
        throw new SyntaxError(`expected module string at byte ${state.tokens.starts[state.token]}`);
      appendNode(state.ast, SyntaxKind.StringLiteral, declaration, state.tokens.starts[state.token], tokenLength(state.tokens, state.tokenLengths, state.token));
      state.token++;
    }

    if (state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken) state.token++;
    setNodeLength(state.ast, declaration, state.tokens.starts[state.token - 1] + tokenLength(state.tokens, state.tokenLengths, state.token - 1) - start);
  }

function parseFor(state: ParserState, parent: number) : void {
    const start = state.tokens.starts[state.token++];
    const loop = appendNode(state.ast, SyntaxKind.ForStatement, parent, start, 0);
    if (state.tokens.kinds[state.token] !== SyntaxKind.OpenParenToken)
      throw new SyntaxError(`expected '(' after for at byte ${state.tokens.starts[state.token]}`);
    state.token++;

    const isEmptyInitializer = state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken;
    const isDeclaration = state.tokens.kinds[state.token] === SyntaxKind.LetKeyword ||
      state.tokens.kinds[state.token] === SyntaxKind.ConstKeyword || state.tokens.kinds[state.token] === SyntaxKind.VarKeyword;
    const initializerStart = state.tokens.starts[state.token];
    let statement = -1;
    let declaration = -1;
    if (isEmptyInitializer) {
      appendNode(state.ast, SyntaxKind.OmittedExpression, loop, initializerStart, 0);
      state.token++;
    } else if (isDeclaration) {
      const declarationStart = state.tokens.starts[state.token++];
      statement = appendNode(state.ast, SyntaxKind.VariableStatement, loop, declarationStart, 0);
      declaration = appendNode(state.ast, SyntaxKind.VariableDeclaration, statement, state.tokens.starts[state.token], 0);
      if (state.tokens.kinds[state.token] === SyntaxKind.OpenBracketToken) {
        const patternStart = state.tokens.starts[state.token++];
        const pattern = appendNode(state.ast, SyntaxKind.ArrayBindingPattern, declaration, patternStart, 0);
        while (state.tokens.kinds[state.token] !== SyntaxKind.CloseBracketToken) {
          if (!isIdentifierName(state.tokens.kinds[state.token]))
            throw new SyntaxError(`expected binding name in for-of pattern at byte ${state.tokens.starts[state.token]}`);
          const nameStart = state.tokens.starts[state.token];
          const binding = appendNode(state.ast, SyntaxKind.BindingElement, pattern, nameStart, 0);
          appendNode(state.ast, SyntaxKind.Identifier, binding, nameStart, tokenLength(state.tokens, state.tokenLengths, state.token));
          state.token++;
          if (state.tokens.kinds[state.token] === SyntaxKind.CommaToken) state.token++;
          else break;
        }
        if (state.tokens.kinds[state.token] !== SyntaxKind.CloseBracketToken)
          throw new SyntaxError(`expected ']' after for-of pattern at byte ${state.tokens.starts[state.token]}`);
        const end = state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token++);
        setNodeLength(state.ast, pattern, end - patternStart);
      } else {
        if (!isIdentifierName(state.tokens.kinds[state.token]))
          throw new SyntaxError(`expected loop variable name at byte ${state.tokens.starts[state.token]}`);
        appendNode(state.ast, SyntaxKind.Identifier, declaration, state.tokens.starts[state.token], tokenLength(state.tokens, state.tokenLengths, state.token));
        state.token++;
      }
    } else {
      statement = appendNode(state.ast, SyntaxKind.ExpressionStatement, loop, initializerStart, 0);
      const expressionInitializer = parseBinary(state, 1, false);
      attachChild(state.ast, statement, expressionInitializer);
    }
    if (!isEmptyInitializer && (state.tokens.kinds[state.token] === SyntaxKind.OfKeyword ||
        state.tokens.kinds[state.token] === SyntaxKind.InKeyword)) {
      const isForIn = state.tokens.kinds[state.token] === SyntaxKind.InKeyword;
      state.ast.kinds[loop] = isForIn ? SyntaxKind.ForInStatement : SyntaxKind.ForOfStatement;
      setNodeLength(state.ast, statement, state.tokens.starts[state.token - 1] + tokenLength(state.tokens, state.tokenLengths, state.token - 1) - initializerStart);
      if (isDeclaration) setNodeLength(state.ast, declaration, tokenLength(state.tokens, state.tokenLengths, state.token - 1));
      state.token++;
      const iterable = parseBinary(state, 1, true);
      attachChild(state.ast, loop, iterable);
      if (state.tokens.kinds[state.token] !== SyntaxKind.CloseParenToken)
        throw new SyntaxError(`expected ')' after for-in/of expression at byte ${state.tokens.starts[state.token]}`);
      state.token++;
      let bodyEnd: number;
      if (state.tokens.kinds[state.token] === SyntaxKind.OpenBraceToken) {
        const block = parseBlock(state, loop);
        bodyEnd = state.ast.starts[block] + nodeLength(state.ast, block);
      } else if (state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken) {
        const bodyStart = state.tokens.starts[state.token];
        const body = appendNode(state.ast, SyntaxKind.EmptyStatement, loop, bodyStart, tokenLength(state.tokens, state.tokenLengths, state.token));
        bodyEnd = bodyStart + nodeLength(state.ast, body);
        state.token++;
      } else {
        parseStatement(state, loop);
        const body = lastChild(state.ast, loop);
        bodyEnd = state.ast.starts[body] + nodeLength(state.ast, body);
      }
      setNodeLength(state.ast, loop, bodyEnd - start);
      return;
    }
    if (!isEmptyInitializer) {
      if (isDeclaration) {
        if (state.tokens.kinds[state.token] !== SyntaxKind.EqualsToken)
          throw new SyntaxError(`expected '=' in loop initializer at byte ${state.tokens.starts[state.token]}`);
        state.token++;
        const initializer = parseBinary(state, 1, true);
        attachChild(state.ast, declaration, initializer);
        if (state.tokens.kinds[state.token] !== SyntaxKind.SemicolonToken)
          throw new SyntaxError(`expected ';' after loop initializer at byte ${state.tokens.starts[state.token]}`);
        setNodeLength(state.ast, statement, state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token) - initializerStart);
        setNodeLength(state.ast, declaration, state.ast.starts[initializer] + nodeLength(state.ast, initializer) - state.ast.starts[declaration]);
        state.token++;
      } else {
        if (state.tokens.kinds[state.token] !== SyntaxKind.SemicolonToken)
          throw new SyntaxError(`expected ';' after loop initializer at byte ${state.tokens.starts[state.token]}`);
        setNodeLength(state.ast, statement, state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token) - initializerStart);
        state.token++;
      }
    }
    if (state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken) {
      appendNode(state.ast, SyntaxKind.OmittedExpression, loop, state.tokens.starts[state.token], 0);
    } else {
      attachChild(state.ast, loop, parseBinary(state, 1, true));
    }
    if (state.tokens.kinds[state.token] !== SyntaxKind.SemicolonToken)
      throw new SyntaxError(`expected ';' after loop condition at byte ${state.tokens.starts[state.token]}`);
    state.token++;
    if (state.tokens.kinds[state.token] === SyntaxKind.CloseParenToken) {
      appendNode(state.ast, SyntaxKind.OmittedExpression, loop, state.tokens.starts[state.token], 0);
    } else {
      const first = parseBinary(state, 1, true);
      if (state.tokens.kinds[state.token] === SyntaxKind.CommaToken) {
        const sequence = appendNode(state.ast, SyntaxKind.CommaListExpression, -1, state.ast.starts[first], 0);
        attachChild(state.ast, sequence, first);
        while (state.tokens.kinds[state.token] === SyntaxKind.CommaToken) {
          state.token++;
          if (state.tokens.kinds[state.token] === SyntaxKind.CloseParenToken)
            throw new SyntaxError(`expected expression after ',' in for increment at byte ${state.tokens.starts[state.token]}`);
          attachChild(state.ast, sequence, parseBinary(state, 1, true));
        }
        const last = lastChild(state.ast, sequence);
        setNodeLength(state.ast, sequence, state.ast.starts[last] + nodeLength(state.ast, last) - state.ast.starts[first]);
        attachChild(state.ast, loop, sequence);
      } else attachChild(state.ast, loop, first);
    }
    if (state.tokens.kinds[state.token] !== SyntaxKind.CloseParenToken)
      throw new SyntaxError(`expected ')' after for clauses at byte ${state.tokens.starts[state.token]}`);
    state.token++;

    if (state.tokens.kinds[state.token] === SyntaxKind.OpenBraceToken) {
      const block = parseBlock(state, loop);
      setNodeLength(state.ast, loop, state.ast.starts[block] + nodeLength(state.ast, block) - start);
    } else if (state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken) {
      const bodyStart = state.tokens.starts[state.token];
      const body = appendNode(state.ast, SyntaxKind.EmptyStatement, loop, bodyStart, tokenLength(state.tokens, state.tokenLengths, state.token));
      setNodeLength(state.ast, loop, state.ast.starts[body] + nodeLength(state.ast, body) - start);
      state.token++;
    } else if (state.tokens.kinds[state.token] === SyntaxKind.IfKeyword || state.tokens.kinds[state.token] === SyntaxKind.ForKeyword ||
        state.tokens.kinds[state.token] === SyntaxKind.TryKeyword || state.tokens.kinds[state.token] === SyntaxKind.ConstKeyword ||
        state.tokens.kinds[state.token] === SyntaxKind.LetKeyword || state.tokens.kinds[state.token] === SyntaxKind.VarKeyword ||
        state.tokens.kinds[state.token] === SyntaxKind.ThrowKeyword || state.tokens.kinds[state.token] === SyntaxKind.ReturnKeyword) {
      parseStatement(state, loop);
      const body = lastChild(state.ast, loop);
      setNodeLength(state.ast, loop, state.ast.starts[body] + nodeLength(state.ast, body) - start);
    } else {
      const bodyStart = state.tokens.starts[state.token];
      const body = appendNode(state.ast, SyntaxKind.ExpressionStatement, loop, bodyStart, 0);
      const expression = parseBinary(state, 1, true);
      attachChild(state.ast, body, expression);
      if (state.tokens.kinds[state.token] !== SyntaxKind.SemicolonToken)
        throw new SyntaxError(`expected ';' after loop body at byte ${state.tokens.starts[state.token]}`);
      const end = state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token);
      setNodeLength(state.ast, body, end - bodyStart);
      setNodeLength(state.ast, loop, end - start);
      state.token++;
    }
  }

function parseWhile(state: ParserState, parent: number) : void {
    const start = state.tokens.starts[state.token++];
    const loop = appendNode(state.ast, SyntaxKind.WhileStatement, parent, start, 0);
    if (state.tokens.kinds[state.token] !== SyntaxKind.OpenParenToken)
      throw new SyntaxError(`expected '(' after while at byte ${state.tokens.starts[state.token]}`);
    state.token++;
    const condition = parseBinary(state, 1, true);
    attachChild(state.ast, loop, condition);
    if (state.tokens.kinds[state.token] !== SyntaxKind.CloseParenToken)
      throw new SyntaxError(`expected ')' after while condition at byte ${state.tokens.starts[state.token]}`);
    state.token++;
    parseStatement(state, loop);
    const body = lastChild(state.ast, loop);
    setNodeLength(state.ast, loop, state.ast.starts[body] + nodeLength(state.ast, body) - start);
  }

function parseBranchBody(state: ParserState, branch: number) : number {
      if (state.tokens.kinds[state.token] === SyntaxKind.OpenBraceToken) return parseBlock(state, branch);
      if (state.tokens.kinds[state.token] === SyntaxKind.SemicolonToken) {
        const body = appendNode(state.ast, SyntaxKind.EmptyStatement, branch, state.tokens.starts[state.token],
          tokenLength(state.tokens, state.tokenLengths, state.token));
        state.token++;
        return body;
      }
      parseStatement(state, branch);
      return lastChild(state.ast, branch);
    }

function parseIf(state: ParserState, parent: number) : void {
    const start = state.tokens.starts[state.token];
    const branch = appendNode(state.ast, SyntaxKind.IfStatement, parent, start, 0);
    state.token++;
    if (state.tokens.kinds[state.token] !== SyntaxKind.OpenParenToken)
      throw new SyntaxError(`expected '(' after if at byte ${state.tokens.starts[state.token]}`);
    state.token++;
    const condition = parseBinary(state, 1, true);
    attachChild(state.ast, branch, condition);
    if (state.tokens.kinds[state.token] !== SyntaxKind.CloseParenToken)
      throw new SyntaxError(`expected ')' after if condition at byte ${state.tokens.starts[state.token]}`);
    state.token++;

                                           
                                                                                       
                                                              
                                                                                             
                                                    
                
                    
       
                             
                                    
      

    let body = parseBranchBody(state, branch);
    let end = state.ast.starts[body] + nodeLength(state.ast, body);
    if (state.tokens.kinds[state.token] === SyntaxKind.ElseKeyword) {
      state.token++;
      if (state.tokens.kinds[state.token] === SyntaxKind.IfKeyword) {
        parseIf(state, branch);
        body = lastChild(state.ast, branch);
      } else {
        body = parseBranchBody(state, branch);
      }
      end = state.ast.starts[body] + nodeLength(state.ast, body);
    }
    setNodeLength(state.ast, branch, end - start);
  }

function parseBinary(state: ParserState, minimum: number, allowIn: boolean) : number {
    let left = parseAtom(state);
    while (true) {
      if (minimum <= 1 && state.tokens.kinds[state.token] === SyntaxKind.QuestionToken) {
        const operatorKind = state.tokens.kinds[state.token++];
        const whenTrue = parseBinary(state, 1, allowIn);
        if (state.tokens.kinds[state.token] !== SyntaxKind.ColonToken)
          throw new SyntaxError(`expected ':' in conditional expression at byte ${state.tokens.starts[state.token]}`);
        state.token++;
        const whenFalse = parseBinary(state, 1, allowIn);
        const end = state.ast.starts[whenFalse] + nodeLength(state.ast, whenFalse);
        const conditional = appendNode(state.ast, SyntaxKind.ConditionalExpression, -1,
          state.ast.starts[left], end - state.ast.starts[left]);
        setNodeOperatorKind(state.ast, conditional, operatorKind);
        attachChild(state.ast, conditional, left);
        attachChild(state.ast, conditional, whenTrue);
        attachChild(state.ast, conditional, whenFalse);
        left = conditional;
        continue;
      }
      if (!allowIn && state.tokens.kinds[state.token] === SyntaxKind.InKeyword) return left;
      const precedence = binaryPrecedence(state.tokens, state.token);
      if (precedence < minimum) return left;
      const operatorKind = state.tokens.kinds[state.token];
      state.token++;
      const assignment = isAssignmentOperator(operatorKind);
      const right = parseBinary(state, precedence + (assignment || state.tokens.kinds[state.token - 1] === SyntaxKind.AsteriskAsteriskToken ? 0 : 1), allowIn);
      const start = state.ast.starts[left];
      const end = state.ast.starts[right] + nodeLength(state.ast, right);
      const expression = appendNode(state.ast, SyntaxKind.BinaryExpression,
        -1, start, end - start);
      setNodeOperatorKind(state.ast, expression, operatorKind);
      attachChild(state.ast, expression, left);
      attachChild(state.ast, expression, right);
      if (operatorKind === SyntaxKind.AmpersandAmpersandToken)
        addAstFlags(state.ast, expression, AST_FLAG_LOGICAL_AND);
      else if (operatorKind === SyntaxKind.BarBarToken)
        addAstFlags(state.ast, expression, AST_FLAG_LOGICAL_OR);
      left = expression;
    }
  }

function parseAtom(state: ParserState, allowSuffix = true) : number {
    if (state.tokens.kinds[state.token] === SyntaxKind.OpenBracketToken) {
      const start = state.tokens.starts[state.token++];
      const literal = appendNode(state.ast, SyntaxKind.ArrayLiteralExpression, -1, start, 0);

      while (state.tokens.kinds[state.token] !== SyntaxKind.CloseBracketToken) {
        // A comma encountered where an element is expected represents an
        // omitted array slot. Preserve it in the AST so the zero-filled
        // runtime allocation keeps the correct length and subsequent indexes.
        if (state.tokens.kinds[state.token] === SyntaxKind.CommaToken) {
          appendNode(state.ast, SyntaxKind.OmittedExpression, literal, state.tokens.starts[state.token], 0);
          state.token++;
          continue;
        }
        if (state.tokens.kinds[state.token] === SyntaxKind.DotDotDotToken) {
          const spreadStart = state.tokens.starts[state.token++];
          const spread = appendNode(state.ast, SyntaxKind.SpreadElement, literal, spreadStart, 0);
          const expression = parseBinary(state, 1, true);
          attachChild(state.ast, spread, expression);
          setNodeLength(state.ast, spread, state.ast.starts[expression] + nodeLength(state.ast, expression) - spreadStart);
        } else {
          attachChild(state.ast, literal, parseBinary(state, 1, true));
        }
        if (state.tokens.kinds[state.token] === SyntaxKind.CommaToken) {
          state.token++;
          if (state.tokens.kinds[state.token] === SyntaxKind.CloseBracketToken) break;
        } else {
          break;
        }
      }

      if (state.tokens.kinds[state.token] !== SyntaxKind.CloseBracketToken)
        throw new SyntaxError(`expected ']' at byte ${state.tokens.starts[state.token]}`);
      const end = state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token++);
      setNodeLength(state.ast, literal, end - start);
      return parseSuffix(state, literal);
    }

    if (state.tokens.kinds[state.token] === SyntaxKind.OpenBraceToken) {
      const start = state.tokens.starts[state.token++];
      const literal = appendNode(state.ast, SyntaxKind.ObjectLiteralExpression, -1, start, 0);

      while (state.tokens.kinds[state.token] !== SyntaxKind.CloseBraceToken) {
        if (state.tokens.kinds[state.token] === SyntaxKind.DotDotDotToken) {
          const spreadStart = state.tokens.starts[state.token++];
          const spread = appendNode(state.ast, SyntaxKind.SpreadAssignment, literal, spreadStart, 0);
          const value = parseBinary(state, 1, true);
          attachChild(state.ast, spread, value);
          setNodeLength(state.ast, spread, state.ast.starts[value] + nodeLength(state.ast, value) - spreadStart);
        } else {
          const propertyKind = state.tokens.kinds[state.token];
          if (!isIdentifierName(propertyKind) && propertyKind !== SyntaxKind.StringLiteral &&
              propertyKind !== SyntaxKind.NumericLiteral && propertyKind !== SyntaxKind.BigIntLiteral)
            throw new SyntaxError(`expected object property name at byte ${state.tokens.starts[state.token]}`);
          const propertyStart = state.tokens.starts[state.token];
          const nameLength = tokenLength(state.tokens, state.tokenLengths, state.token);
          const hasInitializer = state.tokens.kinds[state.token + 1] === SyntaxKind.ColonToken;
          const isMethod = state.tokens.kinds[state.token + 1] === SyntaxKind.OpenParenToken;
          const property = appendNode(
            state.ast,
            hasInitializer ? SyntaxKind.PropertyAssignment : SyntaxKind.ShorthandPropertyAssignment,
            literal,
            propertyStart,
            0,
          );
          appendNode(state.ast,
            propertyKind === SyntaxKind.StringLiteral || propertyKind === SyntaxKind.NumericLiteral || propertyKind === SyntaxKind.BigIntLiteral
              ? propertyKind : SyntaxKind.Identifier,
            property, propertyStart, nameLength);
          state.token++;
          if (hasInitializer) {
            state.token++;
            const value = parseBinary(state, 1, true);
            attachChild(state.ast, property, value);
            setNodeLength(state.ast, property, state.ast.starts[value] + nodeLength(state.ast, value) - propertyStart);
          } else if (isMethod) {
            let parenDepth = 0;
            while (true) {
              if (state.tokens.kinds[state.token] === SyntaxKind.OpenParenToken) parenDepth++;
              else if (state.tokens.kinds[state.token] === SyntaxKind.CloseParenToken) parenDepth--;
              state.token++;
              if (parenDepth === 0) break;
              if (state.tokens.kinds[state.token] === SyntaxKind.EndOfFileToken)
                throw new SyntaxError("unterminated object method parameters at byte " + propertyStart);
            }
            if (state.tokens.kinds[state.token] === SyntaxKind.ColonToken) {
              state.token++;
              while (state.tokens.kinds[state.token] !== SyntaxKind.OpenBraceToken &&
                  state.tokens.kinds[state.token] !== SyntaxKind.EndOfFileToken) state.token++;
            }
            if (state.tokens.kinds[state.token] !== SyntaxKind.OpenBraceToken)
              throw new SyntaxError("expected object method body at byte " + state.tokens.starts[state.token]);
            let braceDepth = 0;
            while (true) {
              if (state.tokens.kinds[state.token] === SyntaxKind.OpenBraceToken) braceDepth++;
              else if (state.tokens.kinds[state.token] === SyntaxKind.CloseBraceToken) braceDepth--;
              state.token++;
              if (braceDepth === 0) break;
              if (state.tokens.kinds[state.token] === SyntaxKind.EndOfFileToken)
                throw new SyntaxError("unterminated object method body at byte " + propertyStart);
            }
            setNodeLength(state.ast, property,
              state.tokens.starts[state.token - 1] + tokenLength(state.tokens, state.tokenLengths, state.token - 1) - propertyStart);
          } else {
            setNodeLength(state.ast, property, nameLength);
          }
        }

        if (state.tokens.kinds[state.token] === SyntaxKind.CommaToken) {
          state.token++;
          if (state.tokens.kinds[state.token] === SyntaxKind.CloseBraceToken) break;
        } else {
          break;
        }
      }

      if (state.tokens.kinds[state.token] !== SyntaxKind.CloseBraceToken)
        throw new SyntaxError(`expected '}' at byte ${state.tokens.starts[state.token]}`);
      const end = state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token++);
      setNodeLength(state.ast, literal, end - start);
      return parseSuffix(state, literal);
    }

    if (state.tokens.kinds[state.token] === SyntaxKind.OpenParenToken) {
      let depth = 0;
      let closing = -1;
      for (let lookahead = state.token; lookahead < state.tokens.kinds.length; lookahead++) {
        if (state.tokens.kinds[lookahead] === SyntaxKind.OpenParenToken) depth++;
        else if (state.tokens.kinds[lookahead] === SyntaxKind.CloseParenToken && --depth === 0) {
          closing = lookahead;
          break;
        }
      }
      let hasConditionalQuestion = false;
      for (let lookahead = state.token + 1; closing !== -1 && lookahead < closing; lookahead++) {
        if (state.tokens.kinds[lookahead] === SyntaxKind.QuestionToken &&
            state.tokens.kinds[lookahead + 1] !== SyntaxKind.ColonToken) {
          hasConditionalQuestion = true;
          break;
        }
      }
      let arrowToken = closing + 1;
      if (closing !== -1 && !hasConditionalQuestion &&
          state.tokens.kinds[arrowToken] === SyntaxKind.ColonToken) {
        let angle = 0, square = 0, brace = 0, paren = 0;
        arrowToken++;
        while (arrowToken < state.tokens.kinds.length) {
          const kind = state.tokens.kinds[arrowToken];
          if (angle === 0 && square === 0 && brace === 0 && paren === 0) {
            if (kind === SyntaxKind.EqualsGreaterThanToken) break;
            if (kind === SyntaxKind.SemicolonToken || kind === SyntaxKind.CommaToken ||
                kind === SyntaxKind.CloseBraceToken || kind === SyntaxKind.EndOfFileToken) {
              arrowToken = state.tokens.kinds.length;
              break;
            }
          }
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
      if (closing !== -1 && state.tokens.kinds[arrowToken] === SyntaxKind.EqualsGreaterThanToken) {
        const start = state.tokens.starts[state.token++];
        const arrow = appendNode(state.ast, SyntaxKind.ArrowFunction, -1, start, 0);
        while (state.tokens.kinds[state.token] !== SyntaxKind.CloseParenToken) {
          if (!isIdentifierName(state.tokens.kinds[state.token]))
            throw new SyntaxError(`expected arrow parameter at byte ${state.tokens.starts[state.token]}`);
          const parameterStart = state.tokens.starts[state.token];
          const parameter = appendNode(state.ast, SyntaxKind.Parameter, arrow, parameterStart, 0);
          const identifier = appendNode(state.ast, SyntaxKind.Identifier, parameter, parameterStart,
            tokenLength(state.tokens, state.tokenLengths, state.token));
          state.token++;
          if (state.tokens.kinds[state.token] === SyntaxKind.QuestionToken) state.token++;
          if (state.tokens.kinds[state.token] === SyntaxKind.ColonToken) {
            state.token++;
            const typeStart = state.token;
            let angle = 0, square = 0, brace = 0, paren = 0;
            while (state.tokens.kinds[state.token] !== SyntaxKind.EndOfFileToken) {
              const kind = state.tokens.kinds[state.token];
              if (angle === 0 && square === 0 && brace === 0 && paren === 0 &&
                  (kind === SyntaxKind.CommaToken || kind === SyntaxKind.CloseParenToken ||
                    kind === SyntaxKind.EqualsToken)) break;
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
              state.token++;
            }
            state.ast.parameterTypes[identifier] = parameterTypeKind(state.source, state.tokens, state.tokenLengths, typeStart, state.token);
          }
          if (state.tokens.kinds[state.token] === SyntaxKind.EqualsToken) {
            state.token++;
            parseBinary(state, 1, true);
          }
          if (state.tokens.kinds[state.token] === SyntaxKind.CommaToken) state.token++;
          else break;
        }
        if (state.tokens.kinds[state.token] !== SyntaxKind.CloseParenToken)
          throw new SyntaxError(`expected ')' after arrow parameters at byte ${state.tokens.starts[state.token]} (opening ${start}, token ${state.tokens.kinds[state.token]}, previous ${state.tokens.kinds[state.token - 1]})`);
        state.token++;
        if (state.tokens.kinds[state.token] === SyntaxKind.ColonToken) {
          const returnTypeStart = state.token + 1;
          state.ast.returnTypes[arrow] = parameterTypeKind(state.source, state.tokens, state.tokenLengths, returnTypeStart, arrowToken);
          state.token = arrowToken;
        }
        if (state.tokens.kinds[state.token] !== SyntaxKind.EqualsGreaterThanToken)
          throw new SyntaxError(`expected '=>' after arrow parameters at byte ${state.tokens.starts[state.token]}`);
        state.token++;
        let body: number;
        if (state.tokens.kinds[state.token] === SyntaxKind.OpenBraceToken) body = parseBlock(state, arrow);
        else {
          body = parseBinary(state, 1, true);
          attachChild(state.ast, arrow, body);
        }
        setNodeLength(state.ast, arrow, state.ast.starts[body] + nodeLength(state.ast, body) - start);
        return arrow;
      }
      const start = state.tokens.starts[state.token++];
      let expression = parseBinary(state, 1, true);
      if (state.tokens.kinds[state.token] === SyntaxKind.CommaToken) {
        const sequence = appendNode(state.ast, SyntaxKind.CommaListExpression, -1, state.ast.starts[expression], 0);
        attachChild(state.ast, sequence, expression);
        while (state.tokens.kinds[state.token] === SyntaxKind.CommaToken) {
          state.token++;
          if (state.tokens.kinds[state.token] === SyntaxKind.CloseParenToken)
            throw new SyntaxError(`expected expression after ',' at byte ${state.tokens.starts[state.token]}`);
          attachChild(state.ast, sequence, parseBinary(state, 1, true));
        }
        const last = lastChild(state.ast, sequence);
        setNodeLength(state.ast, sequence, state.ast.starts[last] + nodeLength(state.ast, last) - state.ast.starts[expression]);
        expression = sequence;
      }
      if (state.tokens.kinds[state.token] !== SyntaxKind.CloseParenToken)
        throw new SyntaxError(`expected ')' at byte ${state.tokens.starts[state.token]}`);
      const end = state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token++);
      const grouped = appendNode(state.ast, SyntaxKind.ParenthesizedExpression, -1, start, end - start);
      attachChild(state.ast, grouped, expression);
      return parseSuffix(state, grouped);
    }
    const isAwait = state.tokens.kinds[state.token] === SyntaxKind.AwaitKeyword;
    const isTypeOf = state.tokens.kinds[state.token] === SyntaxKind.TypeOfKeyword;
    const isDelete = state.tokens.kinds[state.token] === SyntaxKind.DeleteKeyword;
    const isNew = state.tokens.kinds[state.token] === SyntaxKind.NewKeyword;
    const isPrefix = state.tokens.kinds[state.token] === SyntaxKind.ExclamationToken || state.tokens.kinds[state.token] === SyntaxKind.PlusToken ||
      state.tokens.kinds[state.token] === SyntaxKind.MinusToken || state.tokens.kinds[state.token] === SyntaxKind.PlusPlusToken ||
      state.tokens.kinds[state.token] === SyntaxKind.MinusMinusToken || state.tokens.kinds[state.token] === SyntaxKind.TildeToken;
    if (isNew) {
      const start = state.tokens.starts[state.token++];
      const callee = parseAtom(state, false);
      let target = callee;
      if (state.tokens.kinds[state.token] === SyntaxKind.LessThanToken) {
        let angle = 0;
        while (true) {
          const kind = state.tokens.kinds[state.token];
          if (kind === SyntaxKind.LessThanToken) angle++;
          else if (kind === SyntaxKind.GreaterThanToken) angle--;
          else if (kind === SyntaxKind.GreaterThanGreaterThanToken) angle -= 2;
          else if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) angle -= 3;
          if (kind === SyntaxKind.EndOfFileToken)
            throw new SyntaxError(`expected '>' in constructor type arguments at byte ${state.tokens.starts[state.token]}`);
          state.token++;
          if (angle <= 0) break;
        }
        if (angle < 0)
          throw new SyntaxError(`unexpected '>' in constructor type arguments at byte ${state.tokens.starts[state.token - 1]}`);
      }
      if (state.tokens.kinds[state.token] === SyntaxKind.OpenParenToken) {
        const call = appendNode(state.ast, SyntaxKind.CallExpression, -1, state.ast.starts[callee], 0);
        attachChild(state.ast, call, callee);
        state.token++;
        while (state.tokens.kinds[state.token] !== SyntaxKind.CloseParenToken) {
          if (state.tokens.kinds[state.token] === SyntaxKind.DotDotDotToken) {
            const spreadStart = state.tokens.starts[state.token++];
            const spread = appendNode(state.ast, SyntaxKind.SpreadElement, call, spreadStart, 0);
            const value = parseBinary(state, 1, true);
            attachChild(state.ast, spread, value);
            setNodeLength(state.ast, spread, state.ast.starts[value] + nodeLength(state.ast, value) - spreadStart);
          } else attachChild(state.ast, call, parseBinary(state, 1, true));
          if (state.tokens.kinds[state.token] === SyntaxKind.CommaToken) state.token++;
          else break;
        }
        if (state.tokens.kinds[state.token] !== SyntaxKind.CloseParenToken)
          throw new SyntaxError(`expected ')' at byte ${state.tokens.starts[state.token]}`);
        const end = state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token++);
        setNodeLength(state.ast, call, end - state.ast.starts[call]);
        target = call;
      }
      const end = state.ast.starts[target] + nodeLength(state.ast, target);
      const expression = appendNode(state.ast, SyntaxKind.NewExpression, -1, start, end - start);
      setNodeOperatorKind(state.ast, expression, SyntaxKind.NewKeyword);
      attachChild(state.ast, expression, target);
      return parseSuffix(state, expression);
    }
    if (isAwait || isTypeOf || isPrefix || isDelete) {
      const operatorKind = state.tokens.kinds[state.token];
      const start = state.tokens.starts[state.token++];
      const operand = parseAtom(state);
      const end = state.ast.starts[operand] + nodeLength(state.ast, operand);
      const unary = appendNode(state.ast,
        isDelete ? SyntaxKind.DeleteExpression : isAwait ? SyntaxKind.AwaitExpression :
          isTypeOf ? SyntaxKind.TypeOfExpression : SyntaxKind.PrefixUnaryExpression,
        -1, start, end - start);
      setNodeOperatorKind(state.ast, unary, operatorKind);
      attachChild(state.ast, unary, operand);
      return unary;
    }
    const kind = state.tokens.kinds[state.token];
    if (kind !== SyntaxKind.NumericLiteral && kind !== SyntaxKind.BigIntLiteral && kind !== SyntaxKind.StringLiteral &&
        kind !== SyntaxKind.RegularExpressionLiteral &&
        kind !== SyntaxKind.NoSubstitutionTemplateLiteral && kind !== SyntaxKind.TemplateHead &&
        kind !== SyntaxKind.Identifier && kind !== SyntaxKind.TypeKeyword &&
        kind !== SyntaxKind.FromKeyword && kind !== SyntaxKind.OfKeyword && kind !== SyntaxKind.TrueKeyword &&
        kind !== SyntaxKind.FalseKeyword && kind !== SyntaxKind.NullKeyword)
      throw new SyntaxError(`expected literal or identifier at byte ${state.tokens.starts[state.token]}`);
    let node: number;
    if ((kind === SyntaxKind.NoSubstitutionTemplateLiteral || kind === SyntaxKind.TemplateHead) && tokenByte(state.source, state.tokens, state.token, 0) === 0x60) {
      const start = state.tokens.starts[state.token];
      const length = tokenLength(state.tokens, state.tokenLengths, state.token);
      const marker = findTemplateMarker(state, start + length, start + 1);
      node = marker === -1
        ? appendNode(state.ast, SyntaxKind.NoSubstitutionTemplateLiteral, -1, start, length)
        : parseTemplateExpression(state, start, length, marker);
    } else {
      const nodeKind = kind === SyntaxKind.TypeKeyword ? SyntaxKind.Identifier : kind;
      node = appendNode(state.ast, nodeKind, -1, state.tokens.starts[state.token], tokenLength(state.tokens, state.tokenLengths, state.token));
    }
    state.token++;
    if (kind === SyntaxKind.Identifier && state.tokens.kinds[state.token] === SyntaxKind.EqualsGreaterThanToken) {
      const start = state.ast.starts[node];
      const arrow = appendNode(state.ast, SyntaxKind.ArrowFunction, -1, start, 0);
      const parameter = appendNode(state.ast, SyntaxKind.Parameter, arrow, start, nodeLength(state.ast, node));
      attachChild(state.ast, parameter, node);
      state.token++;
      let body: number;
      if (state.tokens.kinds[state.token] === SyntaxKind.OpenBraceToken) body = parseBlock(state, arrow);
      else {
        body = parseBinary(state, 1, true);
        attachChild(state.ast, arrow, body);
      }
      setNodeLength(state.ast, arrow, state.ast.starts[body] + nodeLength(state.ast, body) - start);
      return arrow;
    }
    return allowSuffix ? parseSuffix(state, node) : node;
  }

function parseBindingPattern(state: ParserState, parent: number) : number {
    const open = state.tokens.kinds[state.token];
    if (open !== SyntaxKind.OpenBraceToken && open !== SyntaxKind.OpenBracketToken)
      throw new SyntaxError(`expected binding pattern at byte ${state.tokens.starts[state.token]}`);
    const close = open === SyntaxKind.OpenBraceToken ? SyntaxKind.CloseBraceToken : SyntaxKind.CloseBracketToken;
    const patternStart = state.tokens.starts[state.token++];
    const kind = open === SyntaxKind.OpenBraceToken ? SyntaxKind.ObjectBindingPattern : SyntaxKind.ArrayBindingPattern;
    const pattern = appendNode(state.ast, kind, parent, patternStart, 0);
    while (state.tokens.kinds[state.token] !== close && state.tokens.kinds[state.token] !== SyntaxKind.EndOfFileToken) {
      if (open === SyntaxKind.OpenBracketToken && state.tokens.kinds[state.token] === SyntaxKind.CommaToken) {
        appendNode(state.ast, SyntaxKind.OmittedExpression, pattern, state.tokens.starts[state.token], 0);
        state.token++;
        continue;
      }
      const elementStart = state.tokens.starts[state.token];
      const binding = appendNode(state.ast, SyntaxKind.BindingElement, pattern, elementStart, 0);
      if (state.tokens.kinds[state.token] === SyntaxKind.DotDotDotToken) state.token++;
      if (open === SyntaxKind.OpenBraceToken) {
        if (!isIdentifierName(state.tokens.kinds[state.token]))
          throw new SyntaxError(`expected property name in binding pattern at byte ${state.tokens.starts[state.token]}`);
        const propertyStart = state.tokens.starts[state.token];
        const propertyLength = tokenLength(state.tokens, state.tokenLengths, state.token);
        state.token++;
        if (state.tokens.kinds[state.token] === SyntaxKind.ColonToken) {
          setNodeOperatorKind(state.ast, binding, SyntaxKind.ColonToken);
          appendNode(state.ast, SyntaxKind.Identifier, binding, propertyStart, propertyLength);
          state.token++;
          if (state.tokens.kinds[state.token] === SyntaxKind.OpenBraceToken || state.tokens.kinds[state.token] === SyntaxKind.OpenBracketToken)
            parseBindingPattern(state, binding);
          else {
            if (!isIdentifierName(state.tokens.kinds[state.token]))
              throw new SyntaxError(`expected binding name at byte ${state.tokens.starts[state.token]}`);
            appendNode(state.ast, SyntaxKind.Identifier, binding, state.tokens.starts[state.token], tokenLength(state.tokens, state.tokenLengths, state.token));
            state.token++;
          }
        } else {
          appendNode(state.ast, SyntaxKind.Identifier, binding, propertyStart, propertyLength);
        }
      } else if (state.tokens.kinds[state.token] === SyntaxKind.OpenBraceToken || state.tokens.kinds[state.token] === SyntaxKind.OpenBracketToken) {
        parseBindingPattern(state, binding);
      } else {
        if (!isIdentifierName(state.tokens.kinds[state.token]))
          throw new SyntaxError(`expected binding name at byte ${state.tokens.starts[state.token]}`);
        appendNode(state.ast, SyntaxKind.Identifier, binding, state.tokens.starts[state.token], tokenLength(state.tokens, state.tokenLengths, state.token));
        state.token++;
      }
      setNodeLength(state.ast, binding,
        state.tokens.starts[state.token - 1] + tokenLength(state.tokens, state.tokenLengths, state.token - 1) - elementStart);
      if (state.tokens.kinds[state.token] === SyntaxKind.CommaToken) {
        state.token++;
        continue;
      }
      if (state.tokens.kinds[state.token] !== close)
        throw new SyntaxError(`expected ',' in binding pattern at byte ${state.tokens.starts[state.token]}`);
    }
    if (state.tokens.kinds[state.token] !== close)
      throw new SyntaxError(`unterminated binding pattern at byte ${patternStart}`);
    const end = state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token++);
    setNodeLength(state.ast, pattern, end - patternStart);
    return pattern;
  }

function parseSuffix(state: ParserState, initial: number) : number {
    let expression = initial;
    while (true) {
      if (state.tokens.kinds[state.token] === SyntaxKind.QuestionDotToken) {
        const operatorKind = state.tokens.kinds[state.token++];
        if (state.tokens.kinds[state.token] === SyntaxKind.OpenBracketToken) {
          state.token++;
          const index = state.tokens.kinds[state.token] === SyntaxKind.CloseBracketToken ? -1 : parseBinary(state, 1, true);
          if (state.tokens.kinds[state.token] !== SyntaxKind.CloseBracketToken)
            throw new SyntaxError(`expected ']' after optional element access at byte ${state.tokens.starts[state.token]}`);
          const end = state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token);
          const access = appendNode(state.ast, SyntaxKind.ElementAccessExpression, -1,
            state.ast.starts[expression], end - state.ast.starts[expression]);
          addAstFlags(state.ast, access, AST_FLAG_OPTIONAL_ACCESS);
          attachChild(state.ast, access, expression);
          if (index !== -1) attachChild(state.ast, access, index);
          expression = access;
          state.token++;
          continue;
        }
        if (!isIdentifierName(state.tokens.kinds[state.token])) {
          const propertyStart = state.tokens.starts[state.token];
          const operatorStart = state.tokens.starts[state.token - 1];
          const propertyByte = propertyStart < state.source.length ? state.source.getUint8(propertyStart) : 0;
          const operatorByte = operatorStart < state.source.length ? state.source.getUint8(operatorStart) : 0;
          throw new SyntaxError(
            `expected property name after '?.' at byte ${propertyStart} (operator byte ${operatorStart}: 0x${operatorByte.toString(16)}, next byte: 0x${propertyByte.toString(16)}, token kind: ${state.tokens.kinds[state.token]})`,
          );
        }
        const property = appendNode(state.ast, SyntaxKind.Identifier, -1, state.tokens.starts[state.token], tokenLength(state.tokens, state.tokenLengths, state.token));
        const start = state.ast.starts[expression];
        const end = state.ast.starts[property] + nodeLength(state.ast, property);
        const access = appendNode(state.ast, SyntaxKind.PropertyAccessExpression, -1, start, end - start);
        addAstFlags(state.ast, access, AST_FLAG_OPTIONAL_ACCESS);
        setNodeOperatorKind(state.ast, access, operatorKind);
        attachChild(state.ast, access, expression);
        attachChild(state.ast, access, property);
        expression = access;
        state.token++;
        continue;
      }
      if (state.tokens.kinds[state.token] === SyntaxKind.DotToken) {
        const operatorKind = state.tokens.kinds[state.token++];
        if (!isIdentifierName(state.tokens.kinds[state.token]))
          throw new SyntaxError(`expected property name at byte ${state.tokens.starts[state.token]}`);
        const property = appendNode(state.ast, SyntaxKind.Identifier, -1, state.tokens.starts[state.token], tokenLength(state.tokens, state.tokenLengths, state.token));
        const start = state.ast.starts[expression];
        const end = state.ast.starts[property] + nodeLength(state.ast, property);
        const access = appendNode(state.ast, SyntaxKind.PropertyAccessExpression, -1, start, end - start);
        setNodeOperatorKind(state.ast, access, operatorKind);
        attachChild(state.ast, access, expression);
        attachChild(state.ast, access, property);
        expression = access;
        state.token++;
        continue;
      }
      if (state.tokens.kinds[state.token] === SyntaxKind.OpenBracketToken) {
        state.token++;
        const index = state.tokens.kinds[state.token] === SyntaxKind.CloseBracketToken ? -1 : parseBinary(state, 1, true);
        if (state.tokens.kinds[state.token] !== SyntaxKind.CloseBracketToken)
          throw new SyntaxError(`expected ']' at byte ${state.tokens.starts[state.token]}`);
        const end = state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token);
        const access = appendNode(state.ast, SyntaxKind.ElementAccessExpression, -1, state.ast.starts[expression], end - state.ast.starts[expression]);
        attachChild(state.ast, access, expression);
        if (index !== -1) attachChild(state.ast, access, index);
        expression = access;
        state.token++;
        continue;
      }
      if (state.tokens.kinds[state.token] === SyntaxKind.OpenParenToken) {
        const call = appendNode(state.ast, SyntaxKind.CallExpression, -1, state.ast.starts[expression], 0);
        attachChild(state.ast, call, expression);
        state.token++;
        while (state.tokens.kinds[state.token] !== SyntaxKind.CloseParenToken) {
          if (state.tokens.kinds[state.token] === SyntaxKind.DotDotDotToken) {
            const spreadStart = state.tokens.starts[state.token++];
            const spread = appendNode(state.ast, SyntaxKind.SpreadElement, call, spreadStart, 0);
            const value = parseBinary(state, 1, true);
            attachChild(state.ast, spread, value);
            setNodeLength(state.ast, spread, state.ast.starts[value] + nodeLength(state.ast, value) - spreadStart);
          } else attachChild(state.ast, call, parseBinary(state, 1, true));
          if (state.tokens.kinds[state.token] === SyntaxKind.CommaToken) {
            state.token++;
            if (state.tokens.kinds[state.token] === SyntaxKind.CloseParenToken) break;
          } else break;
        }
        if (state.tokens.kinds[state.token] !== SyntaxKind.CloseParenToken)
          throw new SyntaxError(`expected ')' at byte ${state.tokens.starts[state.token]}`);
        const end = state.tokens.starts[state.token] + tokenLength(state.tokens, state.tokenLengths, state.token);
        setNodeLength(state.ast, call, end - state.ast.starts[call]);
        expression = call;
        state.token++;
        continue;
      }
      if ((state.tokens.kinds[state.token] === SyntaxKind.PlusPlusToken || state.tokens.kinds[state.token] === SyntaxKind.MinusMinusToken)) {
        const operator = state.token++;
        const end = state.tokens.starts[operator] + tokenLength(state.tokens, state.tokenLengths, operator);
        const update = appendNode(state.ast, SyntaxKind.PostfixUnaryExpression, -1, state.ast.starts[expression], end - state.ast.starts[expression]);
        setNodeOperatorKind(state.ast, update, state.tokens.kinds[operator]);
        attachChild(state.ast, update, expression);
        expression = update;
        continue;
      }
      if (state.tokens.kinds[state.token] === SyntaxKind.ExclamationToken) {
        const operator = state.token++;
        const end = state.tokens.starts[operator] + tokenLength(state.tokens, state.tokenLengths, operator);
        const nonNull = appendNode(state.ast, SyntaxKind.NonNullExpression, -1, state.ast.starts[expression], end - state.ast.starts[expression]);
        setNodeOperatorKind(state.ast, nonNull, state.tokens.kinds[operator]);
        attachChild(state.ast, nonNull, expression);
        expression = nonNull;
        continue;
      }
      if (state.tokens.kinds[state.token] === SyntaxKind.AsKeyword ||
          state.tokens.kinds[state.token] === SyntaxKind.SatisfiesKeyword) {
        state.token++;
        const typeStart = state.token;
        let angle = 0, square = 0, brace = 0, paren = 0;
        while (state.tokens.kinds[state.token] !== SyntaxKind.EndOfFileToken) {
          const kind = state.tokens.kinds[state.token];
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
          state.token++;
        }
        if (state.token === typeStart)
          throw new SyntaxError(`expected type after 'as' at byte ${state.tokens.starts[state.token]}`);
        setNodeLength(state.ast, expression,
          state.tokens.starts[state.token - 1] + tokenLength(state.tokens, state.tokenLengths, state.token - 1) - state.ast.starts[expression]);
        continue;
      }
      return expression;
    }
  }

function copyExpression(state: ParserState, expressionStart: number, sourceTable: AstTable, sourceNode: number, parent: number) : number {
        const copy = appendNode(
          state.ast,
          sourceTable.kinds[sourceNode],
          parent,
          expressionStart + sourceTable.starts[sourceNode],
          nodeLength(sourceTable, sourceNode),
          false,
        );
        state.ast.operatorKinds[copy] = sourceTable.operatorKinds[sourceNode];
        state.ast.numericValues[copy] = sourceTable.numericValues[sourceNode];
        state.ast.numericLiteralSafeIntegers[copy] = sourceTable.numericLiteralSafeIntegers[sourceNode];
        state.ast.nameIds[copy] = sourceTable.nameIds[sourceNode];
        state.ast.literalValid[copy] = sourceTable.literalValid[sourceNode];
        state.ast.flags[copy] = sourceTable.flags[sourceNode];
        for (let child = sourceTable.firstChildren[sourceNode]; child !== -1; child = sourceTable.nextSiblings[child])
          attachChild(state.ast, copy, copyExpression(state, expressionStart, sourceTable, child, copy));
        return copy;
      }

function parseTemplateExpression(state: ParserState, start: number, length: number, firstMarker: number) : number {
    const end = start + length;
    const template = appendNode(state.ast, SyntaxKind.TemplateExpression, -1, start, length);
    const head = appendNode(state.ast, SyntaxKind.TemplateHead, template, start, firstMarker + 2 - start);
    attachChild(state.ast, template, head);
    let expressionStart = firstMarker + 2;

    while (true) {
      let braceDepth = 0;
      let quote = 0;
      let close = -1;
      for (let position = expressionStart; position < end - 1; position++) {
        const byte = state.source.getUint8(position);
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

      const nextMarker = findTemplateMarker(state, end - 1, close + 1);
      const tailEnd = nextMarker === -1 ? end : nextMarker + 2;
      const span = appendNode(state.ast, SyntaxKind.TemplateSpan, template, expressionStart, tailEnd - expressionStart);
      const expressionBytes = new Bytes();
      for (let position = expressionStart; position < close; position++)
        expressionBytes.push(state.source.getUint8(position));
      const embedded = parse(expressionBytes);
      const statement = embedded.firstChildren[0];
      const expression = statement === -1 ? -1 : embedded.firstChildren[statement];
      if (expression === -1)
        throw new SyntaxError(`expected an expression in template at byte ${expressionStart}`);

                                                                                                     
                                
              
                                        
                 
                                                           
                                              
          
                                                                        
                                                                        
                                                            
                                                                      
                                                        
                                                                                                                      
                                                                           
                    
        

      attachChild(state.ast, span, copyExpression(state, expressionStart, embedded, expression, span));
      const tailKind = nextMarker === -1 ? SyntaxKind.TemplateTail : SyntaxKind.TemplateMiddle;
      const tail = appendNode(state.ast, tailKind, span, close, tailEnd - close);
      attachChild(state.ast, span, tail);
      attachChild(state.ast, template, span);
      if (nextMarker === -1) return template;
      expressionStart = nextMarker + 2;
    }
  }

function findTemplateMarker(state: ParserState, end: number, from: number) : number {
    for (let position = from; position < end - 2; position++) {
      if (state.source.getUint8(position) === 0x5c) {
        position++;
        continue;
      }
      if (state.source.getUint8(position) === 0x24 && state.source.getUint8(position + 1) === 0x7b) return position;
    }
    return -1;
  }

export function parse(source: Bytes): AstTable {
  const lexical = lex(source);
  const tokens = lexical.tokens;
  const tokenLengths = lexical.tokenLengths;
  const ast = createAstTable(source);
  const root = appendNode(ast, SyntaxKind.SourceFile, -1, 0, source.length);
  const state: ParserState = { source, tokens, tokenLengths, ast, root, token: 0 };

                                                                     
                                                               
                                               
                   
                 
       
                                                                                                        
     
              
    

                                                                                                   
                               
                                                                                       
                                                                                                    
                                     
                                          

                  
                         
                    
                     
                                                                            
                                               
                          
                                        
                                             
                   
         
                            
                     
                                                                     
                       
                                   
                       
                                   
                                 
                             
                  
           
                       
         
       
                       
                                                                                                

                                                                
                                                               
                                                                                                                  
                                          
                                                                        
                                                        
                                              
                                                  
                                                                                   
                            
                                                                                               

                                                                                                     
                                
              
                                        
                 
                                                           
                                              
          
                                                                        
                                                                        
                                                            
                                                                      
                                                        
                                                                                                                      
                                                                           
                    
        

                                                                         
                                                                                               
                                                                           
                                   
                                       
                                             
                                       
     
    

                                                    
                             
                  
                                                                
                                                   
                                                                  
                  
                                                                                                         
                                                                   
                                                                                                                
                                                                                      
                                                                                
                                                                  
                                                             
                                               
                                                            
                              
                  
                   
         
                                                     
                                                     
                                                         
                                                                                                  
                                                                                                  
                                
                                                                                                                                                                                                                         
            
         
                                                                                                                                    
                                             
                                                                     
                                                                                                    
                                                           
                                                       
                                             
                                           
                            
                
                 
       
                                                        
                                                   
                                                   
                                                                                          
                                                                                                                                    
                                             
                                                                     
                                                                                                    
                                                       
                                             
                                           
                            
                
                 
       
                                                                
                
                                                                                                       
                                                                 
                                                                                
                                                                                    
                                                                                                                                     
                                             
                                                          
                            
                
                 
       
                                                              
                                                                                               
                                           
                
                                                                    
                                                                  
                                                       
                                                                                           
                                               
                                            
                                                                                                 
                                                              
                                                              
                    
                                                                          
                       
         
                                                               
                                                                                
                                                                                    
                                                         
                          
                
                 
       
                                                                                                                     
                                 
                                                                                          
                                                                                                                                    
                                                                 
                                             
                            
                 
       
                                                                
                                 
                                                                                          
                                                                                                                                
                                                                  
                                              
                             
                 
       
                                                         
                                                                
                
                                
                                                        
                                                                   
                                           
                                                                          
                                                                                                                      
                                                                                             
                                                                                     
                                                                                                  
                                                                                               
                                                         
                                                                              
                                                                                             
                                                                                                        
                                                                  
                                                                                 
                                                               
                                                                             
                                                               
                                                                             
                  
         
                                
                                                                                            
                                      
                                                                                                            
                 
       
                        
     
    

                                                           
                                     
                                                                                   
                                                                                        
                                                                                                                 
                                                
                                                                                                                       
                                                                   
                                                                                                
                                                                                                  
                                                                                        
                
                 
       
                                                
                                                                                           
                                                                     
                                               
                                                   
                                                                                                             
                                                   
                                                                        
                
                                                            
                                                                                         
                  
                                                                                                                       
                                         
                
                                                       
                                                                                             
                                                                                                                            
                    
           
                
                                                                                         
         
                                                                                                                            
                                     
              
                                                   
                                                                                         
                                                                                                                        
                
       
                                 
                                                                                                
                                                          
                
                 
       
                                        
                                                                                                 
     
                                      
                                                                                    
                                                                                  
                                                    
                   
    

                                   
                                                              
                                           
                                                                                       

                                                                    
                                                                         
                                                                        
                                                                              
                                                            
                                                                                          
                  
                   
         
                                                                
                                                     
                                                                                            
                                                  
                                               
                                                                                                         
                
                                                          
         
                                                            
                  
                                                                          
                
                
         
       

                                                               
                                                                              
                                                                                    
                                               
                                  
     

                                                            
                                           
                                                                                        

                                                                  
                                                                
                                                     
                                                                                               
                                             
                                          
                                                                                               
                
                                                   
                                                                                             
                                                         
                                                                                                   
                                                     
                                                                      
                                                                                   
                                                                                 
                                      
                
                                                                                                    
                    
                          
              
            
                         
                                                                                                   
                                                     
                                                 
                  
                               
                    
                                               
                                              
                                                                                                     
                                
                               
                          
                                                                                  
                                                                                        
                      
                                          
                                                                    
                                                                                                        
             
                                                                
                      
                                                                         
                                                                             
             
                                                                  
                                                                                                   
                               
                          
                                                                                  
                                                                                        
                      
                                          
                                                                    
                                                                                                  
             
                                        
                                                                                                       
                  
                                                     
           
         

                                                            
                  
                                                                        
                
                
         
       

                                                             
                                                                              
                                                                                    
                                               
                                  
     

                                                            
                    
                       
                                                                                 
                                                                           
                                                                                           
                              
                
         
       
                                         
                                                                                           
                                                                   
                                                                    
                                        
                
         
       
                                   
                                                      
                                                               
                                                        
                     
                                                  
                                                
                                                                          
                                                                  
                                                                                       
                                                                                            
                                               
                    
             
           
                                                         
                                                                              
                                                                                             
                                                                                                        
                                                                  
                                                                                 
                                                               
                                                                             
                                                               
                                                                             
                       
         
       
                                                                                             
                                             
                                                                              
                                                                    
                                                     
                                                                                              
                                                      
                                                                                            
                                                                                              
                                                      
                  
                                                                        
                                                              
                    
                                    
                                                            
                                                                       
                                               
                                                                              
                                                                                           
                                                            
                                                             
                                                                                  
                                                                                             
                                                                                                        
                                                                      
                                                                                     
                                                                   
                                                                                 
                                                                   
                                                                                 
                      
             
                                                                                                               
           
                                                               
                    
                                 
           
                                                                     
                     
         
                                                               
                                                                                                                                                                                             
                
                                                            
                                            
                                                                                                                
                             
         
                                                                      
                                                                                                        
                
                         
                                                                                        
              
                                      
                                        
         
                                                                                    
                     
       
                                           
                                            
                                                          
                                                                                                        
                                               
                                                               
                  
                                                                 
                                                                                                   
                                                           
         
                                              
                                                                                                        
                              
       
                                                             
                                                                              
                                                                                    
                                                                                                  
                                            
                                  
     
                                                                    
                                                                      
                                                                      
                                                                
                                                                                                                           
                                                                                                          
                                                                                                          
                
                                           
                                 
                          
                                                             
                      
                      
                                           
                                                         
                                                                 
                                                                               
                                                                                          
                                                 
                                                                                                                
                  
                                
         
                      
                                                                                                                    
       
                                                              
                                                                                           
                                       
                
                                                                    
                                                                  
                                                       
                                                                                           
                                               
                                            
                                                                                                 
                                                              
                                                                     
                     
         
                                                               
                                                                                
                                                                                      
                                                         
                      
       
                                                               
                                                                                           
                                                                  
                                           
                        
     
                                                      
                                               
                                           
                                  
                                                                 
                                   
                                                                                       
                                                                                    
                                
                                                    
                                       
                   
     
                                     
                                                                                  
                                                       
                                                                                                
                                                                            
                                                                                                              
                                                                            
                                                                                              
                     
                                                                                                                                                  
                                         
                                                              
                                                                   
                          
                                                                                      
                                                         
            
                                                                                      
                                                                                                           
     
            
                                                                                                      
                                     
                                                                            
                                                                                                   
                                        
              
                       
                                                                                      
            
                                    
                                      
       
                                                                                  
                   
     
                             
    

                                                                      
                           
                  
                                                                             
                                                   
                                                 
                                                          
                                                                                                          
                
                                                  
                                                                       
                                                                                 
                                                    
                                                            
                                            
                                                
                                                 
                           
                 
       
                                                                                
                                                         
                                            
                                               
              
                                                            
                                                                                                                                            
                                     
                                                             
                                                                     
                                
                                                         
                                         
                                          
                                                              
                                                           
                                                       
                                                          
                        
     
    

                                             
                                       
                                                                             
            
                                                          
                                                                                     
            
                                           
                                        
                                                           
                                                                                               
            

                                           
                                                                                       
                                                              
                                                                                             
                                                    
                
                    
       
                             
                                    
      

                                 
                                                       
                                                         
              
                                                         
                        
                                      
              
                                 
       
                                                     
     
                                            
    

                                                
                                         
                                                                              
                                                          
                                                                                        
            
                                           
                                      
                                                           
                                                                                                  
            
                         
                                      
                                                                               
    

                                              
                                         
                                                                            
                                                          
                                                                                      
            

                                                                                 
                                                                          
                                                                                                       
                                                  
                       
                         
                             
                                                                               
              
                               
                                                      
                                                                                           
                                                                                                        
                                                                
                                                    
                                                                                                      
                                                                      
                                                     
                                                                                                             
                                                 
                                                                                            
                                                                                                               
                  
                                                                     
                     
         
                                                                 
                                                                                                     
                                                                                      
                                                        
              
                                                   
                                                                                               
                                                                                                                            
                
       
            
                                                                                             
                                                          
                                                         
     
                                                                               
                                                        
                                                                   
                                                                                        
                                                                                                                                
                                                                                                       
              
                                            
                                       
                                                             
                                                                                                         
              
                          
                                                              
                                       
                                                             
                                                                     
                                               
                                                                                                                           
                                                    
                
              
                             
                                          
                                                           
       
                                                
             
     
                              
                          
                                                           
                                                                                                    
                
                                                 
                                                   
                                                              
                                                                                                       
                                                                                                                          
                                                                                                                          
                
              
                                                              
                                                                                                       
                                                                                                                          
                
       
     
                                                            
                                                                                   
            
                                                   
     
                                                          
                                                                                                 
            
                                                             
                                                                                   
            
                                         
                                                          
                                                                                                   
                                          
                                                               
                  
                                                                 
                                                                                                                    
                                                           
         
                                              
                                                                                                   
                                         
                                           
     
                                                           
                                                                                              
            

                                                            
                                     
                                                                                   
                                                                   
                                             
                                                                                                                         
                                                                                 
              
                                                                                                               
                                                                                                           
                                                                                                         
                                                                                                              
                           
                                        
                                                                                 
            
                                             
                                                                                       
                                              
                                         
                                                            
                                                                                              
                                                                                  
                                                
                                            
              
     
    

                                                 
                                                   
                                                         
              
                                                                                                                            
                                                                    
                                                                     
             
     
                                                                                        
                                                                                                                                                                  
                                                                                                                        
                                                                   
                                                                                                    
                                                             
                                                                                           
      
                                                        
                                                           
                                                                                               
              
      

                                               
                                                           
                                                                                                                             
              
            
                                                  
                                                  
                                                                                     
                                                                                                                              
                                                                                                       
                                                                   
       

                                                              
                
                                                               
                                                                                          
                                                                    
                                                     
                                                                                            
                                                     
                                                                                       
                  
                                             
                                           
                                                             
                    
                                                       
                                                                                             
                                              
                                                                             
                    
           
                                                                                                               
                                                                     
                     
         
                               
                                                                    
                                                    
                                                         
                                                                                                     
                
                                                   
                                                                                                  
                                                
                                                                               
                
                                                                                                                        
                                                                                           
       

                                                         
                                                                                           
              
                                                           
                                                                                        
                                                                                                                             
              
     

                                                                   
                                                                                                                     
    

                                              
                                         
                                                                                 
                                                          
                                                                                        
                          
                           
                                                          
                        
                                                
                                                                                       
                                                              
                
                                                   
                                                                                          
                                                                                                                       
                
                                                               
                                                                                                    
                
       
                                                            
                                                                                      
                                       
                                                                                          
     
                                                            
                        
              
                                                            
                                                                                        
                            
     
                                                                                                                        
                                                                                        
                                               
    

                                                
                                         
                                                                                   
                                            
                                            
                                                            
                                                                                                             
              
                                                                   
                                                                                                           
                                                                                                  
            
                                                                                        
     
    

                                                
                                         
                                                                                   
                                                                            
                                                
                                                                
                                                                                              
                                                            
                                                                                                             
              
                                                                   
                                                             
                                                                 
                                                        
            
                                                                                        
     
    

                                                 
                                         
                                                                                    
                                                          
                                                                                         
            
                                            
                                            
                                                           
                                                                                                    
            
                                                          
                                                                                                    
            

                           
                                                                
                                                            
                                                                                                   
                                               
                         
                                                           
                                                                                   
                
                                                          
                                                                                            
                                                    
                                                 
                                                          
                                                                                                      
                
                                                                     
                       
                                                                                   
                          
                                                                                      
                
                                                          
                                                                                              
                
              
                                                                                                        
       

                                                              
                                                              
                                                               
                                                              
                                                                                                     
                               
       
                                                                                          
                                                    
     

                                                                                
                                               
            
    

                                                 
                                         
                                                                                    
                                                                            
                                                                             
                                                           
                                                          
                                                             
                       
                                                              
                                                                                                               
                
              
                                                          
       
             
     

                                            
                                            
                                                                               
                                                            
                                                                                                             
              
                                                                                                                         
                                                                    
                                                           
            
                                                                                         
     
    

                                                                               
                                       
                         
                                                           
                                                                                         
            
                                                                                          
                                               
                                                                                      
                                                                                                                        
            
                                                           
                    
                    
                                         
                                                       
                                                               
                                                                             
                                                                                        
                                               
                                                                                                            
                
                              
       
                    
                                                                                                                
     
                                                          
                                                                                                
            
                                                 
                                                      
                                                                 
                                         
                                                                                                      
                                                       
                                                                            
                                                                              
                                         
                                                                                         
                                         
                                                                
                                                                               
                                                             
                                                                           
                                                             
                                                                           
                
       
      
                                                                
                                                 
                                                                                         
                                                                                                                                            
              
                                                                    
                                                          
                
                                
                                                                                              
                                                                                                          
       
                                                           
                
                                                                           
                                                                      
                                                                    
       
                                                                 
                 
     
                                                           
                                                                                                      
            
                                                        
              
                                    
                                                              
                      
                      
                                           
                                                          
                                                                
                  
                                 
                                                                
                                                                                      
         
       
                                                                       
                                                                                                             
     
                                                            
                                     
                                                                                 
              
             
     
                                         
                                                                                      
    

                                                  
                                       
                                                          
                                                             
                                                                      
            
                                                                
                                                            
                                                                              
                            
     
                                                                                
                                           
            
                 
    

                                                    
                                         
                                                                                           
                                               
                                                                                        
                                                                                                                        
            

                                                                          
                                                                              
                                                                        
                                                    
                                                           
                    
                                         
                                                       
                                                               
                                                                             
                                                                                        
                                                    
                                                                                              
                
                              
       
     
                                                       
                                                                                          
            
                            
                                                               
                                       
                                                                      
                                                      
                                                                          
                                                                                                    
                                                                                     
                                                                        
                                                                                  
                                       
       
                                                     
                                                      
                                                                                                               
                
                                                                   
                                                                                                              
                   
                                                                              
                                                                                                               
                   
                                                                
                                                       
                                                                                                                
                 
                                                             
                                                     
                               
                
                                                             
                                                     
                                                                                                               
                
       
              
     
                                                                                         
                                                                                     
                                                                   
                               
                                   
                                                                                     
    

                                                           
                                         
                                               
                                                                                   
                                                                                       
                                                                                                                        
            

                                                                       
                                         
                                                               
                                                            
                                       
                                                     
                                                                          
                                                                                         
                                                                                                    
                                                           
                                                                         
                                                              
                                                                             
              
     
                                                          
                                                                                   

                  
                  
                                       
                                                      
                                                            
              
                             
                                                            
                                                                          
     
                                   
                                                                                       
    

                                                               
                                         
                                               
                                                                                       
                                                                                           
                                                                                                                        
            
                                         
                                                               
                                                            
                                       
                                                     
                                                                          
                                                                                             
                                                                                                        
                                                           
                                                                         
                                                              
                                                                             
              
     
                                                          
                                                                                       
                  
                  
                                       
                                                      
                                                            
              
                             
                                                            
                                                                              
     
                                   
                                                                                       
    

                                                          
                                         
                                               
                                                                                  
                                                                                      
                                                                                                                        
            
                                                          
                                                                                            
            
                                                                
                                                            
                                                                                                 
                                                                                                       
                                                            
                                                                                           
                                               
                                                                                         
                                             
                                                                                                         
                                                                                                             
              
                                                           
                
                                           
                                        
                                                                                             
              
                                                                                 
       
                                                                 
                                                                    
                               
                                                                                    
                                  
                                                                                                              
     
                                                                                  
                                                 
    

                                          
                        
                                                    
                                                               
                                       
                                                                      
                                                                                                                     
                                                       
                                                                                       
                                                                                 
                                                                                   
                                                                                    
                              
                              
                                                                                    
                                         
                                                     
                                                      
                                                                                                                    
                
                                                                   
                                                                                                                   
                   
                                                                              
                                                                                                                    
                   
                                                                
                                                       
                                                                                                                     
                 
                                                             
                                                     
                                                                                                                    
                
                                                             
                                                     
                                                                                                                    
                
       
              
     
                                                                                     
                                                                                          
    

                                                   
                                         
                                                                                                                                 
                                                                      
                                                                                                     
                                                                                                 
                                                            
                                                                                                             
              
     
    

                                                    
                                                            
                         
             
     
                                                
                                                           
                                         
              
                                                                             
                                                                              
                                                           
                                                                   
                                                                   
                
                                                               
                  
                                                             
                    
                                                       
                                                                                                      
                    
           
                
                  
                                                                      
                                                       
                                                                                                 
                    
                                                               
                      
                                                         
                                                                                                    
                      
             
                                                                       
                       
           
                                                                 
                                                                                                 
                  
         
                                                             
                  
                                                               
                                                                                                           
                  
         
                                                                       
               
       
                                                              
                                                    
                                                   
                                                                                                         
                                                                                                     
                                                                                             
                                                                                                      
                                                                                                                          
                
                                                                                                                      
                                                                       
                                       
                                                                                                    
               
       
                                                             
                                                                                                     
                                                                                                                                                         
                
                                                           
                  
                                                     
                                                                                                    
                                                                                                                                  
                  
         
                                                           
                                                                                             
                
                                                             
                                                                                                    
                                                                                                                               
                
                                                                       
                                                                                                                                  
               
       
                                                              
                                                                                                     
                                                                                                     
                
                                                                    
                                                     
                                                                                            
                                             
                                                                       
                                                                                         
                                                                                
                  
                                                             
                    
                                                       
                                                                                             
                                                    
                                                                                                                    
                    
           
                                                                     
                     
         
                                                               
                                                                                          
                
                                                             
                  
                                                               
                                                                                                      
                                                                                                                                 
                  
         
                                                                       
                                                                                                                                  
               
       
                             
                                                                                          
             
     
                                                          
                                    
             
     
                                                              
                                        
             
     
                                                         
                                   
             
     
                                                         
                                                    
                             
             
     
                                                             
                                       
             
     
                                                                                                                    
                                             
             
     
                                                           
                          
             
     
                                                       
                      
             
     
                                                           
                          
             
     
                                                          
                         
             
     
                                                        
                       
             
     
                                                        
                       
             
     
                                                          
                         
             
     
                                                             
                            
             
     
                                                           
                          
             
     
                                                          
                         
             
     
                                                                                                           
                                                        
                                                  
              
                                                                                                        
                                                              
                                                                                        
                                                                                                 
                                                                                                
                                                                                 
                                        
                    
                                                                                                          
                                                                
                                                                                          
                                                      
                                                                                                            
                                   
                                                                                                                       
                                           
                                                                                                   
                
                                                                               
                                                      
                                                                                       
                  
         
                                                            
                  
                                  
                               
                                
                                                                                                     
         
                                                             
                  
                                                  
                                                    
                                                                                
                                                                 
                                                                                                  
         
                                                                           
                                      
                                                                 
                
       
                                                              
                                                                                                                        
                
                                                                     
                                                               
                                                                     
                                                                     
              
                                                                                                         
       
             
     

                                                                                                 
                                            
                                            
                                                                               
                                                            
                                                                                                                      
              
                                                                                                                                
                                                                    
            
                                                                                             
     
    

  while (state.tokens.kinds[state.token] !== SyntaxKind.EndOfFileToken) {
    parseStatement(state, root);
  }

  return finalizeAstTable(ast);
}

// Read directly from an existing file or mmap buffer without copying its
// bytes into another growable allocation.
export function parseBuffer(buffer: Uint8Array, length = buffer.length): AstTable {
  return parse(new Bytes(buffer, length));
}
