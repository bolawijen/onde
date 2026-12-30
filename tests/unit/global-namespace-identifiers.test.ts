import { expect, test } from "bun:test";
import { moduleDefinitions } from "../../node_modules/global";
import { createContext } from "../../node_modules/codegen/context";
import { writeIntern } from "../../node_modules/codegen/name";
import { resolveGlobalMember } from "../../node_modules/codegen/global-modules";

test("JS API module and member names share per-context intern IDs", () => {
  const ctx = createContext();
  const consoleId = writeIntern("console", ctx);
  const logId = writeIntern("log", ctx);

  expect(resolveGlobalMember(consoleId, logId, ctx)).toBeFunction();
  expect(ctx.namespaceIds).toContain(consoleId);
  expect(ctx.namespaceMemberIds).toContain(logId);
  expect(ctx.namespaceIds).toHaveLength(moduleDefinitions[0].length);

  const internCount = ctx.internStarts.length;
  expect(resolveGlobalMember(consoleId, logId, ctx)).toBeFunction();
  expect(ctx.internStarts).toHaveLength(internCount);
  expect(ctx.namespaceIds.every(id => Number.isInteger(id))).toBe(true);
  expect(ctx.namespaceMemberIds.every(id => Number.isInteger(id))).toBe(true);
});
