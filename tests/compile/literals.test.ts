// // tests/compile/literals.test.ts
// import { test, expect } from "bun:test";
// import { compile } from "../harness";

// async function expectCompiles(source: string) {
//   const ctx = await compile(source);
//   expect(Array.from(ctx.warnings)).toEqual([]);
// }

// test("compile string literal", async () => {
//   await expectCompiles('"hello";');
// });

// test("compile numeric literals", async () => {
//   await expectCompiles("42;");
//   await expectCompiles("-7;");
//   await expectCompiles("3.14;");
// });

// test("compile boolean literals", async () => {
//   await expectCompiles("true;");
//   await expectCompiles("false;");
// });

// test("compile no-substitution template literal", async () => {
//   await expectCompiles("`hello`;");
// });

// test("compile parenthesized literal", async () => {
//   await expectCompiles('( "hello" );');
//   await expectCompiles("(42);");
// });

// test("compile array literal", async () => {
//   await expectCompiles("[1, 2, 3];");
//   await expectCompiles('["one", "two"];');
//   await expectCompiles("[1, 'two', false];");
// });

// test("compile object literal", async () => {
//   await expectCompiles("({ answer: 42 });");
//   await expectCompiles('({ label: "hello", active: true });');
// });

// test("compile nested object and array literals", async () => {
//   await expectCompiles('({ items: [1, 2], nested: { active: true } });');
// });
