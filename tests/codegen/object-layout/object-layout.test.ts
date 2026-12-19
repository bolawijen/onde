import { expect, test } from "bun:test";
import { createContext } from "../../../src/node_modules/compiler/context";
import { ensureByteInstanceLayout } from "../../../src/node_modules/compiler/bytes";
import { collectFunctions } from "../../../src/node_modules/compiler/functions";
import { objectReturnLayout, objectValueLayout } from "../../../src/node_modules/compiler/eval-object-layout";
import { createObjectLayout, PROP_OBJECT, PROP_UNKNOWN } from "../../../src/node_modules/compiler/tables";
import { writeIntern } from "../../../src/name";
import { SyntaxKind } from "../../../src/node_modules/parser/syntax";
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


test("nested property paths resolve from the root object toward the leaf", () => {
  const ctx = createContext();
  const stateId = writeIntern("state", ctx);
  const outerId = writeIntern("outer", ctx);
  const innerId = writeIntern("inner", ctx);
  const valueId = writeIntern("value", ctx);
  const rootLayout = createObjectLayout([outerId], ctx);
  const outerLayout = createObjectLayout([innerId], ctx);
  const innerLayout = createObjectLayout([valueId], ctx);
  ctx.objectLayouts[stateId] = rootLayout;
  const outerSlot = ctx.objectPropStarts[rootLayout];
  ctx.objectPropValueTypes[outerSlot] = PROP_OBJECT;
  ctx.objectPropObjectIds[outerSlot] = outerLayout;
  const innerSlot = ctx.objectPropStarts[outerLayout];
  ctx.objectPropValueTypes[innerSlot] = PROP_OBJECT;
  ctx.objectPropObjectIds[innerSlot] = innerLayout;

  const table = parse("state.outer.inner;");
  let path = -1;
  for (let node = 0; node < table.nodeCount; node++) {
    if (table.kinds[node] !== SyntaxKind.PropertyAccessExpression) continue;
    const receiver = table.firstChildren[node];
    if (receiver >= 0 && table.kinds[receiver] === SyntaxKind.PropertyAccessExpression)
      path = node;
  }

  expect(path).toBeGreaterThanOrEqual(0);
  expect(objectValueLayout(table, path, ctx)).toBe(innerLayout);
});
