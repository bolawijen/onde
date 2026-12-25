import { expect, test } from "bun:test";
import { createContext } from "../../node_modules/codegen/context";
import { readIntern } from "../../node_modules/codegen/name";
import { objectPropertySlotById, PROP_FUNCTION } from "../../node_modules/codegen/tables";
import { registerGlobalObjects } from "../../node_modules/global";
import { log } from "../../node_modules/global/console";
import { constructor as uint8Constructor } from "../../node_modules/global/Uint8Array";
import { constructor as int32Constructor } from "../../node_modules/global/Int32Array";

test("global functions resolve through object storage without a module table", () => {
  const ctx = createContext();
  registerGlobalObjects(ctx);
  expect(ctx.modules[0]).toHaveLength(0);
  const layout = ctx.objectLayouts[readIntern("console", ctx)]!;
  const slot = objectPropertySlotById(layout, readIntern("log", ctx), ctx);
  expect(slot).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_FUNCTION);
  expect(ctx.builtins[ctx.objectPropValues[slot]!]).toBe(log);

  const constructor = readIntern("constructor", ctx);
  const u8 = ctx.objectLayouts[readIntern("Uint8Array", ctx)]!;
  const i32 = ctx.objectLayouts[readIntern("Int32Array", ctx)]!;
  expect(ctx.builtins[ctx.objectPropValues[objectPropertySlotById(u8, constructor, ctx)]!]).toBe(uint8Constructor);
  expect(ctx.builtins[ctx.objectPropValues[objectPropertySlotById(i32, constructor, ctx)]!]).toBe(int32Constructor);

  const count = ctx.objectPropStarts.length;
  registerGlobalObjects(ctx);
  expect(ctx.objectPropStarts.length).toBe(count);
});
