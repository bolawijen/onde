import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { createParseContext } from "../../node_modules/parser/parse";
import {
  createContext, MODULE_FUNCTION, MODULE_OBJECT,
} from "../../node_modules/codegen/context";
import type { ModuleFunction, PluginModuleTable } from "../../node_modules/codegen/context";
import { loadModules, resolveFunction, resolveMember } from "../../node_modules/compiler/plugin";

const call: ModuleFunction = () => 0;

function moduleTable(): PluginModuleTable {
  return [
    ["functions", "objects"],
    [MODULE_FUNCTION, MODULE_OBJECT],
    [0, 1],
    [1, 1],
    ["call", "length"],
    [call, call],
  ];
}

test("plugin module table uses numeric loader columns", () => {
  const modules = moduleTable();

  expect(loadModules(modules)).toBe(modules);
});

test("plugin function resolution follows the numeric loader tag", () => {
  const ctx = createContext();
  ctx.currentParseContext = createParseContext(new Bytes());
  ctx.modules = loadModules(moduleTable());

  expect(resolveFunction("functions", ctx)).toBe(call);
  expect(resolveFunction("objects", ctx)).toBeUndefined();
  expect(resolveMember("objects", "length", ctx)).toBe(call);
});

test("plugin module loader validation rejects unknown tags", () => {
  const modules = moduleTable();
  modules[1][0] = 7 as 0 | 1;

  expect(() => loadModules(modules)).toThrow("plugin module loader is invalid");
});
