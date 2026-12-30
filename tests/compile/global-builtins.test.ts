import { expect, test } from "bun:test";
import { createModules, moduleDefinitions } from "../../node_modules/global/index";
import { resolveGlobalMember } from "../../node_modules/global/registry";
import { typedArrayApi } from "../../node_modules/typed-array/methods";

const apiModules = moduleDefinitions;

test("global registry stores each namespace as one SoA value", () => {
  const first = createModules();
  const second = createModules();

  expect(first).toEqual(apiModules);
  expect(second).toEqual(apiModules);
  expect(first).not.toBe(apiModules);
  expect(first[0]).not.toBe(apiModules[0]);
  expect(first[2]).not.toBe(apiModules[2]);
  first[0].push("__isolated__");
  expect(apiModules[0]).not.toContain("__isolated__");
  expect(second[0]).not.toContain("__isolated__");
});

test("global registry columns stay aligned and resolve namespace members", () => {
  const moduleCount = apiModules[0].length;
  expect(apiModules[1]).toHaveLength(moduleCount);
  expect(apiModules[2]).toHaveLength(moduleCount);
  for (let index = 0; index < moduleCount; index++) {
    expect(apiModules[0][index].length).toBeGreaterThan(0);
    expect(apiModules[1][index]).toMatch(/^(object|function)$/);
    expect(Object.keys(apiModules[2][index]).length).toBeGreaterThan(0);
  }
  expect(resolveGlobalMember("console", "log")).toBe(moduleDefinitions[2][moduleDefinitions[0].indexOf("console")].log);
  expect(resolveGlobalMember("console", "error")).toBe(moduleDefinitions[2][moduleDefinitions[0].indexOf("console")].error);
});

test("typed-array namespaces keep the shared method exports", () => {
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
    const namespace = apiModules[2][moduleIndex];
    for (const member of expected) expect(namespace[member]).toBeFunction();
  }
});
