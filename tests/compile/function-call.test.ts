// import { describe, test, expect } from "bun:test";
// import { compile } from "../../src/parser/native";
// import createContext from "../../src/codegen/context";
// import zimmerframe from "../../src/zimmerframe";
// import "../../src/plugins/index";
// import { loadModules } from "../../src/plugin";
// import { toBytes } from "../harness";

// describe("function calls", () => {
//   test("uses the plugin emitter for imported fs functions", () => {
//     const ast = compile(toBytes('import { closeSync } from "fs"; closeSync(1);'));
//     const ctx = createContext();
//     ctx.modules = loadModules();
//     zimmerframe(ctx).walk(ast);
//     expect(ctx.warnings).toEqual([]);
//     expect(ctx.instructs.length).toBeGreaterThan(0);
//   });
// });
