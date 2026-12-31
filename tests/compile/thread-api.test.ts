import { expect, test } from "bun:test";
import { moduleDefinitions } from "../../node_modules/global";

test("Thread exposes only its JavaScript constructor", () => {
  const index = moduleDefinitions[0].indexOf("Thread");
  const start = moduleDefinitions[2][index];
  const count = moduleDefinitions[3][index];
  expect(moduleDefinitions[4].slice(start, start + count)).toEqual(["constructor"]);
});
