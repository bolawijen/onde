import { expect, test } from "bun:test";
import { linkReExports } from "../../node_modules/compiler/re-exports";

test("re-export resolves an imported module ID and preserves its public alias", () => {
  const aliases = [10, 20];
  const ids = [20, 30];
  const modules = [0, 0];
  const edges = [2, -1];

  linkReExports([0, 1, 2], aliases, ids, modules, edges,
    ["entry.ts", "math.ts"], id => String(id));

  expect(aliases).toEqual([10, 20]);
  expect(ids).toEqual([30, 30]);
  expect(modules).toEqual([2, 0]);
  expect(edges).toEqual([-1, -1]);
});

test("module ID one is distinct from the this sentinel", () => {
  const aliases = [10, 20];
  const ids = [11, 10];
  const modules = [0, 0];
  const edges = [-1, 1];

  linkReExports([0, 1, 2], aliases, ids, modules, edges,
    ["entry.ts", "math.ts"], id => String(id));

  expect(modules).toEqual([0, 1]);
  expect(ids).toEqual([11, 11]);
});
