import { expect, test } from "bun:test";
import { createModules, moduleDefinitions } from "../../node_modules/global/index";
import { loadModules } from "../../node_modules/compiler/plugin";

import { typedArrayApi } from "../../node_modules/typed-array/methods";

const apiModules = loadModules(moduleDefinitions);

test("global registry factory creates independent SoA columns", () => {
  const first = loadModules(createModules());
  const second = loadModules(createModules());

  expect(first).toEqual(apiModules);
  expect(second).toEqual(apiModules);
  expect(first).not.toBe(apiModules);
  expect(first[0]).not.toBe(apiModules[0]);
  expect(second[4]).not.toBe(first[4]);

  first[0].push("__isolated__");
  expect(apiModules[0]).not.toContain("__isolated__");
  expect(second[0]).not.toContain("__isolated__");
});


test("global registry keeps all SoA columns aligned and callable", () => {
  expect(loadModules(createModules())).toEqual(apiModules);
  const moduleCount = apiModules[0].length;
  expect(apiModules[1]).toHaveLength(moduleCount);
  expect(apiModules[2]).toHaveLength(moduleCount);
  expect(apiModules[3]).toHaveLength(moduleCount);
  expect(apiModules[4].length).toBe(apiModules[5].length);

  const memberCount = apiModules[4].length;
  for (let moduleIndex = 0; moduleIndex < moduleCount; moduleIndex++) {
    const start = apiModules[2][moduleIndex];
    const count = apiModules[3][moduleIndex];
    expect(apiModules[0][moduleIndex].length).toBeGreaterThan(0);
    expect(apiModules[1][moduleIndex]).toMatch(/^(object|function)$/);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(start + count).toBeLessThanOrEqual(memberCount);
  }
  for (let memberIndex = 0; memberIndex < memberCount; memberIndex++) {
    expect(apiModules[4][memberIndex].length).toBeGreaterThan(0);
    expect(typeof apiModules[5][memberIndex]).toBe("function");
  }
});

test("typed-array registry keeps a stable member order across constructors", () => {
  const expected = [
    "constructor", "from", "of", "set", "fill", "subarray", "copyWithin",
    "reverse", "slice", "toReversed", "toSorted", "with", "at", "includes",
    "indexOf", "lastIndexOf", "sort", "buffer", "length", "byteLength",
    "byteOffset", "BYTES_PER_ELEMENT", "every", "filter", "find", "findIndex",
    "findLast", "findLastIndex", "forEach", "join", "keys", "map", "reduce",
    "reduceRight", "some", "toLocaleString", "toString", "values", "entries",
  ];
  expect(expected).toEqual(Object.keys(typedArrayApi(0, 1)));
  for (const name of [
    "Int8Array", "Uint8Array", "Int16Array", "Uint16Array",
    "Int32Array", "Uint32Array", "Uint64Array",
  ]) {
    const moduleIndex = apiModules[0].indexOf(name);
    expect(moduleIndex).not.toBe(-1);
    const start = apiModules[2][moduleIndex];
    const count = apiModules[3][moduleIndex];
    expect(apiModules[4].slice(start, start + count)).toEqual(expected);
    expect(apiModules[5].slice(start, start + count)).toHaveLength(expected.length);
  }
});

