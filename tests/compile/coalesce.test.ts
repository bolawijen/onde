// import { describe, test, expect } from "bun:test";
// import { compile } from "../../src/node_modules/parser/native";
// import createContext from "../../src/node_modules/compiler/context";
// import zimmerframe from "../../src/zimmerframe";
// import { toBytes } from "../harness";

// describe("coalescing", () => {
//   test("initializes a runtime string variable", () => {
//     const ast = compile(toBytes('const output = Bun.argv[4] ?? "out";'));
//     const ctx = createContext();
//     zimmerframe(ctx).walk(ast);
//     expect(ctx.vars).toHaveLength(1);
//     expect(ctx.runtimeStringVars[ctx.vars[0]]).toBe(1);
//     expect(ctx.instructs.length).toBeGreaterThan(0);
//   });
// });
