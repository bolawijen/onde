import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { generateModules } from "../../node_modules/codegen";
import { createContext } from "../../node_modules/codegen/context";
import {
  controlFlowFrameOffset,
  createFunctionFrameLayout,
  localFrameOffset,
  spillFrameSlotOffset,
} from "../../node_modules/codegen/frame-layout";
import { SyntaxKind } from "../../node_modules/syntax";
import { parse } from "../../node_modules/parser/parse";

function sourceTable(source: string) {
  const bytes = new Bytes();
  bytes.writeUtf8(source);
  return parse(bytes);
}

function compile(source: string) {
  const table = sourceTable(source);
  const ctx = createContext();
  generateModules(table, [], ctx);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
  return { table, ctx };
}

function nodesOfKind(table: ReturnType<typeof sourceTable>, kind: number): number[] {
  const nodes: number[] = [];
  for (let index = 0; index < table.kinds.length; index++)
    if (table.kinds[index] === kind) nodes.push(index);
  return nodes;
}

test("runtime array for-of uses function control-flow slots, not local bindings", () => {
  const { table, ctx } = compile(`
    type LinkedSource = { specifier: string };
    export function first(dependencies: LinkedSource[]): LinkedSource | undefined {
      let found: LinkedSource | undefined;
      for (const dependency of dependencies) {
        found = dependency;
      }
      return found;
    }
  `);

  expect(ctx.funcLocalCounts[0]).toBe(2);
  expect(ctx.funcControlFlowSlotCounts[0]).toBe(2);
  expect(ctx.funcControlFlowSlotMaps[0].get(nodesOfKind(table, SyntaxKind.ForOfStatement)[0])).toBe(0);
});

test("runtime array for-in uses its planned three-slot function state", () => {
  const { table, ctx } = compile(`
    type LinkedSource = { specifier: string };
    export function first(dependencies: LinkedSource[]): number {
      for (const key in dependencies) {}
      return 1;
    }
  `);

  expect(ctx.funcLocalCounts[0]).toBe(1);
  expect(ctx.funcControlFlowSlotCounts[0]).toBe(3);
  expect(ctx.funcControlFlowSlotMaps[0].get(nodesOfKind(table, SyntaxKind.ForInStatement)[0])).toBe(0);
});

test("sibling runtime loops reuse one function control-flow range", () => {
  const { table, ctx } = compile(`
    export function repeated(first: number[], second: number[], third: number[]): number {
      for (const a of first) {}
      for (const b of second) {}
      for (const c of third) {}
      return 0;
    }
  `);

  const loops = nodesOfKind(table, SyntaxKind.ForOfStatement);
  expect(loops).toHaveLength(3);
  expect(ctx.funcControlFlowSlotCounts[0]).toBe(2);
  expect(loops.map(node => ctx.funcControlFlowSlotMaps[0].get(node))).toEqual([0, 0, 0]);
});

test("nested runtime loops receive disjoint function control-flow ranges", () => {
  const { table, ctx } = compile(`
    type LinkedSource = { specifier: string };
    export function nested(outer: LinkedSource[], inner: LinkedSource[]): number {
      for (const value of outer) {
        for (const key in inner) {}
      }
      return 1;
    }
  `);

  const forOf = nodesOfKind(table, SyntaxKind.ForOfStatement);
  const forIn = nodesOfKind(table, SyntaxKind.ForInStatement);
  expect(forOf).toHaveLength(1);
  expect(forIn).toHaveLength(1);
  const planned = ctx.funcControlFlowSlotMaps[0];
  expect(ctx.funcControlFlowSlotCounts[0]).toBe(5);
  expect(planned.get(forOf[0])).toBe(0);
  expect(planned.get(forIn[0])).toBe(2);
});

test("function frames keep local, control-flow, and spill ranges disjoint", () => {
  const frame = createFunctionFrameLayout(2, 1, 3);

  expect(frame.localSlots).toBe(2);
  expect(frame.controlFlowSlots).toBe(3);
  expect(frame.spillSlots).toBe(1);
  expect(frame.slotCount).toBe(6);
  expect(controlFlowFrameOffset(frame, 0)).toBe(localFrameOffset(frame, 1) - 8);
  expect(spillFrameSlotOffset(frame, 0)).toBe(controlFlowFrameOffset(frame, 2) - 8);
});


test("switch selectors use planned function-frame slots", () => {
  const { table, ctx } = compile(`
    export function select(value: number): number {
      let result = 0;
      switch (value) {
        case 1: result = 10; break;
        default: result = 20;
      }
      return result;
    }
  `);

  const switches = nodesOfKind(table, SyntaxKind.SwitchStatement);
  expect(switches).toHaveLength(1);
  expect(ctx.funcControlFlowSlotCounts[0]).toBe(1);
  expect(ctx.funcControlFlowSlotMaps[0].get(switches[0])).toBe(0);
});

test("nested switches get distinct slots while sibling switches reuse them", () => {
  const { table, ctx } = compile(`
    export function select(value: number): number {
      switch (value) {
        case 0:
          switch (value) { case 1: break; }
          break;
      }
      switch (value) { case 2: break; }
      return 0;
    }
  `);

  const switches = nodesOfKind(table, SyntaxKind.SwitchStatement);
  expect(switches).toHaveLength(3);
  const planned = ctx.funcControlFlowSlotMaps[0];
  expect(ctx.funcControlFlowSlotCounts[0]).toBe(2);
  expect(switches.map(node => planned.get(node))).toEqual([0, 1, 0]);
});

test("read catch bindings reserve local function-frame capacity", () => {
  const { table, ctx } = compile(`
    export function caught(): string {
      try {
        throw "failure";
      } catch (error) {
        return error;
      }
      return "";
    }
  `);

  expect(nodesOfKind(table, SyntaxKind.CatchClause)).toHaveLength(1);
  expect(ctx.funcLocalCounts[0]).toBe(1);
});


test("unused catch bindings do not consume function-local frame slots", () => {
  const { table, ctx } = compile(`
    export function ignored(): number {
      try {
        throw 1;
      } catch (error) {
        return 2;
      }
      return 0;
    }
  `);

  expect(nodesOfKind(table, SyntaxKind.CatchClause)).toHaveLength(1);
  expect(ctx.funcLocalCounts[0]).toBe(0);
});


test("production function bindings use callee-saved register homes", () => {
  const source = [
    "export function homes(input: number): number {",
    "  const first = 1;",
    "  const second = 2;",
    "  const third = 3;",
    "  const fourth = 4;",
    "  return input + first + second + third + fourth;",
    "}",
  ].join("\n");
  const { ctx } = compile(source);

  const allocation = ctx.funcRegisterAllocations[0];
  expect(allocation).toBeDefined();
  expect(Array.from(allocation.registers.entries())).toEqual([
    [0, 3], [1, 12], [2, 13], [3, 14], [4, 15],
  ]);
  expect(allocation.spillSlots.size).toBe(0);
  expect(ctx.funcLocalCounts[0]).toBe(4);
});

test("production function bindings beyond the register pool use unique spill homes", () => {
  const source = [
    "export function homes(): number {",
    "  const first = 1;",
    "  const second = 2;",
    "  const third = 3;",
    "  const fourth = 4;",
    "  const fifth = 5;",
    "  const sixth = 6;",
    "  const seventh = 7;",
    "  return seventh;",
    "}",
  ].join("\n");
  const { ctx } = compile(source);

  const allocation = ctx.funcRegisterAllocations[0];
  expect(allocation.registers.size).toBe(5);
  expect(Array.from(allocation.registers.values())).toEqual([3, 12, 13, 14, 15]);
  expect(allocation.spillSlots.size).toBe(2);
  expect(Array.from(allocation.spillSlots.values()).sort((left, right) => left - right)).toEqual([0, 1]);
  expect(allocation.frameSpillSlots).toBe(2);
  expect(ctx.funcLocalCounts[0]).toBe(7);
});
