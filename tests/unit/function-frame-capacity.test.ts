import { expect, test } from "bun:test";
import { compile as compileSource } from "../harness";
import { createContext } from "../../node_modules/codegen/context";
import { createFunctionFrameLayout, controlFlowFrameOffset, localFrameOffset, spillFrameSlotOffset } from "../../node_modules/codegen/frame-layout";
import { readFunctionControlFlowSlot } from "../../node_modules/codegen/control-flow-slots";
import { SyntaxKind } from "../../node_modules/syntax";

function compile(source: string) {
  return { table: source, ctx: compileSource(source) };
}

function nodesOfKind(source: string, kind: number): number[] {
  const pattern = kind === SyntaxKind.ForOfStatement ? /\bfor\s*\(\s*(?:const|let|var)\s+\w+\s+of\b/g :
    kind === SyntaxKind.ForInStatement ? /\bfor\s*\(\s*(?:const|let|var)\s+\w+\s+in\b/g :
    kind === SyntaxKind.SwitchStatement ? /\bswitch\b/g : /\bcatch\b/g;
  return Array.from(source.matchAll(pattern), match => match.index!);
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
  expect(readFunctionControlFlowSlot(0, nodesOfKind(table, SyntaxKind.ForOfStatement)[0], ctx)).toBe(0);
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
  expect(readFunctionControlFlowSlot(0, nodesOfKind(table, SyntaxKind.ForInStatement)[0], ctx)).toBe(0);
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
  expect(loops.map(node => readFunctionControlFlowSlot(0, node, ctx))).toEqual([0, 0, 0]);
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
  const plannedSlot = (node: number) => readFunctionControlFlowSlot(0, node, ctx);
  expect(ctx.funcControlFlowSlotCounts[0]).toBe(5);
  expect(plannedSlot(forOf[0])).toBe(0);
  expect(plannedSlot(forIn[0])).toBe(2);
});

test("function frames keep local, control-flow, and spill ranges disjoint", () => {
  const ctx = createContext();
  createFunctionFrameLayout(2, 1, 3, ctx);

  expect(ctx.functionFrameLocalSlotCount).toBe(2);
  expect(ctx.functionFrameControlFlowSlotCount).toBe(3);
  expect(ctx.functionFrameSpillSlotCount).toBe(1);
  expect(ctx.functionFrameSlotCount).toBe(6);
  expect(controlFlowFrameOffset(0, ctx)).toBe(localFrameOffset(1, ctx) - 8);
  expect(spillFrameSlotOffset(0, ctx)).toBe(controlFlowFrameOffset(2, ctx) - 8);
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
  expect(readFunctionControlFlowSlot(0, switches[0], ctx)).toBe(0);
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
  const plannedSlot = (node: number) => readFunctionControlFlowSlot(0, node, ctx);
  expect(ctx.funcControlFlowSlotCounts[0]).toBe(2);
  expect(switches.map(node => plannedSlot(node))).toEqual([0, 1, 0]);
});

test("catch bindings receive function-local frame storage", () => {
  const { ctx } = compile(`function caught(): number { try { throw 1; } catch (error) { return error; } return 0; }`);
  const allocation = ctx.funcRegisterAllocations[0];
  expect(ctx.funcLocalCounts[0]).toBe(1);
  expect(allocation).toBeDefined();
  expect(allocation.registers.size + allocation.spillSlots.size).toBeGreaterThan(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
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
