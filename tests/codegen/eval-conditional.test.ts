import { expect, test } from "bun:test";
import createContext from "../../src/codegen/context";
import { conditionalExpression } from "../../src/codegen/eval-conditional";
import type { AstTable } from "../../src/parser/ast";
import { SyntaxKind } from "../../src/parser/syntax";
import { parse } from "../harness";

function conditional(source: string): { ast: AstTable; index: number } {
  const ast = parse(source);
  const index = ast.kinds.findIndex((kind) => kind === SyntaxKind.ConditionalExpression);
  expect(index).toBeGreaterThanOrEqual(0);
  return { ast, index };
}

test("conditional expression rolls back both arms when the false arm fails", () => {
  const { ast, index } = conditional("const value = flag ? 1 : 2;");
  const ctx = createContext();
  ctx.instructs.push(0xcc);
  const checkpoint = ctx.instructs.length;
  const visited: number[] = [];
  const condition = { left: { reg: 10 }, right: { imm: 0 }, jcc: 0x84 };

  const lowered = conditionalExpression(12, ast, ctx, index, {
    resolveCondition: (_expression, _context, childIndex) => {
      expect(childIndex).toBe(ast.firstChildren[index]);
      return condition;
    },
    evaluate: (_dest, _expression, context, childIndex) => {
      visited.push(childIndex!);
      context.instructs.push(0x90);
      return childIndex !== ast.nextSiblings[ast.nextSiblings[ast.firstChildren[index]]];
    },
  });

  expect(lowered).toBe(false);
  expect(visited).toEqual([
    ast.nextSiblings[ast.firstChildren[index]],
    ast.nextSiblings[ast.nextSiblings[ast.firstChildren[index]]],
  ]);
  expect(ctx.instructs.length).toBe(checkpoint);
  expect(ctx.instructs.getUint8(0)).toBe(0xcc);
});

test("conditional expression rolls back a failed condition fallback", () => {
  const { ast, index } = conditional("const value = flag ? 1 : 2;");
  const ctx = createContext();
  ctx.instructs.push(0xcc);
  const checkpoint = ctx.instructs.length;

  const lowered = conditionalExpression(12, ast, ctx, index, {
    resolveCondition: (_expression, context) => {
      context.instructs.push(0x90);
      return undefined;
    },
    evaluate: (_dest, _expression, context) => {
      context.instructs.push(0x91);
      return false;
    },
  });

  expect(lowered).toBe(false);
  expect(ctx.instructs.length).toBe(checkpoint);
  expect(ctx.instructs.getUint8(0)).toBe(0xcc);
});

test("conditional expression patches jumps to skip the unselected arm", () => {
  const { ast, index } = conditional("const value = flag ? 1 : 2;");
  const ctx = createContext();
  const condition = { left: { reg: 10 }, right: { imm: 0 }, jcc: 0x84 };
  const lowered = conditionalExpression(12, ast, ctx, index, {
    resolveCondition: () => condition,
    evaluate: (_dest, _expression, context) => {
      context.instructs.push(0x90);
      return true;
    },
  });

  expect(lowered).toBe(true);
  // cmp r10, 0 (7 bytes), jcc rel32 (6 bytes), true arm (1 byte),
  // jmp rel32 (5 bytes), false arm (1 byte).
  const falseArmStart = 19;
  const end = 20;
  expect(ctx.instructs.getUint8(7)).toBe(0x0f);
  expect(ctx.instructs.getUint8(8)).toBe(0x84);
  expect(ctx.instructs.getUint32(9)).toBe(falseArmStart - 13);
  expect(ctx.instructs.getUint8(14)).toBe(0xe9);
  expect(ctx.instructs.getUint32(15)).toBe(end - 19);
  expect(ctx.instructs.getUint8(13)).toBe(0x90);
  expect(ctx.instructs.getUint8(falseArmStart)).toBe(0x90);
});
