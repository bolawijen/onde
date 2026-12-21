// import { test, expect } from "bun:test";
// import { rmSync } from "fs";
// import { compile } from "../harness";

// async function compileSpawn(command: string, name: string): Promise<string> {
//   return compile(`
//     async function runChild() {
//       const proc = Bun.spawn(${command}, { stdio: ["inherit", "inherit", "inherit"] });
//       process.exit(await proc.exited);
//     }
//     if (["run"].includes(Bun.argv[2])) runChild();
//   `, `tests/bin/${name}`);
// }

// test("Bun.spawn passes literal arguments and inherits stdout", async () => {
//   const out = await compileSpawn('["/bin/echo", "spawn-ok", "two words"]', "test_spawn_argv");
//   const proc = Bun.spawn([`./${out}`, "run"], { stdout: "pipe" });
//   const result = (await new Response(proc.stdout).text()).trim();
//   expect(await proc.exited).toBe(0);
//   expect(result).toBe("spawn-ok two words");
//   rmSync(out, { force: true });
// });

// test("Bun.spawn forwards a child's nonzero exit code", async () => {
//   const out = await compileSpawn('["/bin/false"]', "test_spawn_exit");
//   const proc = Bun.spawn([`./${out}`, "run"], { stdout: "ignore", stderr: "ignore" });
//   expect(await proc.exited).toBe(1);
//   rmSync(out, { force: true });
// });

// test("Bun.spawn uses 127 when execve cannot find the executable", async () => {
//   const out = await compileSpawn('["/onde/does/not/exist"]', "test_spawn_missing");
//   const proc = Bun.spawn([`./${out}`, "run"], { stdout: "ignore", stderr: "ignore" });
//   expect(await proc.exited).toBe(127);
//   rmSync(out, { force: true });
// });
