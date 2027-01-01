import { expect, test } from "bun:test";
import { createModules, moduleDefinitions } from "../../node_modules/global";

import { createContext, MODULE_FUNCTION, MODULE_OBJECT } from "../../node_modules/codegen/context";
import { createParseContext } from "../../node_modules/parser/parse";
import { Bytes } from "../../node_modules/bytes";
import { writeIntern } from "../../node_modules/codegen/name";
import { resolveGlobalFunction, resolveGlobalMember as resolveGlobalNamespaceMember } from "../../node_modules/codegen/global-modules";

const globalModules = moduleDefinitions;

test("global registry stores members in flat aligned SoA columns", () => {
  const first = createModules();
  const second = createModules();

  expect(first).toEqual(globalModules);
  expect(second).toEqual(globalModules);
  expect(first).not.toBe(globalModules);
  expect(first.every((column, index) => column !== globalModules[index])).toBe(true);
  for (const column of first) expect(column.length).toBeGreaterThan(0);
  first[0].push("__isolated__");
  expect(globalModules[0]).not.toContain("__isolated__");
  expect(second[0]).not.toContain("__isolated__");
});

test("interned module names resolve every registered namespace", () => {
  const compileContext = createCompileContext();
  for (let index = 0; index < globalModules[0].length; index++) {
    const moduleName = globalModules[0][index];
    const start = globalModules[2][index];
    const count = globalModules[3][index];
    let offset = 0;
    while (offset < count && globalModules[7][start + offset] !== 0) offset++;
    const member = globalModules[4][start + offset];
    expect(count).toBeGreaterThan(0);
    expect(offset).toBeLessThan(count);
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
  const compileContext = createCompileContext();
  const bigInt = resolveGlobalFunction(writeIntern("BigInt", compileContext), compileContext);
  const array = resolveGlobalFunction(writeIntern("Array", compileContext), compileContext);
  expect(bigInt).toBeFunction();
  expect(array).toBeUndefined();
});

test("global registry columns stay aligned and resolve namespace members", () => {
  const compileContext = createCompileContext();
  const moduleCount = globalModules[0].length;
  expect(globalModules[1]).toHaveLength(moduleCount);
  expect(globalModules[2]).toHaveLength(moduleCount);
  expect(globalModules[3]).toHaveLength(moduleCount);
  expect(globalModules[4]).toHaveLength(globalModules[5].length);
  expect(globalModules[4]).toHaveLength(globalModules[6].length);
  expect(globalModules[4]).toHaveLength(globalModules[7].length);
  let nextMember = 0;
  for (let index = 0; index < moduleCount; index++) {
    expect(globalModules[0][index].length).toBeGreaterThan(0);
    expect([MODULE_OBJECT, MODULE_FUNCTION]).toContain(globalModules[1][index]);
    expect(globalModules[2][index]).toBe(nextMember);
    expect(globalModules[3][index]).toBeGreaterThan(0);
    nextMember += globalModules[3][index];
  }
  expect(nextMember).toBe(globalModules[4].length);
  for (const member of ["log", "error"]) {
    const moduleIndex = globalModules[0].indexOf("console");
    const start = globalModules[2][moduleIndex];
    const memberIndex = globalModules[4].indexOf(member, start);
    expect(memberIndex).toBeLessThan(start + globalModules[3][moduleIndex]);
    expect(resolveGlobalNamespaceMember(writeIntern("console", compileContext), writeIntern(member, compileContext), compileContext)).toBe(globalModules[5][memberIndex]);
  }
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
    const start = globalModules[2][moduleIndex];
    const count = globalModules[3][moduleIndex];
    const members = globalModules[4].slice(start, start + count);
    const functions = globalModules[5].slice(start, start + count);
    expect(members.sort()).toEqual([...expected].sort());
    for (const member of expected) {
      const memberIndex = globalModules[4].indexOf(member, start);
      expect(memberIndex).toBeLessThan(start + count);
      expect(functions[memberIndex - start]).toBeFunction();
    }
  }
});

test("console registry exposes only JavaScript API methods", () => {
  const moduleIndex = globalModules[0].indexOf("console");
  const start = globalModules[2][moduleIndex];
  const count = globalModules[3][moduleIndex];
  expect(globalModules[4].slice(start, start + count)).toEqual(["log", "error"]);
});

test("unknown interned module names do not resolve global members", () => {
  const compileContext = createCompileContext();
  const resolved = resolveGlobalNamespaceMember(
    writeIntern("__unknown_global_module__", compileContext),
    writeIntern("log", compileContext),
    compileContext,
  );
  expect(resolved).toBeUndefined();
});

function createCompileContext() {
  const context = createContext();
  context.currentParseContext = createParseContext(new Bytes());
  return context;
}
