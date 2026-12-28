import { expect, test } from "bun:test";
import { compile } from "../harness";
import { moduleDefinitions } from "../../node_modules/global/index";
import { loadModules } from "../../node_modules/compiler/plugin";

const apiModules = loadModules(moduleDefinitions);

test("console.error writes to stderr", () => {
  const ctx = compile('console.error("selfhost diagnostic");', { modules: apiModules } as any);
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  let writesToStderr = false;
  for (let i = 0; i + 4 < bytes.length; i++) {
    if (bytes[i] === 0xbf && bytes[i + 1] === 0x02 &&
        bytes[i + 2] === 0x00 && bytes[i + 3] === 0x00 && bytes[i + 4] === 0x00) {
      writesToStderr = true;
      break;
    }
  }
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(writesToStderr).toBe(true);
});
