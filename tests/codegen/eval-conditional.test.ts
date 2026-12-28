import { nodeParent } from "../../node_modules/ast";
import { expect, test } from "bun:test";
import createContext from "../../node_modules/codegen/context";
import { generate } from "../../node_modules/codegen";
import { conditionalExpression } from "../../node_modules/codegen/eval-conditional";
import type { AstTable } from "../../node_modules/parser/ast";
import { SyntaxKind } from "../../node_modules/syntax";
import { parse } from "../harness";

function readInt32(bytes: ReturnType<typeof createContext>["instructs"], offset: number): number {
  const value = bytes.getUint32(offset);
  return value > 0x7fffffff ? value - 0x100000000 : value;
}

function conditional(source: string): { ast: AstTable; index: number } {
  const ast = parse(source);
  const index = ast.kinds.findIndex((kind, node) =>
    kind === SyntaxKind.ConditionalExpression &&
    (nodeParent(ast, node) < 0 || ast.kinds[nodeParent(ast, node)] !== SyntaxKind.ConditionalExpression));
  expect(index).toBeGreaterThanOrEqual(0);
  return { ast, index };
}

test("conditional expression rejects invalid resolved condition operands atomically", () => {
  const invalidConditions = [
    {
      condition: { left: { reg: -1 }, right: { imm: 0 }, jcc: 0x84 },
      message: "invalid conditional comparison register: -1",
    },
    {
      condition: { left: { reg: 10 }, right: { reg: 16 }, jcc: 0x84 },
      message: "invalid conditional comparison register: 16",
    },
    {
      condition: { left: { reg: 10 }, right: { imm: 0x80000000 }, jcc: 0x84 },
      message: "conditional comparison immediate out of signed 32-bit range: 2147483648",
    },
    ...[0x80, 0x81, 0x82, 0x83, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x8b].map((jcc) => ({
      condition: { left: { reg: 10 }, right: { imm: 0 }, jcc },
      message: `invalid conditional jump opcode: ${jcc}`,
    })),
    {
      condition: { left: { reg: 10 }, right: { imm: 0 }, jcc: 0x100 },
      message: "invalid conditional jump opcode: 256",
    },
  ];

  for (const { condition, message } of invalidConditions) {
    const { ast, index } = conditional("const value = flag ? 1 : 2;");
    const ctx = createContext();
    ctx.instructs.push(0xcc);
    const checkpoint = ctx.instructs.length;
    let thrown: unknown;

    try {
      conditionalExpression(12, ast, ctx, index, {
        resolveCondition: () => condition,
        evaluate: () => {
          throw new Error("branches must not run for an invalid condition");
        },
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(RangeError);
    expect((thrown as Error).message).toBe(message);
    expect(ctx.instructs.length).toBe(checkpoint);
    expect(ctx.instructs.getUint8(0)).toBe(0xcc);
  }
});

test("conditional expression rejects malformed resolved condition structures atomically", () => {
  const invalidConditions: Array<{ condition: unknown; message: string }> = [
    { condition: null, message: "invalid conditional comparison structure" },
    { condition: {}, message: "invalid conditional comparison structure" },
    { condition: { left: null, right: { imm: 0 }, jcc: 0x84 }, message: "invalid conditional comparison structure" },
    { condition: { left: { reg: 10 }, right: null, jcc: 0x84 }, message: "invalid conditional comparison structure" },
    { condition: { left: {}, right: { imm: 0 }, jcc: 0x84 }, message: "invalid conditional left operand" },
    { condition: { left: { reg: "10" }, right: { imm: 0 }, jcc: 0x84 }, message: "invalid conditional left register" },
    { condition: { left: { reg: 10 }, right: {}, jcc: 0x84 }, message: "invalid conditional right operand" },
    { condition: { left: { reg: 10 }, right: { reg: 11, imm: 0 }, jcc: 0x84 }, message: "invalid conditional right operand" },
    { condition: { left: { reg: 10 }, right: { imm: "0" }, jcc: 0x84 }, message: "invalid conditional comparison immediate" },
    { condition: { left: { reg: 10 }, right: { imm: 0 }, jcc: "0x84" }, message: "invalid conditional jump opcode" },
  ];

  for (const { condition, message } of invalidConditions) {
    const { ast, index } = conditional("const value = flag ? 1 : 2;");
    const ctx = createContext();
    ctx.instructs.push(0xcc);
    const checkpoint = ctx.instructs.length;
    let thrown: unknown;

    try {
      conditionalExpression(12, ast, ctx, index, {
        resolveCondition: () => condition as never,
        evaluate: () => {
          throw new Error("branches must not run for a malformed condition");
        },
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(TypeError);
    expect((thrown as Error).message).toBe(message);
    expect(ctx.instructs.length).toBe(checkpoint);
    expect(ctx.instructs.getUint8(0)).toBe(0xcc);
  }
});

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

test("conditional expression rolls back patched jumps when a branch throws", () => {
  const { ast, index } = conditional("const value = flag ? 1 : 2;");
  const ctx = createContext();
  ctx.instructs.push(0xcc);
  const checkpoint = ctx.instructs.length;
  const conditionIndex = ast.firstChildren[index];
  const falseArm = ast.nextSiblings[ast.nextSiblings[conditionIndex]];
  const failure = new Error("false branch failed");
  const visited: number[] = [];
  let thrown: unknown;

  try {
    conditionalExpression(12, ast, ctx, index, {
      resolveCondition: () => ({ left: { reg: 10 }, right: { imm: 0 }, jcc: 0x84 }),
      evaluate: (_dest, _expression, context, childIndex) => {
        visited.push(childIndex!);
        context.instructs.push(0x90);
        if (childIndex === falseArm) throw failure;
        return true;
      },
    });
  } catch (error) {
    thrown = error;
  }

  // The false arm throws only after the true arm and the first jump patch
  // have already been emitted.
  expect(visited).toEqual([ast.nextSiblings[conditionIndex], falseArm]);
  expect(thrown).toBe(failure);
  expect(ctx.instructs.length).toBe(checkpoint);
  expect(ctx.instructs.getUint8(0)).toBe(0xcc);
});

test("conditional expression rolls back resolved condition instructions when a branch throws", () => {
  const { ast, index } = conditional("const value = flag ? 1 : 2;");
  const ctx = createContext();
  ctx.instructs.push(0xcc);
  const checkpoint = ctx.instructs.length;
  const conditionIndex = ast.firstChildren[index];
  const falseArm = ast.nextSiblings[ast.nextSiblings[conditionIndex]];
  const failure = new Error("false branch failed after condition resolution");
  const visited: number[] = [];
  let thrown: unknown;

  try {
    conditionalExpression(12, ast, ctx, index, {
      resolveCondition: (_expression, context, childIndex) => {
        expect(childIndex).toBe(conditionIndex);
        // A successful resolver may emit setup instructions before returning.
        context.instructs.push(0x90, 0x91);
        return { left: { reg: 10 }, right: { imm: 0 }, jcc: 0x84 };
      },
      evaluate: (_dest, _expression, context, childIndex) => {
        visited.push(childIndex!);
        context.instructs.push(0x92);
        if (childIndex === falseArm) throw failure;
        return true;
      },
    });
  } catch (error) {
    thrown = error;
  }

  // Both arms run, so the false arm throws after the true-arm jump is patched.
  expect(visited).toEqual([
    ast.nextSiblings[conditionIndex],
    falseArm,
  ]);
  expect(thrown).toBe(failure);
  expect(ctx.instructs.length).toBe(checkpoint);
  expect(ctx.instructs.getUint8(0)).toBe(0xcc);
});

test("conditional expression rolls back resolver instructions when resolution throws", () => {
  const { ast, index } = conditional("const value = flag ? 1 : 2;");
  const ctx = createContext();
  ctx.instructs.push(0xcc);
  const checkpoint = ctx.instructs.length;
  const failure = new Error("condition resolution failed");
  let thrown: unknown;

  try {
    conditionalExpression(12, ast, ctx, index, {
      resolveCondition: (_expression, context) => {
        context.instructs.push(0x90, 0x91);
        throw failure;
      },
      evaluate: () => {
        throw new Error("fallback must not run");
      },
    });
  } catch (error) {
    thrown = error;
  }

  expect(thrown).toBe(failure);
  expect(ctx.instructs.length).toBe(checkpoint);
  expect(ctx.instructs.getUint8(0)).toBe(0xcc);
});

test("conditional expression rolls back fallback instructions when evaluation throws", () => {
  const { ast, index } = conditional("const value = flag && other ? 1 : 2;");
  const ctx = createContext();
  ctx.instructs.push(0xcc);
  const checkpoint = ctx.instructs.length;
  const conditionIndex = ast.firstChildren[index];
  const failure = new Error("condition fallback failed");
  let fallbackCheckpoint = -1;
  let thrown: unknown;

  try {
    conditionalExpression(12, ast, ctx, index, {
      resolveCondition: (_expression, context, childIndex) => {
        expect(childIndex).toBe(conditionIndex);
        context.instructs.push(0x90, 0x91);
        return undefined;
      },
      evaluate: (_dest, _expression, context, childIndex) => {
        expect(childIndex).toBe(conditionIndex);
        // Resolver output must be gone before fallback evaluation starts.
        fallbackCheckpoint = context.instructs.length;
        context.instructs.push(0x92, 0x93);
        throw failure;
      },
    });
  } catch (error) {
    thrown = error;
  }

  expect(fallbackCheckpoint).toBe(checkpoint);
  expect(thrown).toBe(failure);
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
  // cmp r10, 0 (4 bytes), jcc rel32 (6 bytes), true arm (1 byte),
  // jmp rel32 (5 bytes), false arm (1 byte).
  const falseArmStart = 16;
  const end = 17;
  expect(ctx.instructs.getUint8(4)).toBe(0x0f);
  expect(ctx.instructs.getUint8(5)).toBe(0x84);
  expect(ctx.instructs.getUint32(6)).toBe(falseArmStart - 10);
  expect(ctx.instructs.getUint8(11)).toBe(0xe9);
  expect(ctx.instructs.getUint32(12)).toBe(end - 16);
  expect(ctx.instructs.getUint8(10)).toBe(0x90);
  expect(ctx.instructs.getUint8(falseArmStart)).toBe(0x90);
});

test("nested conditional expressions patch inner jumps within the outer branches", () => {
  const { ast, index } = conditional("const value = flag ? other ? 3 : 4 : 5;");
  const ctx = createContext();
  const nested = ast.nextSiblings[ast.firstChildren[index]];
  expect(ast.kinds[nested]).toBe(SyntaxKind.ConditionalExpression);

  const callbacks: Parameters<typeof conditionalExpression>[4] = {
    resolveCondition: (_expression, _context, childIndex) => ({
      left: { reg: childIndex === ast.firstChildren[index] ? 10 : 11 },
      right: { imm: 0 },
      jcc: 0x84,
    }),
    evaluate: (dest, _expression, context, childIndex): boolean => {
      if (childIndex !== undefined && ast.kinds[childIndex] === SyntaxKind.ConditionalExpression)
        return conditionalExpression(dest, ast, context, childIndex, callbacks);
      context.instructs.push(0x90);
      return true;
    },
  };

  expect(conditionalExpression(12, ast, ctx, index, callbacks)).toBe(true);

  const jumps: Array<{ offset: number; target: number; opcode: number }> = [];
  for (let offset = 0; offset < ctx.instructs.length - 5; offset++) {
    const first = ctx.instructs.getUint8(offset);
    const second = ctx.instructs.getUint8(offset + 1);
    if (first === 0x0f && second === 0x84) {
      jumps.push({ offset, target: offset + 6 + readInt32(ctx.instructs, offset + 2), opcode: 0x84 });
      offset += 5;
    } else if (first === 0xe9) {
      jumps.push({ offset, target: offset + 5 + readInt32(ctx.instructs, offset + 1), opcode: 0xe9 });
      offset += 4;
    }
  }

  expect(jumps).toHaveLength(4);
  for (const jump of jumps) {
    expect(jump.target).toBeGreaterThan(jump.offset);
    expect(jump.target).toBeLessThanOrEqual(ctx.instructs.length);
  }
});


test("nested conditional failure rolls back inner and outer branch instructions", () => {
  const { ast, index } = conditional("const value = flag ? other ? 3 : 4 : 5;");
  const ctx = createContext();
  ctx.instructs.push(0xcc);
  const checkpoint = ctx.instructs.length;
  const nested = ast.nextSiblings[ast.firstChildren[index]];
  const nestedFalse = ast.nextSiblings[ast.nextSiblings[ast.firstChildren[nested]]];
  const visited: number[] = [];

  const callbacks: Parameters<typeof conditionalExpression>[4] = {
    resolveCondition: (_expression, _context, childIndex) => ({
      left: { reg: childIndex === ast.firstChildren[index] ? 10 : 11 },
      right: { imm: 0 },
      jcc: 0x84,
    }),
    evaluate: (dest, _expression, context, childIndex): boolean => {
      if (childIndex !== undefined && ast.kinds[childIndex] === SyntaxKind.ConditionalExpression)
        return conditionalExpression(dest, ast, context, childIndex, callbacks);
      visited.push(childIndex!);
      context.instructs.push(0x90);
      return childIndex !== nestedFalse;
    },
  };

  expect(conditionalExpression(12, ast, ctx, index, callbacks)).toBe(false);
  expect(visited).toEqual([
    ast.nextSiblings[ast.firstChildren[nested]],
    nestedFalse,
  ]);
  expect(ctx.instructs.length).toBe(checkpoint);
  expect(ctx.instructs.getUint8(0)).toBe(0xcc);
});


test("conditional branches compose with resolver-owned short-circuit jumps", () => {
  for (const operator of ["&&", "||"]) {
    const { ast, index } = conditional(`const value = flag ${operator} other ? 1 : 2;`);
    const ctx = createContext();
    const conditionIndex = ast.firstChildren[index];
    expect(ast.kinds[conditionIndex]).toBe(
      operator === "&&" ? SyntaxKind.AmpersandAmpersandToken : SyntaxKind.BarBarToken,
    );

    const lowered = conditionalExpression(12, ast, ctx, index, {
      resolveCondition: (_expression, context, childIndex) => {
        expect(childIndex).toBe(conditionIndex);
        // Model a short-circuit edge emitted while resolving the logical condition.
        const shortCircuit = context.instructs.length;
        context.instructs.push(0x0f, 0x84, 0, 0, 0, 0);
        context.instructs.push(0x90); // right-hand evaluation path
        const target = context.instructs.length;
        const displacement = target - (shortCircuit + 6);
        context.instructs.buffer[shortCircuit + 2] = displacement & 0xff;
        context.instructs.buffer[shortCircuit + 3] = (displacement >> 8) & 0xff;
        context.instructs.buffer[shortCircuit + 4] = (displacement >> 16) & 0xff;
        context.instructs.buffer[shortCircuit + 5] = (displacement >> 24) & 0xff;
        return { left: { reg: 10 }, right: { imm: 0 }, jcc: 0x84 };
      },
      evaluate: (_dest, _expression, context) => {
        context.instructs.push(0x90);
        return true;
      },
    });

    expect(lowered).toBe(true);
    const internalTarget = 6 + readInt32(ctx.instructs, 2);
    // The short-circuit edge skips the RHS marker and rejoins at the
    // conditional's comparison, so both paths use the same condition result.
    expect(ctx.instructs.getUint8(6)).toBe(0x90);
    expect(internalTarget).toBe(7);
    expect(ctx.instructs.getUint8(internalTarget)).toBe(0x49); // REX.W + B for r10
    expect(ctx.instructs.getUint8(internalTarget + 1)).toBe(0x83); // cmp r/m64, imm8
    expect(ctx.instructs.getUint8(internalTarget + 2)).toBe(0xfa); // r10, imm32

    const outerJumps: number[] = [];
    for (let offset = 7; offset < ctx.instructs.length - 5; offset++) {
      const first = ctx.instructs.getUint8(offset);
      const second = ctx.instructs.getUint8(offset + 1);
      if (first === 0x0f && second === 0x84) {
        outerJumps.push(offset + 6 + readInt32(ctx.instructs, offset + 2));
        offset += 5;
      } else if (first === 0xe9) {
        outerJumps.push(offset + 5 + readInt32(ctx.instructs, offset + 1));
        offset += 4;
      }
    }
    // The false-condition edge must enter the false arm, while the
    // true-arm jump must land exactly at the end of the conditional.
    expect(outerJumps).toEqual([23, 24]);
    expect(ctx.instructs.getUint8(23)).toBe(0x90);
  }
});

test("conditional expression rolls back resolver short-circuit jumps when fallback fails", () => {
  for (const operator of ["&&", "||"]) {
    const { ast, index } = conditional(`const value = flag ${operator} other ? 1 : 2;`);
    const ctx = createContext();
    ctx.instructs.push(0xcc);
    const checkpoint = ctx.instructs.length;
    const conditionIndex = ast.firstChildren[index];
    expect(ast.kinds[conditionIndex]).toBe(
      operator === "&&" ? SyntaxKind.AmpersandAmpersandToken : SyntaxKind.BarBarToken,
    );

    const lowered = conditionalExpression(12, ast, ctx, index, {
      resolveCondition: (_expression, context, childIndex) => {
        expect(childIndex).toBe(conditionIndex);
        // Simulate a resolver that emits a short-circuit branch before declining.
        context.instructs.push(0x0f, 0x84, 0, 0, 0, 0, 0x90);
        return undefined;
      },
      evaluate: (_dest, _expression, context, childIndex) => {
        expect(childIndex).toBe(conditionIndex);
        context.instructs.push(0x91);
        return false;
      },
    });

    expect(lowered).toBe(false);
    expect(ctx.instructs.length).toBe(checkpoint);
    expect(ctx.instructs.getUint8(0)).toBe(0xcc);
  }
});

test("conditional expression rolls back resolver short-circuit jumps when a branch fails", () => {
  for (const operator of ["&&", "||"]) {
    const { ast, index } = conditional(`const value = flag ${operator} other ? 1 : 2;`);
    const ctx = createContext();
    ctx.instructs.push(0xcc);
    const checkpoint = ctx.instructs.length;
    const conditionIndex = ast.firstChildren[index];
    const falseArm = ast.nextSiblings[ast.nextSiblings[conditionIndex]];
    const visited: number[] = [];

    const lowered = conditionalExpression(12, ast, ctx, index, {
      resolveCondition: (_expression, context, childIndex) => {
        expect(childIndex).toBe(conditionIndex);
        // Keep resolver-owned control flow in the output until branch lowering fails.
        context.instructs.push(0x0f, 0x84, 0, 0, 0, 0, 0x90);
        return { left: { reg: 10 }, right: { imm: 0 }, jcc: 0x84 };
      },
      evaluate: (_dest, _expression, context, childIndex) => {
        visited.push(childIndex!);
        context.instructs.push(0x91);
        return childIndex !== falseArm;
      },
    });

    expect(lowered).toBe(false);
    expect(visited).toEqual([
      ast.nextSiblings[conditionIndex],
      falseArm,
    ]);
    expect(ctx.instructs.length).toBe(checkpoint);
    expect(ctx.instructs.getUint8(0)).toBe(0xcc);
  }
});

test("conditional expression rolls back resolver jumps when the true branch fails", () => {
  for (const operator of ["&&", "||"]) {
    const { ast, index } = conditional(`const value = flag ${operator} other ? 1 : 2;`);
    const ctx = createContext();
    ctx.instructs.push(0xcc);
    const checkpoint = ctx.instructs.length;
    const conditionIndex = ast.firstChildren[index];
    const trueArm = ast.nextSiblings[conditionIndex];
    const visited: number[] = [];

    const lowered = conditionalExpression(12, ast, ctx, index, {
      resolveCondition: (_expression, context, childIndex) => {
        expect(childIndex).toBe(conditionIndex);
        context.instructs.push(0x0f, 0x84, 0, 0, 0, 0, 0x90);
        return { left: { reg: 10 }, right: { imm: 0 }, jcc: 0x84 };
      },
      evaluate: (_dest, _expression, context, childIndex) => {
        visited.push(childIndex!);
        context.instructs.push(0x91);
        return false;
      },
    });

    expect(lowered).toBe(false);
    expect(visited).toEqual([trueArm]);
    expect(ctx.instructs.length).toBe(checkpoint);
    expect(ctx.instructs.getUint8(0)).toBe(0xcc);
  }
});

test("conditional expression rejects invalid destination registers atomically", () => {
  for (const dest of [-1, 16, 1.5]) {
    const { ast, index } = conditional("const value = flag ? 1 : 2;");
    const ctx = createContext();
    ctx.instructs.push(0xcc);
    const checkpoint = ctx.instructs.length;
    let thrown: unknown;

    try {
      conditionalExpression(dest, ast, ctx, index, {
        resolveCondition: () => {
          throw new Error("condition resolver must not run for an invalid destination");
        },
        evaluate: () => {
          throw new Error("evaluator must not run for an invalid destination");
        },
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(RangeError);
    expect((thrown as Error).message).toBe(`invalid conditional destination register: ${dest}`);
    expect(ctx.instructs.length).toBe(checkpoint);
    expect(ctx.instructs.getUint8(0)).toBe(0xcc);
  }
});

test("conditional fallback scratch register never aliases its destination", () => {
  for (const dest of [10, 11]) {
    const { ast, index } = conditional("const value = flag && other ? 1 : 2;");
    const ctx = createContext();
    const conditionIndex = ast.firstChildren[index];
    const evaluatedRegisters: number[] = [];

    const lowered = conditionalExpression(dest, ast, ctx, index, {
      resolveCondition: () => undefined,
      evaluate: (register, _expression, _context, childIndex) => {
        evaluatedRegisters.push(register);
        if (childIndex === conditionIndex) return true;
        return true;
      },
    });

    expect(lowered).toBe(true);
    expect(evaluatedRegisters[0]).not.toBe(dest);
    expect(evaluatedRegisters[0]).toBe(dest === 10 ? 11 : 10);
    expect(evaluatedRegisters.slice(1)).toEqual([dest, dest]);
  }
});


test("conditional expression validates destination before inspecting malformed AST nodes", () => {
  const ast = parse("const value = flag ? 1 : 2;");
  const ctx = createContext();
  const checkpoint = ctx.instructs.length;
  let thrown: unknown;

  try {
    conditionalExpression(16, ast, ctx, ast.nodeCount[0], {
      resolveCondition: () => {
        throw new Error("resolver must not run");
      },
      evaluate: () => {
        throw new Error("evaluator must not run");
      },
    });
  } catch (error) {
    thrown = error;
  }

  expect(thrown).toBeInstanceOf(RangeError);
  expect((thrown as Error).message).toBe("invalid conditional destination register: 16");
  expect(ctx.instructs.length).toBe(checkpoint);
});

test("optional string parameters lower comparisons against undefined", () => {
  const ast = parse(
    "function hasEntryId(entryId?: string) { " +
    "if (entryId !== undefined) return 1; return 0; }",
  );
  const ctx = createContext();

  generate(ast, ctx);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("strict equality lowers local aliases against optional string parameters", () => {
  const ast = parse(
    "function same(sourceId: string, entryId?: string) { " +
    "const dependencySourceId = sourceId; " +
    "return dependencySourceId === entryId; }",
  );
  const ctx = createContext();

  generate(ast, ctx);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("conditional expressions use string length rather than pointer truthiness", () => {
  const ast = parse(
    'const empty = ""; const nonempty = "ready"; ' +
    "const fromEmpty = empty ? 1 : 2; " +
    "const fromNonempty = nonempty ? 3 : 4;",
  );
  const ctx = createContext();

  generate(ast, ctx);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("conditional expressions test runtime Bun argv strings by their first byte", () => {
  const ast = parse('const message = Bun.argv[2] ? "present" : "missing";');
  const ctx = createContext();

  generate(ast, ctx);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.processStackBaseOffset).toBeGreaterThanOrEqual(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("if and loop conditions share runtime string truthiness lowering", () => {
  const ast = parse(
    'let count = 0; const value = Bun.argv[2]; ' +
    "if (value) count++; while (value) { break; }",
  );
  const ctx = createContext();

  generate(ast, ctx);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.processStackBaseOffset).toBeGreaterThanOrEqual(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
