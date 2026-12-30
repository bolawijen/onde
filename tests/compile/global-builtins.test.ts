import { expect, test } from "bun:test";
import { createModules, moduleDefinitions } from "../../node_modules/global/host";
import { resolveGlobalMember } from "../../node_modules/global/host";
import { createContext, MODULE_FUNCTION, MODULE_OBJECT } from "../../node_modules/codegen/context";
import { writeIntern } from "../../node_modules/codegen/name";
import { resolveGlobalFunction, resolveGlobalMember as resolveGlobalNamespaceMember } from "../../node_modules/global/registry";

const globalModules = moduleDefinitions;

test("global registry stores each namespace as one SoA value", () => {
  const first = createModules();
  const second = createModules();

  expect(first).toEqual(globalModules);
  expect(second).toEqual(globalModules);
  expect(first).not.toBe(globalModules);
  expect(first[0]).not.toBe(globalModules[0]);
  expect(first[2]).not.toBe(globalModules[2]);
  first[0].push("__isolated__");
  expect(globalModules[0]).not.toContain("__isolated__");
  expect(second[0]).not.toContain("__isolated__");
});

test("interned module names resolve every registered namespace", () => {
  const compileContext = createContext();
  for (let index = 0; index < globalModules[0].length; index++) {
    const moduleName = globalModules[0][index];
    const namespace = globalModules[2][index];
    const member = Object.keys(namespace)[0];
    expect(member).toBeDefined();
    const resolved = resolveGlobalNamespaceMember(
      writeIntern(moduleName, compileContext),
      writeIntern(member, compileContext),
      compileContext,
    );
    expect(resolved).toBeFunction();
  }
});

test("global loader distinguishes callable modules from namespace objects", () => {
  const compileContext = createContext();
  const bigInt = resolveGlobalFunction(writeIntern("BigInt", compileContext), compileContext);
  const array = resolveGlobalFunction(writeIntern("Array", compileContext), compileContext);
  expect(bigInt).toBeFunction();
  expect(array).toBeUndefined();
});

test("global registry columns stay aligned and resolve namespace members", () => {
  const moduleCount = globalModules[0].length;
  expect(globalModules[1]).toHaveLength(moduleCount);
  expect(globalModules[2]).toHaveLength(moduleCount);
  for (let index = 0; index < moduleCount; index++) {
    expect(globalModules[0][index].length).toBeGreaterThan(0);
    expect([MODULE_OBJECT, MODULE_FUNCTION]).toContain(globalModules[1][index]);
    expect(Object.keys(globalModules[2][index]).length).toBeGreaterThan(0);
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
  for (const name of [
    "Int8Array", "Uint8Array", "Int16Array", "Uint16Array",
    "Int32Array", "Uint32Array", "Uint64Array",
  ]) {
    const moduleIndex = globalModules[0].indexOf(name);
    expect(moduleIndex).not.toBe(-1);
    const namespace = globalModules[2][moduleIndex];
    expect(Object.keys(namespace).sort()).toEqual([...expected].sort());
    for (const member of expected) expect(namespace[member]).toBeFunction();
  }
});

test("unknown interned module names do not resolve global members", () => {
  const compileContext = createContext();
  const resolved = resolveGlobalNamespaceMember(
    writeIntern("__unknown_global_module__", compileContext),
    writeIntern("log", compileContext),
    compileContext,
  );
  expect(resolved).toBeUndefined();
});
