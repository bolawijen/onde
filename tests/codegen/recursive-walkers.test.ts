import { expect, test } from "bun:test";
import { appendNode, attachChild } from "../../node_modules/ast";
import createContext from "../../node_modules/codegen/context";
import { collectFunctions } from "../../node_modules/codegen/functions";
import { parse } from "../harness";
import { SyntaxKind } from "../../node_modules/syntax";

test("function metadata scanners handle deeply nested AST iteratively", () => {
  const table = parse("function f() { return 1; }");
  const functionNode = table.kinds.findIndex(kind => kind === SyntaxKind.FunctionDeclaration);
  let body = table.firstChildren[functionNode];
  while (body !== -1 && table.kinds[body] !== SyntaxKind.Block) body = table.nextSiblings[body];
  expect(body).toBeGreaterThanOrEqual(0);
  let parent = body;
  for (let depth = 0; depth < 2048; depth++) {
    const nested = appendNode(table, SyntaxKind.Block, -1, table.starts[body], 1);
    attachChild(table, parent, nested);
    parent = nested;
  }
  const pending = [body];
  let expected = 0;
  while (pending.length > 0) {
    const node = pending.pop()!;
    expected++;
    for (let child = table.firstChildren[node]; child !== -1; child = table.nextSiblings[child]) pending.push(child);
  }
  const ctx = createContext();
  collectFunctions(table, ctx);
  expect(ctx.funcNames.length).toBe(1);
  expect(ctx.funcLocalCounts[0]).toBe(expected);
});
