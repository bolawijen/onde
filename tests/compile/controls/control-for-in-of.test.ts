// import { test, expect } from "bun:test";
// import { compile } from "../../harness";
// import { readFileSync, rmSync } from "fs";

// // ─── for..of ─────────────────────────────────────────────────────────────
// test("for..of: unrolls array elements", async () => {
//   const src = `for (const s of ["a", "b", "c"]) { console.log(s); }`;
//   const out = await compile(src);
//   const result = (await Bun.$`./${out}`.text()).trim();
//   rmSync(out, { force: true });
//   expect(result).toBe("a\nb\nc");
// });

// test("for..of: unrolls string characters", async () => {
//   const src = `for (const c of "hi") { console.log(c); }`;
//   const out = await compile(src);
//   const result = (await Bun.$`./${out}`.text()).trim();
//   rmSync(out, { force: true });
//   expect(result).toBe("h\ni");
// });

// test("for..of: numeric elements bind to registers", async () => {
//   const src = `for (const n of [1, 2, 3]) { console.log("x"); }`;
//   const bin = await compile(src);
//   const bytes = readFileSync(bin);
//   rmSync(bin, { force: true });

//   // mov r12d, imm32 for each element
//   expect(bytes.indexOf(Buffer.from([0x41, 0xbc, 1, 0, 0, 0]))).toBeGreaterThanOrEqual(0xb0);
//   expect(bytes.indexOf(Buffer.from([0x41, 0xbc, 2, 0, 0, 0]))).toBeGreaterThanOrEqual(0xb0);
//   expect(bytes.indexOf(Buffer.from([0x41, 0xbc, 3, 0, 0, 0]))).toBeGreaterThanOrEqual(0xb0);
// });

// test("for..of break: stops emitting runtime iterations after the break", async () => {
//   const src = `
//     for (const value of [1, 2, 3]) {
//       if (value == 2) break;
//       console.log("item");
//     }
//     console.log("done");
//   `;
//   const out = await compile(src);
//   const result = (await Bun.$`./${out}`.text()).trim();
//   rmSync(out, { force: true });

//   expect(result).toBe("item\ndone");
// });

// test("for..of continue: skips the rest of the current unrolled iteration", async () => {
//   const src = `
//     for (const value of [1, 2, 3]) {
//       if (value == 2) continue;
//       console.log("item");
//     }
//     console.log("done");
//   `;
//   const out = await compile(src);
//   const result = (await Bun.$`./${out}`.text()).trim();
//   rmSync(out, { force: true });

//   expect(result).toBe("item\nitem\ndone");
// });

// // ─── for..in ─────────────────────────────────────────────────────────────
// test("for..in: unrolls object keys", async () => {
//   const src = `for (const k in { a: 1, b: 2 }) { console.log(k); }`;
//   const out = await compile(src);
//   const result = (await Bun.$`./${out}`.text()).trim();
//   rmSync(out, { force: true });
//   expect(result).toBe("a\nb");
// });

// test("for..in: unrolls array index keys", async () => {
//   const src = `for (const i in ["a", "b", "c"]) { console.log(i); }`;
//   const out = await compile(src);
//   const result = (await Bun.$`./${out}`.text()).trim();
//   rmSync(out, { force: true });
//   expect(result).toBe("0\n1\n2");
// });

// test("for..in break: exits the unrolled loop", async () => {
//   const src = `
//     for (const key in { a: 1, b: 2, c: 3 }) {
//       console.log(key);
//       break;
//     }
//     console.log("done");
//   `;
//   const out = await compile(src);
//   const result = (await Bun.$`./${out}`.text()).trim();
//   rmSync(out, { force: true });

//   expect(result).toBe("a\ndone");
// });

// test("for..in continue: skips only the current unrolled iteration", async () => {
//   const src = `
//     for (const key in { a: 1, b: 2, c: 3 }) {
//       console.log(key);
//       continue;
//       console.log("unreachable");
//     }
//   `;
//   const out = await compile(src);
//   const result = (await Bun.$`./${out}`.text()).trim();
//   rmSync(out, { force: true });

//   expect(result).toBe("a\nb\nc");
// });


import { expect, test } from "bun:test";
import { compileAndRun } from "../../harness";

test("for-of statement iterates array literal elements in order", async () => {
  const result = await compileAndRun(
    'for (const value of ["a", "b", "c"]) console.log(value);',
  );

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe(["a", "b", "c", ""].join(String.fromCharCode(10)));
  expect(result.stderr).toBe("");
});

test("for-of statement iterates string literal characters in order", async () => {
  const result = await compileAndRun('for (const character of "hi") console.log(character);');

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe(["h", "i", ""].join(String.fromCharCode(10)));
  expect(result.stderr).toBe("");
});

test("for-of over a literal keeps surrogate pairs together and honors continue and break", async () => {
  const result = await compileAndRun(`
    for (const character of "é🌱a") {
      console.log(character);
      continue;
    }
    for (const character of "xy") {
      console.log(character);
      break;
    }
  `);
  expect(result).toEqual({ exitCode: 0, stdout: "é\n🌱\na\nx\n", stderr: "" });
});
