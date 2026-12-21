// import { test, expect } from "bun:test";
// import { compile } from "../harness";

// async function exprResult(source: string, ctx = {}): Promise<string> {
//   const out = await compile(source, ctx);
// }

// test("typeof: number literal", async () => {
//   expect(await exprResult(`(typeof 12);`)).toBe("number");
// });

// test("typeof: string literal", async () => {
//   expect(await exprResult(`(typeof "x");`)).toBe("string");
// });

// test("typeof: boolean literal", async () => {
//   expect(await exprResult(`(typeof true);`)).toBe("boolean");
// });

// test("typeof: array literal", async () => {
//   expect(await exprResult(`(typeof [1]);`)).toBe("object");
// });

// test("typeof: object literal", async () => {
//   expect(await exprResult(`(typeof { value: 1 });`)).toBe("object");
// });

// test("typeof: undefined", async () => {
//   expect(await exprResult(`(typeof undefined);`)).toBe("undefined");
// });

// test("typeof: declared numeric variable", async () => {
//   expect(await exprResult(`(typeof value);`, {
//     {vars: {value: 1}}
//   })).toBe("number");
// });

// test("typeof: declared function", async () => {
//   expect(await exprResult(`function value() {} (typeof value);`)).toBe("function");
// });
