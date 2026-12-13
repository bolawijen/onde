import * as ts from "../../lib/typescript.js";
// import { Bytes } from "../bytes";
import { Bytes } from "../bytes";
import { appendNode, AstTable, createAstTable, finalizeAstTable } from "./ast";
import { parseTypeScriptSource } from "./typescript";

// Convert upstream TypeScript nodes into the same byte-backed SoA columns used
// by the native parser. The returned table retains no TypeScript node objects.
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
    const id = appendNode(ast, node.kind, parent, offsets[start], offsets[end] - offsets[start]);
    if (ts.isBinaryExpression(node)) {
      const operatorStart = node.operatorToken.getStart(sourceFile, false);
      ast.operatorStarts[id] = offsets[operatorStart];
      ast.operatorLengths[id] = offsets[node.operatorToken.end] - offsets[operatorStart];
    } else if (ts.isPrefixUnaryExpression(node)) {
      const operatorStart = node.getStart(sourceFile, false);
      const operandStart = node.operand.getStart(sourceFile, false);
      ast.operatorStarts[id] = offsets[operatorStart];
      ast.operatorLengths[id] = offsets[operandStart] - offsets[operatorStart];
    } else if (ts.isPostfixUnaryExpression(node)) {
      const operatorStart = node.operand.end;
      ast.operatorStarts[id] = offsets[operatorStart];
      ast.operatorLengths[id] = offsets[node.end] - offsets[operatorStart];
    }
    ts.forEachChild(node, (child) => { visit(child, id); });
    return id;
  };
  visit(sourceFile, -1);
  return finalizeAstTable(ast);
}
