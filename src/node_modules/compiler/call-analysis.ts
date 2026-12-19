import { SyntaxKind } from "../parser/syntax";
import { BIN_DIV, BIN_MOD, binOpOf } from "./ops";

type StructuralNode = { [key: string]: unknown; kind: number };

function visitNodeValue(value: unknown, visit: (child: StructuralNode) => boolean): boolean {
  if (value === null || typeof value !== "object") return false;
  const child = value as { [key: string]: unknown; kind?: unknown; length?: unknown };
  if (typeof child.kind === "number") return visit(value as StructuralNode);
  if (typeof child.length !== "number") return false;
  for (let i = 0; i < (child.length as number); i++) {
    const item = child[String(i)];
    if (item !== null && typeof item === "object" &&
        typeof (item as { kind?: unknown }).kind === "number" &&
        visit(item as StructuralNode)) return true;
  }
  return false;
}

function visitNodeChildren(node: StructuralNode, visit: (child: StructuralNode) => boolean): boolean {
  const record = node as unknown as { [key: string]: unknown };
  for (const key in record) {
    if (key === "parent" || key === "symbol" || key === "locals" ||
        key === "flowNode" || key === "emitNode" || key === "original" ||
        key === "jsDocCache") continue;
    if (visitNodeValue(record[key], visit)) return true;
  }
  return false;
}

export function containsCall(node: StructuralNode): boolean {
  if (node.kind === SyntaxKind.CallExpression) return true;
  return visitNodeChildren(node, containsCall);
}

export function containsDivMod(node: StructuralNode): boolean {
  if (node.kind === SyntaxKind.BinaryExpression) {
    const op = binOpOf((node as { operatorToken: { kind: number } }).operatorToken.kind);
    if (op === BIN_DIV || op === BIN_MOD) return true;
  }
  return visitNodeChildren(node, containsDivMod);
}
