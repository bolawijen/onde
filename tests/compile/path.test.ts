// import { test, expect } from "bun:test";
// import { compile } from "../harness";
// import { rmSync } from "fs";

// test("path.basename: runtime argv path selects the final component", async () => {
//   const basename = "path_basename_runtime.tmp";
//   const bin = await compile(`import path from "path"; import { openSync, closeSync } from "fs"; const name = path.basename(Bun.argv[2]); const fd = openSync(name, "r"); closeSync(fd);`);
//   await Bun.write(basename, "exists");
//   try {
//     const proc = Bun.spawn([`./${bin}`, `missing-parent/${basename}`], { stdout: "ignore", stderr: "ignore" });
//     expect(await proc.exited).toBe(0);
//   } finally {
//     rmSync(bin, { force: true });
//     rmSync(basename, { force: true });
//   }
// });

// test("path.basename: trailing separators are excluded", async () => {
//   const basename = "path_basename_trailing.tmp";
//   const bin = await compile(`import path from "path"; import { openSync, closeSync } from "fs"; const name = path.basename(Bun.argv[2]); const fd = openSync(name, "r"); closeSync(fd);`);
//   await Bun.write(basename, "exists");
//   try {
//     const proc = Bun.spawn([`./${bin}`, `missing-parent/${basename}///`], { stdout: "ignore", stderr: "ignore" });
//     expect(await proc.exited).toBe(0);
//   } finally {
//     rmSync(bin, { force: true });
//     rmSync(basename, { force: true });
//   }
// });

// test("path.basename: missing argv is an empty path and does not crash", async () => {
//   const bin = await compile(`import path from "path"; import { openSync } from "fs"; const name = path.basename(Bun.argv[2]); openSync(name, "r");`);
//   try {
//     const proc = Bun.spawn([`./${bin}`], { stdout: "ignore", stderr: "ignore" });
//     expect(await proc.exited).toBe(1);
//   } finally {
//     rmSync(bin, { force: true });
//   }
// });
