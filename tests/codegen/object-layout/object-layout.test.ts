import { expect, test } from "bun:test";
import { createContext } from "../../../src/codegen/context";
import { ensureByteInstanceLayout } from "../../../src/codegen/bytes";
import { collectFunctions } from "../../../src/codegen/functions";
import { objectReturnLayout } from "../../../src/codegen/eval-object-layout";
import { PROP_OBJECT, PROP_UNKNOWN } from "../../../src/codegen/tables";
import { SyntaxKind } from "../../../src/parser/syntax";
import { parse } from "../../harness";

test("byte instance layout is shared and rejects incompatible shapes", () => {
  const ctx = createContext();
  const layout = ensureByteInstanceLayout(ctx);
  expect(layout).toBe(0);
  expect(ctx.objectPropStarts).toHaveLength(1);
  expect(ensureByteInstanceLayout(ctx, layout)).toBe(layout);
  expect(ctx.objectPropStarts).toHaveLength(1);

  const start = ctx.objectPropStarts[layout];
  ctx.objectPropValueTypes[start + 1] = PROP_OBJECT;
  expect(ensureByteInstanceLayout(ctx, layout)).toBeUndefined();
});

test("object return layouts retain runtime-valued property slots", () => {
  const ctx = createContext();
  const source = parse(
    "function loadGraph(state) { return { modules: state.modules, imports: state.imports }; }",
  );
  collectFunctions(source, ctx);

  expect(ctx.funcReturnLayouts).toEqual([0]);
  expect(ctx.objectPropCounts[0]).toBe(2);
  expect(ctx.objectPropValueTypes).toEqual([PROP_UNKNOWN, PROP_UNKNOWN]);

  const call = parse("loadGraph(state);");
  const callIndex = call.kinds.findIndex((kind) => kind === SyntaxKind.CallExpression);
  expect(callIndex).toBeGreaterThanOrEqual(0);
  expect(objectReturnLayout(call, callIndex, ctx)).toBe(0);
});
