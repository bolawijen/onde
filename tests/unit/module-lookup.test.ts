import { expect, test } from "bun:test";
import { moduleIndexOf, moduleMemberIndexOf } from "../../node_modules/codegen/module-lookup";

test("module lookup shares one SoA search for intern IDs", () => {
  const modules = [17, 29];
  const starts = [0, 2];
  const counts = [2, 1];
  const members = [3, 5, 3];

  const index = moduleIndexOf(modules, 29);
  expect(index).toBe(1);
  expect(moduleMemberIndexOf(index, starts, counts, members, 3)).toBe(2);
  expect(moduleMemberIndexOf(index, starts, counts, members, 5)).toBe(-1);
  expect(moduleIndexOf(modules, 99)).toBe(-1);
});

test("module lookup also handles extension names without string conversion", () => {
  const index = moduleIndexOf(["console", "math"], "console");
  expect(moduleMemberIndexOf(index, [0, 2], [2, 1], ["log", "error", "max"], "error")).toBe(1);
  expect(moduleMemberIndexOf(index, [0, 2], [2, 1], ["log", "error", "max"], "max")).toBe(-1);
});
