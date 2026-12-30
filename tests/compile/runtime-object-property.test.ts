import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("computed numeric writes retain runtime values for immediate and register operands", async () => {
  const result = await compileAndRun(`
    let state = { count: 5 };
    let value = 4;
    state["count"] = value;
    state["count"] *= 3;
    state["count"] += value;
    console.log(state["count"]);
  `);
  expect(result).toEqual({ exitCode: 0, stdout: "16\n", stderr: "" });
});
