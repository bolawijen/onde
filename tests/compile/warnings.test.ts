// import { test, expect } from "bun:test";
// import * as ts from "typescript";
// import { compile } from "../harness";
// import { createContext } from "../../src/codegen/context";
// import { loadModules } from "../../src/plugin";
// import zimmerframe from "../../src/zimmerframe";

// test("compiler warning: unknown API call includes source location", () => {
//   const ctx = compile("missingApi.run();");
//   expect(ctx.warnings).toHaveLength(1);
//   expect(ctx.warnings[0]).toContain("test.ts:1:1: warning: API missingApi.run() is not implemented or its plugin is disabled");
// });

// test("compiler warning: rejected plugin API argument is recorded before the error", () => {
//   const ctx = createContext();
//   ctx.modules = loadModules();
//   const source = ts.createSourceFile("warn.ts", 'console.log("value", unknown);', ts.ScriptTarget.Latest, true);
//   expect(() => zimmerframe(ctx).walk(source)).toThrow("console.log argument 1 must be a compile-time string or number");
//   expect(ctx.warnings.some((warning) => warning.includes("console.log() could not be lowered"))).toBe(true);
// });

// test("compiler warning: unsupported statements are reported", () => {
//   const ctx = compile("try {} catch {} ");
//   expect(ctx.warnings.some((warning) => warning.includes("TryStatement"))).toBe(true);
// });
