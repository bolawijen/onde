// import { test, expect } from "bun:test";
// import { rmSync } from "fs";
// import { compile } from "../../harness";

// test("logical &&: both true operands take the branch", async () => {
//   const src = `const a = 1; const b = 2; if (a == 1 && b == 2) console.log("and");`;
//   const out = await compile(src);
//   try {
//     expect((await Bun.$`./${out}`.text()).trim()).toBe("and");
//   } finally {
//     rmSync(out, { force: true });
//   }
// });

// test("logical &&: false left operand skips the right call", async () => {
//   const src = `function stop() { process.exit(7); return 1; }
//     if (false && stop()) console.log("wrong"); else console.log("short");`;
//   const out = await compile(src);
//   try {
//     const proc = Bun.spawn([`./${out}`], { stdout: "pipe" });
//     expect(await new Response(proc.stdout).text()).toBe("short\n");
//     expect(await proc.exited).toBe(0);
//   } finally {
//     rmSync(out, { force: true });
//   }
// });

// test("logical ||: false left operand evaluates the right operand", async () => {
//   const src = `const a = 0; if (a || true) console.log("or");`;
//   const out = await compile(src);
//   try {
//     expect((await Bun.$`./${out}`.text()).trim()).toBe("or");
//   } finally {
//     rmSync(out, { force: true });
//   }
// });

// test("logical ||: true left operand skips the right call", async () => {
//   const src = `function stop() { process.exit(7); return 1; }
//     if (true || stop()) console.log("short");`;
//   const out = await compile(src);
//   try {
//     const proc = Bun.spawn([`./${out}`], { stdout: "pipe" });
//     expect(await new Response(proc.stdout).text()).toBe("short\n");
//     expect(await proc.exited).toBe(0);
//   } finally {
//     rmSync(out, { force: true });
//   }
// });
