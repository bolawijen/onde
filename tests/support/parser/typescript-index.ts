import * as ts from "../../../lib/typescript.js";
// import { Bytes } from "../../../internal/bytes";
import { Bytes } from "../../../internal/bytes";
import type { AstTable } from "../../../node_modules/ast";
import { AST_FLAG_LOGICAL_AND, AST_FLAG_LOGICAL_OR, AST_FLAG_OPTIONAL_ACCESS, appendNode, createAstTable, finalizeAstTable } from "../../../node_modules/ast";
import { SyntaxKind } from "../../../node_modules/parser/syntax";
import { parseTypeScriptSource, parserKind } from "./typescript";

// Convert upstream TypeScript nodes into the same byte-backed SoA columns used
// by the source parser. The returned table retains no TypeScript node objects.
export function indexTypeScriptSource(fileName: string, text: string): AstTable {
  const sourceFile = parseTypeScriptSource(fileName, text);
  const source = new Bytes(text.length);
  source.writeUtf8(text);
  const ast = createAstTable(source);
  const offsets = new Uint32Array(text.length + 1);
  let byteOffset = 0;
  for (let i = 0; i < text.length; i++) {
    offsets[i] = byteOffset;
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const low = text.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        offsets[i + 1] = byteOffset;
        byteOffset += 4;
        i++;
        offsets[i + 1] = byteOffset;
        continue;
      }
    }
    byteOffset += code < 0x80 ? 1 : code < 0x800 ? 2 : 3;
    offsets[i + 1] = byteOffset;
  }

  const visit = (node: ts.Node, parent: number): number => {
    const start = node.kind === ts.SyntaxKind.SourceFile ? 0 : node.getStart(sourceFile, false);
    const end = node.end;
    const id = appendNode(ast, parserKind(node.kind), parent, offsets[start], offsets[end] - offsets[start]);
    switch (node.kind) {
      case ts.SyntaxKind.BinaryExpression: {
        const operator = parserKind((node as ts.BinaryExpression).operatorToken.kind);
        ast.operatorKinds[id] = operator;
        if (operator === SyntaxKind.AmpersandAmpersandToken)
          ast.flags[id] |= AST_FLAG_LOGICAL_AND;
        else if (operator === SyntaxKind.BarBarToken)
          ast.flags[id] |= AST_FLAG_LOGICAL_OR;
        break;
      }
      case ts.SyntaxKind.PrefixUnaryExpression:
      case ts.SyntaxKind.PostfixUnaryExpression:
        ast.operatorKinds[id] = parserKind((node as ts.PrefixUnaryExpression | ts.PostfixUnaryExpression).operator);
        break;
      case ts.SyntaxKind.PropertyAccessExpression: {
        const optional = (node as ts.PropertyAccessExpression).questionDotToken;
        ast.operatorKinds[id] = optional ? parserKind(optional.kind) : SyntaxKind.DotToken;
        if (optional) ast.flags[id] |= AST_FLAG_OPTIONAL_ACCESS;
        break;
      }
      case ts.SyntaxKind.ElementAccessExpression: {
        const optional = (node as ts.ElementAccessExpression).questionDotToken;
        if (optional) {
          ast.operatorKinds[id] = parserKind(optional.kind);
          ast.flags[id] |= AST_FLAG_OPTIONAL_ACCESS;
        }
        break;
      }
      case ts.SyntaxKind.NonNullExpression: ast.operatorKinds[id] = SyntaxKind.ExclamationToken; break;
      case ts.SyntaxKind.ConditionalExpression: ast.operatorKinds[id] = SyntaxKind.QuestionToken; break;
      case ts.SyntaxKind.NewExpression: ast.operatorKinds[id] = SyntaxKind.NewKeyword; break;
      case ts.SyntaxKind.AwaitExpression: ast.operatorKinds[id] = SyntaxKind.AwaitKeyword; break;
      case ts.SyntaxKind.TypeOfExpression: ast.operatorKinds[id] = SyntaxKind.TypeOfKeyword; break;
      case ts.SyntaxKind.DeleteExpression: ast.operatorKinds[id] = SyntaxKind.DeleteKeyword; break;
    }
    ts.forEachChild(node, (child) => { visit(child, id); });
    return id;
  };
  visit(sourceFile, -1);
  return finalizeAstTable(ast);
}
