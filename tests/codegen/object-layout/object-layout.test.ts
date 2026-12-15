import { expect, test } from "bun:test";
import { createContext } from "../../../src/codegen/context";
import { ensureByteInstanceLayout } from "../../../src/codegen/bytes";
import { PROP_OBJECT } from "../../../src/codegen/tables";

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
