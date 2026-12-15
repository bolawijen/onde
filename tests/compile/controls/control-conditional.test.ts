// import { test, expect } from "bun:test";
// import { rmSync } from "fs";
// import { compile } from "../../harness";

// test("conditional expression: true condition evaluates the true arm", async () => {
//   const src = `const check = 1; const value = check === 1 ? 23 : 42; if (value == 23) console.log("true arm");`;
//   const out = await compile(src);
//   try {
//     expect((await Bun.$`./${out}`.text()).trim()).toBe("true arm");
//   } finally {
//     rmSync(out, { force: true });
//   }
// });

// test("conditional expression: false condition evaluates the false arm", async () => {
//   const src = `const check = 1; const value = check === 2 ? 23 : 42; if (value == 42) console.log("false arm");`;
//   const out = await compile(src);
//   try {
//     expect((await Bun.$`./${out}`.text()).trim()).toBe("false arm");
//   } finally {
//     rmSync(out, { force: true });
//   }
// });

// test("nullish coalescing: numeric zero is preserved", async () => {
//   const src = `const value = 0 ?? 5; if (value === 0) console.log("zero");`;
//   const out = await compile(src);
//   try {
//     expect((await Bun.$`./${out}`.text()).trim()).toBe("zero");
//   } finally {
//     rmSync(out, { force: true });
//   }
// });

// test("nullish coalescing: false is preserved", async () => {
//   const src = `const value = false ?? true; if (value === false) console.log("false");`;
//   const out = await compile(src);
//   try {
//     expect((await Bun.$`./${out}`.text()).trim()).toBe("false");
//   } finally {
//     rmSync(out, { force: true });
//   }
// });
