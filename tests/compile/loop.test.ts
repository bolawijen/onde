// import { describe, test, expect } from "bun:test";
// import { compile } from "../../src/node_modules/parser/native";
// import createContext from "../../src/node_modules/compiler/context";
// import zimmerframe from "../../src/zimmerframe";
// import { toBytes } from "../harness";

// describe("loops", () => {
//   test("lowers indexed assignment and increment", () => {
//     const ast = compile(toBytes("let i = 0; for (i = 0; i < 2; i++) {}"));
//     const ctx = createContext();
//     zimmerframe(ctx).walk(ast);
//     expect(Array.from(ctx.warnings)).toEqual([]);
//     expect(ctx.instructs.length).toBeGreaterThan(0);
//   });
// });
