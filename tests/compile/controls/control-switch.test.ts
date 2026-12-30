// import { test, expect } from "bun:test";
// import { compile } from "../../harness";
// import { rmSync } from "fs";

// test("switch: selects a matching case", async () => {
//   const out = await compile(`const value = 2; switch (value) { case 1: console.log("one"); break; case 2: console.log("two"); break; }`);
//   const result = (await Bun.$`./${out}`.text()).trim();
//   rmSync(out, { force: true });
//   expect(result).toBe("two");
// });

// test("switch: selects default when no case matches", async () => {
//   const out = await compile(`const value = 4; switch (value) { case 1: console.log("one"); break; default: console.log("default"); }`);
//   const result = (await Bun.$`./${out}`.text()).trim();
//   rmSync(out, { force: true });
//   expect(result).toBe("default");
// });

// test("switch: skips the switch when no case or default matches", async () => {
//   const out = await compile(`const value = 4; switch (value) { case 1: console.log("one"); } console.log("after");`);
//   const result = (await Bun.$`./${out}`.text()).trim();
//   rmSync(out, { force: true });
//   expect(result).toBe("after");
// });

// test("switch: break exits the switch", async () => {
//   const out = await compile(`switch (1) { case 1: console.log("case"); break; default: console.log("wrong"); } console.log("after");`);
//   const result = (await Bun.$`./${out}`.text()).trim();
//   rmSync(out, { force: true });
//   expect(result).toBe("case\nafter");
// });

// test("switch: cases fall through until break", async () => {
//   const out = await compile(`switch (1) { case 1: console.log("one"); case 2: console.log("two"); break; default: console.log("wrong"); }`);
//   const result = (await Bun.$`./${out}`.text()).trim();
//   rmSync(out, { force: true });
//   expect(result).toBe("one\ntwo");
// });

// test("switch: break exits only the nested switch", async () => {
//   const out = await compile(`for (let i = 0; i < 2; i++) { switch (i) { case 0: break; } console.log("body"); }`);
//   const result = (await Bun.$`./${out}`.text()).trim();
//   rmSync(out, { force: true });
//   expect(result).toBe("body\nbody");
// });

// test("switch: continue still targets the enclosing loop", async () => {
//   const out = await compile(`for (let i = 0; i < 3; i++) { switch (i) { case 1: continue; } console.log("body"); }`);
//   const result = (await Bun.$`./${out}`.text()).trim();
//   rmSync(out, { force: true });
//   expect(result).toBe("body\nbody");
// });


import { expect, test } from "bun:test";
import { compileAndRun } from "../../harness";

test("switch statement selects the matching case at runtime", async () => {
  const result = await compileAndRun(`
    const value = 2;
    switch (value) {
      case 1:
        console.log("one");
        break;
      case 2:
        console.log("two");
        break;
    }
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe(["two", ""].join(String.fromCharCode(10)));
  expect(result.stderr).toBe("");
});

test("switch statement selects default when no case matches", async () => {
  const result = await compileAndRun(`
    const value = 4;
    switch (value) {
      case 1:
        console.log("one");
        break;
      default:
        console.log("default");
    }
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe(["default", ""].join(String.fromCharCode(10)));
  expect(result.stderr).toBe("");
});

test("grouped switch cases fall through and a middle default only handles unmatched selectors", async () => {
  const result = await compileAndRun(`
    function classify(kind: number) {
      switch (kind) {
        case 1:
        case 2:
          console.log("group");
          break;
        default:
          console.log("fallback");
        case 3:
          console.log("end");
      }
    }
    classify(1);
    classify(2);
    classify(3);
    classify(0);
  `);
  expect(result).toEqual({ exitCode: 0, stdout: "group\ngroup\nend\nfallback\nend\n", stderr: "" });
});

test("nested switch breaks and continues keep their enclosing targets", async () => {
  const result = await compileAndRun(`
    for (let i = 0; i < 3; i++) {
      switch (i) {
        case 0:
          continue;
        case 1:
          switch (i + 1) {
            case 2: console.log("inner"); break;
            default: console.log("wrong");
          }
          console.log("outer");
          break;
      }
      console.log(i);
    }
  `);
  expect(result).toEqual({ exitCode: 0, stdout: "inner\nouter\n1\n2\n", stderr: "" });
});
