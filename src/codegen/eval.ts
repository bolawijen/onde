import type * as ts from "typescript";
import { SyntaxKind, syntaxKindName } from "../parser/syntax";
import { CompilerContext } from "./context";
import { readIntern, readUtf8, writeIntern } from "../name";
import { writeU32 } from "./args";
import {
  Operand, cmpJccFalse, AddImm, AddReg, Cmp, DivMod, ImulImm,
  ImulReg, JccFalse, Jmp, LoadByte, LoadElem, LoadElemIndexed,
  movImm, MovReg, Neg, PopReg, PushReg,
  MovFloatImm, FloatNeg, StoreElem, StoreElemImm,
  SubImm, SubReg, patchJump,
} from "./control-flow";
import { BinOp, CmpOp, binOpOf, cmpOpOf, compoundOpOf, swapCmp } from "./ops";
import {
  allocArray, allocBlob, allocTypedArray, allocTypedArrayByName, BlobCall, DataAddr, StringAddr,
  evalString, getBlob, getBuffer, blobLength, blobType, bufferLength, bufferSize, bufferSigned, numericLiteral, internBytes,
} from "./tables";
import { funcIndex } from "./functions";
import { readNameId, writeNameId } from "../name";
import { warnUnsupported } from "../diagnostic";
import { FloatAssignment, FloatValue, isFloatExpression } from "./arith";
import { objectAccess, objectAssignments, initializeObject, allocateObject, storeObjectProperty } from "./object";
import { initializeArray, BufferLoad, BufferStore } from "./array";
import { emitStringChar } from "./string";
import { registerObjectLiteral } from "./object-literal";
import { AstTable } from "../parser/ast";

// Scratch registers used to materialise intermediate results. Variables live
// in r12+, so rax/r10/r11 are free for temporaries (r11 doubles as a nested
// right-hand-side slot, r10 holds a divisor for the implicit-division form).
export const R_RAX = 0;
const R_R10 = 10;
const R_R11 = 11;

function literalNullishness(expr: ts.Expression): boolean | undefined {
  if (expr.kind === SyntaxKind.ParenthesizedExpression)
    return literalNullishness((expr as ts.ParenthesizedExpression).expression);
  if (expr.kind === SyntaxKind.NullKeyword) return true;
  if (expr.kind === SyntaxKind.Identifier && (expr as ts.Identifier).text === "undefined") return true;
  if ([
    SyntaxKind.StringLiteral, SyntaxKind.NoSubstitutionTemplateLiteral, SyntaxKind.NumericLiteral,
    SyntaxKind.TrueKeyword, SyntaxKind.FalseKeyword, SyntaxKind.ArrayLiteralExpression,
    SyntaxKind.ObjectLiteralExpression, SyntaxKind.FunctionExpression, SyntaxKind.ArrowFunction,
  ].includes(expr.kind)) return false;
  return undefined;
}

import { bunArgIndex, containsDivMod, BunArg, NativeCall, NativeUserCall, evalCall as lowerCall } from "./calls";
import { nativeTypeof, typeofExpression } from "./calls";
import { resolveCondition as resolveConditionImpl, resolveOperand } from "./conditions";

// Evaluate `expr` and leave its value in register `dest`.
function astText(table: AstTable, index: number): string {
  return readUtf8(table.source, table.starts[index], table.lengths[index]);
}

function astArgvIndex(table: AstTable, index: number): number | undefined {
  if (table.kinds[index] !== SyntaxKind.ElementAccessExpression) return undefined;
  const base = table.firstChildren[index];
  const argument = table.nextSiblings[base];
  if (table.kinds[base] !== SyntaxKind.PropertyAccessExpression || table.kinds[argument] !== SyntaxKind.NumericLiteral)
    return undefined;
  const object = table.firstChildren[base];
  const property = table.nextSiblings[object];
  if (astText(table, object) !== "Bun" || astText(table, property) !== "argv") return undefined;
  const value = Number(astText(table, argument));
  return Number.isSafeInteger(value) && value >= 2 ? value : undefined;
}

function emitArgvStringEquals(dest: number, table: AstTable, argvIndex: number, literalIndex: number, ctx: CompilerContext): boolean {
  if (dest === R_R10 || dest === R_R11) return false;
  const literal = astText(table, literalIndex);
  if (table.kinds[literalIndex] !== SyntaxKind.StringLiteral || literal.length < 2 ||
      literal[0] !== '"' && literal[0] !== "'" || literal[literal.length - 1] !== literal[0]) return false;
  const value = literal.slice(1, -1);
  BunArg(R_R10, argvIndex, ctx);
  const mismatches: number[] = [];
  for (let i = 0; i < value.length; i++) {
    LoadByte(R_R11, R_R10, i, ctx);
    Cmp({ reg: R_R11 }, { imm: value.charCodeAt(i) }, ctx);
    mismatches.push(JccFalse(cmpJccFalse(CmpOp.Eq), ctx));
  }
  LoadByte(R_R11, R_R10, value.length, ctx);
  Cmp({ reg: R_R11 }, { imm: 0 }, ctx);
  mismatches.push(JccFalse(cmpJccFalse(CmpOp.Eq), ctx));
  movImm(dest, 1, ctx);
  const done = Jmp(ctx);
  for (const mismatch of mismatches) patchJump(mismatch, ctx.instructs.length, ctx);
  movImm(dest, 0, ctx);
  patchJump(done, ctx.instructs.length, ctx);
  return true;
}

function ExprImpl(dest: number, expr: ts.Expression | AstTable, ctx: CompilerContext, index = -1): boolean {
  const table = index >= 0 ? expr as AstTable : undefined;
  const kind = table ? table.kinds[index] : (expr as ts.Expression).kind;
  switch (kind) {
    case SyntaxKind.TypeOfExpression: {
      const type = table
        ? nativeTypeof(table, table.firstChildren[index], ctx)
        : typeofExpression((expr as ts.TypeOfExpression).expression, ctx);
      if (type === undefined) return false;
      StringAddr(dest, type, ctx);
      return true;
    }
    case SyntaxKind.StringLiteral: {
      const text = table ? astText(table, index).slice(1, -1) : (expr as ts.StringLiteral).text;
      StringAddr(dest, text.replace(/\\([\\'"nrt0])/g, (_, char: string) => ({ n: "\n", r: "\r", t: "\t", "0": "\0" } as Record<string, string>)[char] ?? char), ctx);
      return true;
    }
    case SyntaxKind.NoSubstitutionTemplateLiteral: {
      const text = table ? astText(table, index).slice(1, -1) : (expr as ts.NoSubstitutionTemplateLiteral).text;
      StringAddr(dest, text, ctx);
      return true;
    }
    case SyntaxKind.NumericLiteral:
      {
        const value = Number(table ? astText(table, index) : (expr as ts.NumericLiteral).text);
        if (Number.isSafeInteger(value)) movImm(dest, value, ctx);
        else MovFloatImm(dest, value, ctx);
      }
      return true;

    case SyntaxKind.TrueKeyword:
      movImm(dest, 1, ctx);
      return true;

    case SyntaxKind.FalseKeyword:
      movImm(dest, 0, ctx);
      return true;

    case SyntaxKind.ArrayLiteralExpression:
      return true;

    case SyntaxKind.ObjectLiteralExpression:
      if (table) return registerObjectLiteral(table, index, ctx) !== undefined;
      return true;

    case SyntaxKind.ParenthesizedExpression:
      return table
        ? ExprImpl(dest, table, ctx, table.firstChildren[index])
        : Expr(dest, (expr as ts.ParenthesizedExpression).expression, ctx);

    case SyntaxKind.PrefixUnaryExpression: {
      if (table) {
        const operand = table.firstChildren[index];
        const isMinus = table.operatorStarts[index] >= 0 && table.source.getUint8(table.operatorStarts[index]) === 0x2d;
        if (isMinus && table.kinds[operand] === SyntaxKind.NumericLiteral) {
          const value = -Number(astText(table, operand));
          if (Number.isSafeInteger(value)) {
            movImm(dest, value, ctx);
            return true;
          } else {
            MovFloatImm(dest, value, ctx);
            return true;
          }
        }
        if (Expr(dest, table, ctx, operand)) {
          if (isMinus) Neg(dest, ctx);
          return true;
        }
        return false;
      }
      const ue = expr as ts.PrefixUnaryExpression;
      if (ue.operator === SyntaxKind.MinusToken) {
        const literal = ue.operand.kind === SyntaxKind.NumericLiteral
          ? Number((ue.operand as ts.NumericLiteral).text) : undefined;
        if (literal !== undefined && (!Number.isSafeInteger(literal) || Object.is(literal, 0))) {
          MovFloatImm(dest, literal, ctx);
          FloatNeg(dest, ctx);
          return true;
        }
        if (isFloatExpression(ue.operand, ctx) && Expr(dest, ue.operand, ctx)) {
          FloatNeg(dest, ctx);
          return true;
        }
        if (Expr(dest, ue.operand, ctx)) {
          Neg(dest, ctx);
          return true;
        }
      }
      return false;
    }

    case SyntaxKind.Identifier: {
      const name = table ? astText(table, index) : (expr as ts.Identifier).text;
      if (name === "undefined") {
        movImm(dest, 0, ctx);
        return true;
      }
      const reg = readNameId(readIntern(name, ctx), ctx);
      if (reg === undefined) return false;
      if (reg !== dest) MovReg(dest, reg, ctx);
      return true;
    }

    case SyntaxKind.BinaryExpression: {
      if (table) {
        const left = table.firstChildren[index];
        const right = table.nextSiblings[left];
        const operator = readUtf8(table.source, table.operatorStarts[index], table.operatorLengths[index]);
        if (operator === "===" || operator === "==") {
          const leftArgv = astArgvIndex(table, left);
          const rightArgv = astArgvIndex(table, right);
          if (leftArgv !== undefined && table.kinds[right] === SyntaxKind.StringLiteral)
            return emitArgvStringEquals(dest, table, leftArgv, right, ctx);
          if (rightArgv !== undefined && table.kinds[left] === SyntaxKind.StringLiteral)
            return emitArgvStringEquals(dest, table, rightArgv, left, ctx);
        }
        if (operator !== "??") return false;
        if (table.kinds[left] === SyntaxKind.Identifier && astText(table, left) === "undefined")
          return ExprImpl(dest, table, ctx, right);
        if (table.kinds[left] === SyntaxKind.StringLiteral || table.kinds[left] === SyntaxKind.NumericLiteral)
          return ExprImpl(dest, table, ctx, left);
        if (!ExprImpl(dest, table, ctx, left)) return false;
        Cmp({ reg: dest }, { imm: 0 }, ctx);
        const fallback = JccFalse(cmpJccFalse(CmpOp.Ne), ctx);
        const done = Jmp(ctx);
        patchJump(fallback, ctx.instructs.length, ctx);
        if (!ExprImpl(dest, table, ctx, right)) return false;
        patchJump(done, ctx.instructs.length, ctx);
        return true;
      }
      const be = expr as ts.BinaryExpression;
      if (isFloatExpression(be, ctx)) {
        if (!FloatValue(be, ctx, Expr, lowerCall)) return false;
        if (dest !== R_RAX) MovReg(dest, R_RAX, ctx);
        return true;
      }
      if (be.operatorToken.kind === SyntaxKind.QuestionQuestionToken) {
        const leftNullish = literalNullishness(be.left);
        if (leftNullish === true) return Expr(dest, be.right, ctx);
        if (leftNullish === false) return Expr(dest, be.left, ctx);
        if (!Expr(dest, be.left, ctx)) return false;
        Cmp({ reg: dest }, { imm: 0 }, ctx);
        const useFallback = JccFalse(cmpJccFalse(CmpOp.Ne), ctx);
        const done = Jmp(ctx);
        patchJump(useFallback, ctx.instructs.length, ctx);
        if (!Expr(dest, be.right, ctx)) return false;
        patchJump(done, ctx.instructs.length, ctx);
        return true;
      }
      const op = binOpOf(be.operatorToken.kind);
      if (op === undefined) return false;
      if (!Expr(dest, be.left, ctx)) return false;
      return ApplyOp(dest, op, be.right, ctx);
    }

    case SyntaxKind.ConditionalExpression: {
      if (table) {
        const conditionIndex = table.firstChildren[index];
        const whenTrue = table.nextSiblings[conditionIndex];
        const whenFalse = table.nextSiblings[whenTrue];
        const condition = resolveCondition(table, ctx, conditionIndex);
        if (!condition) return false;
        Cmp(condition.left, condition.right, ctx);
        const otherwise = JccFalse(condition.jcc, ctx);
        if (!ExprImpl(dest, table, ctx, whenTrue)) return false;
        const done = Jmp(ctx);
        patchJump(otherwise, ctx.instructs.length, ctx);
        if (!ExprImpl(dest, table, ctx, whenFalse)) return false;
        patchJump(done, ctx.instructs.length, ctx);
        return true;
      }
      const conditional = expr as ts.ConditionalExpression;
      const condition = resolveCondition(conditional.condition, ctx);
      if (!condition) return false;
      Cmp(condition.left, condition.right, ctx);
      const otherwise = JccFalse(condition.jcc, ctx);
      if (!Expr(dest, conditional.whenTrue, ctx)) return false;
      const done = Jmp(ctx);
      patchJump(otherwise, ctx.instructs.length, ctx);
      if (!Expr(dest, conditional.whenFalse, ctx)) return false;
      patchJump(done, ctx.instructs.length, ctx);
      return true;
    }

    case SyntaxKind.CallExpression: {
      if (table)
        return NativeUserCall(dest, table, index, ctx, (target, source, argument) => ExprImpl(target, source, ctx, argument)) ||
          NativeCall(dest, table, index, ctx);
      const result = lowerCall(expr as ts.CallExpression, ctx, Expr);
      if (result === undefined) return false;
      if (result !== dest) MovReg(dest, result, ctx);
      return true;
    }

    case SyntaxKind.PropertyAccessExpression: {
      if (table) {
        const obj = table.firstChildren[index];
        const prop = table.nextSiblings[obj];
        if (table.kinds[obj] === SyntaxKind.Identifier && astText(table, prop) === "length") {
          const name = astText(table, obj);
          const buf = getBuffer(name, ctx);
          if (buf !== -1) {
            movImm(dest, bufferLength(buf, ctx), ctx);
            return true;
          }
        }
        return false;
      }
      const pa = expr as ts.PropertyAccessExpression;
      const access = objectAccess(pa, ctx);
      if (access) {
        LoadElem(dest, access.base, access.offset, 8, false, ctx);
        return true;
      }
      if (pa.expression.kind === SyntaxKind.Identifier) {
        const blob = getBlob((pa.expression as ts.Identifier).text, ctx);
        if (blob !== -1) {
          if (pa.name.text === "size") { movImm(dest, blobLength(blob, ctx), ctx); return true; }
          if (pa.name.text === "type") {
            // Accommodated only when a type was given; otherwise a no-op zero.
            const type = blobType(blob, ctx);
            if (type >= 0) DataAddr(dest, type, ctx);
            else movImm(dest, 0, ctx);
            return true;
          }
        }
      }
      if (pa.name.text === "length") {
        if (pa.expression.kind === SyntaxKind.Identifier) {
          const buf = getBuffer((pa.expression as ts.Identifier).text, ctx);
          if (buf !== -1) { movImm(dest, bufferLength(buf, ctx), ctx); return true; }
        }
        const str = evalString(pa.expression, ctx);
        if (str !== null) { movImm(dest, [...str].length, ctx); return true; }
      }
      return false;
    }

    case SyntaxKind.ElementAccessExpression: {
      if (table) {
        const argvIndex = astArgvIndex(table, index);
        if (argvIndex !== undefined) {
          BunArg(dest, argvIndex, ctx);
          return true;
        }
        const obj = table.firstChildren[index];
        const arg = table.nextSiblings[obj];
        if (table.kinds[obj] === SyntaxKind.Identifier) {
          const name = astText(table, obj);
          const buf = getBuffer(name, ctx);
          if (buf !== -1) {
            const size = bufferSize(buf, ctx);
            const signed = bufferSigned(buf, ctx);
            const reg = readNameId(buf, ctx);
            if (reg !== undefined) {
              if (table.kinds[arg] === SyntaxKind.NumericLiteral) {
                const slot = Number(astText(table, arg));
                LoadElem(dest, reg, slot * size, size, signed, ctx);
                return true;
              } else if (table.kinds[arg] === SyntaxKind.Identifier) {
                const idxReg = readNameId(readIntern(astText(table, arg), ctx), ctx);
                if (idxReg !== undefined) {
                  const idx = dest === 10 ? 11 : 10;
                  MovReg(idx, idxReg, ctx);
                  LoadElemIndexed(dest, reg, idx, size, signed, ctx);
                  return true;
                }
              }
            }
          }
        }
        return false;
      }
      const ea = expr as ts.ElementAccessExpression;
      const argvIndex = bunArgIndex(expr);
      if (argvIndex !== undefined) {
        BunArg(dest, argvIndex, ctx);
        return true;
      }
      if (ea.expression.kind === SyntaxKind.Identifier) {
        const name = (ea.expression as ts.Identifier).text;
        const buf = getBuffer(name, ctx);
        if (buf !== -1) return BufferLoad(dest, name, ea.argumentExpression, buf, ctx);
      }
      const str = evalString(ea.expression, ctx);
      if (str !== null) return StringChar(dest, str, ea.argumentExpression, ctx);
      return false;
    }
  }
  return false;
}

export function Expr(dest: number, expr: ts.Expression | AstTable, ctx: CompilerContext, index = -1): boolean {
  const ted = ExprImpl(dest, expr, ctx, index);
  if (!ted) {
    if (index >= 0) ctx.warnings.push(`native expression ${syntaxKindName((expr as AstTable).kinds[index])} at byte ${(expr as AstTable).starts[index]} cannot be lowered`);
    else warnUnsupported(expr as ts.Expression, "expression form is not implemented or cannot be lowered", ctx);
  }
  return ted;
}

// Resolve the right-hand side of an operator to an operand, materialising a
// computed sub-expression into a scratch register (never `dest` itself).
function resolveRhs(expr: ts.Expression, dest: number, ctx: CompilerContext): Operand | undefined {
  if (expr.kind === SyntaxKind.PrefixUnaryExpression) {
    const ue = expr as ts.PrefixUnaryExpression;
    if (ue.operator === SyntaxKind.MinusToken && ue.operand.kind === SyntaxKind.NumericLiteral)
      return { imm: -Number((ue.operand as ts.NumericLiteral).text) };
  }

  const simple = resolveOperand(expr, ctx);
  if (simple) return simple;

  const scratch = dest === R_RAX ? R_R11 : R_RAX;
  if (expr.kind === SyntaxKind.BinaryExpression || expr.kind === SyntaxKind.ParenthesizedExpression) {
    // `dest` holds the left-hand partial. A div/mod buried in the right-hand
    // side clobbers rax and can spill into the scratch set, so when `dest` is
    // itself a scratch register park it on the stack for the duration.
    const guarded = containsDivMod(expr) && (dest === R_RAX || dest === R_R10 || dest === R_R11);
    if (guarded) PushReg(dest, ctx);
    const ok = Expr(scratch, expr, ctx);
    if (guarded) PopReg(dest, ctx);
    if (ok) return { reg: scratch };
  }

  return undefined;
}

// Apply `dest = dest <op> rhs` for a binary arithmetic operator.
function ApplyOp(dest: number, op: BinOp, rhsExpr: ts.Expression, ctx: CompilerContext): boolean {
  // Division/modulo need the divisor in a register (not an immediate).
  if (op === BinOp.Div || op === BinOp.Mod) {
    let divisor: number;
    const simple = resolveOperand(rhsExpr, ctx);
    if (simple && "reg" in simple) divisor = simple.reg;
    else if (simple && "imm" in simple) { movImm(R_R10, simple.imm, ctx); divisor = R_R10; }
    else if (Expr(R_R10, rhsExpr, ctx)) divisor = R_R10;
    else return false;

    DivMod(dest, dest, divisor, op === BinOp.Mod, ctx);
    return true;
  }

  const rhs = resolveRhs(rhsExpr, dest, ctx);
  if (!rhs) return false;

  switch (op) {
    case BinOp.Add:
      if ("imm" in rhs) AddImm(dest, rhs.imm, ctx); else AddReg(dest, rhs.reg, ctx);
      return true;

    case BinOp.Sub:
      if ("imm" in rhs) SubImm(dest, rhs.imm, ctx); else SubReg(dest, rhs.reg, ctx);
      return true;

    case BinOp.Mul:
      if ("imm" in rhs) ImulImm(dest, rhs.imm, ctx); else ImulReg(dest, rhs.reg, ctx);
      return true;
  }
  return false;
}

//  an assignment to an identifier target: `x = e`, `x += e`, ...
export function Assignment(be: ts.BinaryExpression | AstTable, ctx: CompilerContext, index = -1): boolean {
  if (index >= 0) {
    const table = be as AstTable;
    const left = table.firstChildren[index];
    const right = table.nextSiblings[left];
    if (table.kinds[left] === SyntaxKind.ElementAccessExpression) {
      const obj = table.firstChildren[left];
      const arg = table.nextSiblings[obj];
      if (table.kinds[obj] === SyntaxKind.Identifier) {
        const name = astText(table, obj);
        const buf = getBuffer(name, ctx);
        if (buf !== -1) {
          const size = bufferSize(buf, ctx);
          const reg = readNameId(buf, ctx);
          if (reg !== undefined) {
            if (table.kinds[arg] === SyntaxKind.NumericLiteral) {
              const slot = Number(astText(table, arg));
              if (table.kinds[right] === SyntaxKind.NumericLiteral) {
                const val = Number(astText(table, right));
                StoreElemImm(reg, slot * size, val, size, ctx);
                return true;
              } else if (Expr(0, table, ctx, right)) {
                StoreElem(reg, slot * size, 0, size, ctx);
                return true;
              }
            }
          }
        }
      }
      return false;
    }
    if (table.kinds[left] !== SyntaxKind.Identifier ||
        readUtf8(table.source, table.operatorStarts[index], table.operatorLengths[index]) !== "=") return false;
    const nameId = readIntern(astText(table, left), ctx);
    const dest = nameId === -1 ? undefined : readNameId(nameId, ctx);
    if (dest === undefined || !Expr(dest, table, ctx, right)) return false;
    ctx.floatVars[nameId] = 0;
    return true;
  }
  be = be as ts.BinaryExpression;
  if (be.left.kind === SyntaxKind.ElementAccessExpression) {
    const ea = be.left as ts.ElementAccessExpression;
    if (ea.expression.kind !== SyntaxKind.Identifier) return false;
    if (be.operatorToken.kind !== SyntaxKind.EqualsToken) return false;
    const buf = getBuffer((ea.expression as ts.Identifier).text, ctx);
    return buf !== -1 && BufferStore((ea.expression as ts.Identifier).text, ea.argumentExpression, be.right, buf, ctx, Expr);
  }

  if (be.left.kind === SyntaxKind.PropertyAccessExpression) {
    if (be.operatorToken.kind !== SyntaxKind.EqualsToken) return false;
    const access = objectAccess(be.left, ctx);
    if (!access) return false;
    return storeObjectProperty(access, be.right, ctx, Expr, typeofExpression);
  }

  if (be.left.kind !== SyntaxKind.Identifier) return false;
  const dest = readNameId(readIntern((be.left as ts.Identifier).text, ctx), ctx);
  if (dest === undefined) return false;

  const op = be.operatorToken.kind;
  if (op === SyntaxKind.EqualsToken) {
    if (!Expr(dest, be.right, ctx)) return false;
    ctx.floatVars[readIntern((be.left as ts.Identifier).text, ctx)] = isFloatExpression(be.right, ctx) ? 1 : 0;
    return true;
  }

  const plain = compoundOpOf(op);
  if (plain !== undefined && plain !== BinOp.Mod &&
      (ctx.floatVars[readIntern((be.left as ts.Identifier).text, ctx)] === 1 || isFloatExpression(be.right, ctx))) {
    const floatOp = plain === BinOp.Add ? "add" : plain === BinOp.Sub ? "sub" : plain === BinOp.Mul ? "mul" : "div";
    if (!FloatAssignment(dest, floatOp, be.left, be.right, ctx, Expr, lowerCall)) return false;
    ctx.floatVars[readIntern((be.left as ts.Identifier).text, ctx)] = 1;
    return true;
  }
  return plain !== undefined ? ApplyOp(dest, plain, be.right, ctx) : false;
}


// Emit register allocation / initialization for a variable declaration list.
export function declareVariables(list: ts.VariableDeclarationList | AstTable, ctx: CompilerContext, index = -1): void {
  const table = index >= 0 ? list as AstTable : undefined;
  if (table) {
    const decl = table.firstChildren[index];
    const nameNode = table.firstChildren[decl];
    const initializer = table.nextSiblings[nameNode];
    const name = astText(table, nameNode);
    if (initializer === -1) {
      ctx.warnings.push(`native uninitialized variable ${name} at byte ${table.starts[decl]} is not lowered`);
      return;
    }
    const nameId = writeIntern(name, ctx);
    const kind = table.kinds[initializer];
    if (kind === SyntaxKind.StringLiteral) {
      writeU32(ctx.stringVals, nameId, writeIntern(astText(table, initializer).slice(1, -1), ctx) + 1);
      return;
    }
    if (kind === SyntaxKind.ArrayLiteralExpression) {
      let count = 0;
      for (let el = table.firstChildren[initializer]; el !== -1; el = table.nextSiblings[el]) count++;
      const reg = allocArray(name, count, ctx);
      if (reg === undefined) return;
      let i = 0;
      for (let el = table.firstChildren[initializer]; el !== -1; el = table.nextSiblings[el], i++) {
        const elKind = table.kinds[el];
        if (elKind === SyntaxKind.NumericLiteral) {
          const val = Number(astText(table, el));
          StoreElemImm(reg, i * 8, val, 8, ctx);
        } else if (elKind === SyntaxKind.StringLiteral) {
          const str = astText(table, el).slice(1, -1);
          const off = internBytes(str, ctx);
          DataAddr(0, off, ctx);
          StoreElem(reg, i * 8, 0, 8, ctx);
        } else if (elKind === SyntaxKind.Identifier) {
          const elName = astText(table, el);
          const elReg = readNameId(readIntern(elName, ctx), ctx);
          if (elReg !== undefined) StoreElem(reg, i * 8, elReg, 8, ctx);
        }
      }
      return;
    }
    if (kind === SyntaxKind.NewExpression) {
      const call = table.firstChildren[initializer];
      if (call !== -1 && table.kinds[call] === SyntaxKind.CallExpression) {
        const callee = table.firstChildren[call];
        const argument = callee === -1 ? -1 : table.nextSiblings[callee];
        if (callee !== -1 && table.kinds[callee] === SyntaxKind.Identifier && argument !== -1 &&
            table.kinds[argument] === SyntaxKind.NumericLiteral && table.nextSiblings[argument] === -1 &&
            allocTypedArrayByName(name, astText(table, callee), Number(astText(table, argument)), ctx))
          return;
      }
    }
    const reg = writeNameId(nameId, ctx);
    if (reg === undefined) return;
    let nativeConditionalString = false;
    if (kind === SyntaxKind.ConditionalExpression) {
      const condition = table.firstChildren[initializer];
      const whenTrue = table.nextSiblings[condition];
      const whenFalse = table.nextSiblings[whenTrue];
      const isNativeString = (value: number): boolean =>
        astArgvIndex(table, value) !== undefined || table.kinds[value] === SyntaxKind.StringLiteral ||
        table.kinds[value] === SyntaxKind.NoSubstitutionTemplateLiteral;
      nativeConditionalString = whenTrue !== -1 && whenFalse !== -1 &&
        isNativeString(whenTrue) && isNativeString(whenFalse);
    }
    if (nativeConditionalString || kind === SyntaxKind.BinaryExpression &&
        astArgvIndex(table, table.firstChildren[initializer]) !== undefined)
      ctx.runtimeStringVars[nameId] = 1;
    Expr(reg, table, ctx, initializer);
    return;
  }
  for (const decl of list.declarations) {
    if (decl.name.kind !== SyntaxKind.Identifier) {
      warnUnsupported(decl, "destructured variable declarations are not supported", ctx);
      continue;
    }
    const name = (decl.name as ts.Identifier).text;
    if (!decl.initializer) {
      warnUnsupported(decl, `uninitialized variable \"${name}\" is not implemented`, ctx);
      continue;
    }

    // String variable or string concatenation
    const strVal = evalString(decl.initializer, ctx);
    if (strVal !== null) {
      writeU32(ctx.stringVals, writeIntern(name, ctx), writeIntern(strVal, ctx) + 1);
      continue;
    }

    // `new Uint8Array(n)` and friends: allocate the backing bytes.
    if (decl.initializer.kind === SyntaxKind.NewExpression) {
      const ne = decl.initializer as ts.NewExpression;
      if (allocBlob(name, ne, ctx)) continue;
      if (allocTypedArray(name, ne, ctx)) continue;
    }

    if (decl.initializer.kind === SyntaxKind.ArrayLiteralExpression) {
      const elements = (decl.initializer as ts.ArrayLiteralExpression).elements;
      if (elements.some((element) => element.kind === SyntaxKind.OmittedExpression)) {
        warnUnsupported(decl.initializer, "array holes are not supported", ctx);
        continue;
      }
      initializeArray(name, elements, ctx, Expr);
      continue;
    }

    if (decl.initializer.kind === SyntaxKind.ObjectLiteralExpression) {
      const assignments = objectAssignments(decl.initializer as ts.ObjectLiteralExpression);
      if (!assignments) {
        warnUnsupported(decl.initializer, "object methods, spreads, and non-identifier keys are not supported", ctx);
        continue;
      }
      const allocated = allocateObject(name, assignments, ctx);
      if (allocated) initializeObject(allocated.base, allocated.layout, assignments, ctx, Expr, typeofExpression);
      continue;
    }

    const nameId = writeIntern(name, ctx);
    const reg = writeNameId(nameId, ctx);
    if (reg === undefined) continue;
    if (isFloatExpression(decl.initializer, ctx)) ctx.floatVars[nameId] = 1;


    const runtimeBasename = decl.initializer.kind === SyntaxKind.CallExpression &&
      (decl.initializer as ts.CallExpression).expression.kind === SyntaxKind.PropertyAccessExpression &&
      ((decl.initializer as ts.CallExpression).expression as ts.PropertyAccessExpression).name.text === "basename" &&
      ((decl.initializer as ts.CallExpression).expression as ts.PropertyAccessExpression).expression.kind === SyntaxKind.Identifier &&
      (((decl.initializer as ts.CallExpression).expression as ts.PropertyAccessExpression).expression as ts.Identifier).text === "path" &&
      (decl.initializer as ts.CallExpression).arguments.length === 1 &&
      bunArgIndex((decl.initializer as ts.CallExpression).arguments[0]) !== undefined;
    if (runtimeBasename || bunArgIndex(decl.initializer) !== undefined ||
        decl.initializer.kind === SyntaxKind.BinaryExpression &&
        (decl.initializer as ts.BinaryExpression).operatorToken.kind === SyntaxKind.QuestionQuestionToken &&
        bunArgIndex((decl.initializer as ts.BinaryExpression).left) !== undefined)
      ctx.runtimeStringVars[nameId] = 1;

    if (decl.initializer.kind === SyntaxKind.CallExpression) {
      const result = lowerCall(decl.initializer as ts.CallExpression, ctx, Expr);
      if (result !== undefined && result !== reg) MovReg(reg, result, ctx);
    } else {
      Expr(reg, decl.initializer, ctx);
    }
  }
}

//  an increment step: i++, ++i, i--, --i, i += n, i = i + n, ...
export function Step(expr: ts.Expression | AstTable, ctx: CompilerContext, index = -1): void {
  if (index >= 0) {
    const table = expr as AstTable;
    const kind = table.kinds[index];
    if (kind === SyntaxKind.PostfixUnaryExpression || kind === SyntaxKind.PrefixUnaryExpression) {
      const operand = table.firstChildren[index];
      const nameId = table.kinds[operand] === SyntaxKind.Identifier ? readIntern(astText(table, operand), ctx) : -1;
      const reg = nameId === -1 ? undefined : readNameId(nameId, ctx);
      const operator = readUtf8(table.source, table.operatorStarts[index], table.operatorLengths[index]);
      if (reg === undefined || (operator !== "++" && operator !== "--")) {
        ctx.warnings.push(`native loop increment at byte ${table.starts[index]} is not lowered`);
        return;
      }
      if (operator === "++") AddImm(reg, 1, ctx);
      else SubImm(reg, 1, ctx);
      return;
    }
    if (kind === SyntaxKind.BinaryExpression) {
      if (!Assignment(table, ctx, index))
        ctx.warnings.push(`native loop assignment at byte ${table.starts[index]} is not lowered`);
      return;
    }
    ctx.warnings.push(`native loop step at byte ${table.starts[index]} is not lowered`);
    return;
  }
  expr = expr as ts.Expression;
  switch (expr.kind) {
    case SyntaxKind.PostfixUnaryExpression:
    case SyntaxKind.PrefixUnaryExpression: {
      const ue = expr as ts.PrefixUnaryExpression | ts.PostfixUnaryExpression;
      if (ue.operand.kind !== SyntaxKind.Identifier ||
          (ue.operator !== SyntaxKind.PlusPlusToken && ue.operator !== SyntaxKind.MinusMinusToken)) {
        warnUnsupported(expr, "this increment/decrement form is not supported", ctx);
        return;
      }
      const reg = readNameId(readIntern((ue.operand as ts.Identifier).text, ctx), ctx);
      if (reg === undefined) {
        warnUnsupported(expr, "increment/decrement target is not a registered variable", ctx);
        return;
      }
      if (ue.operator === SyntaxKind.PlusPlusToken) AddImm(reg, 1, ctx);
      else if (ue.operator === SyntaxKind.MinusMinusToken) SubImm(reg, 1, ctx);
      return;
    }

    case SyntaxKind.BinaryExpression:
      if (!Assignment(expr as ts.BinaryExpression, ctx))
        warnUnsupported(expr, "loop increment assignment is not supported", ctx);
      return;
    default:
      warnUnsupported(expr, "loop increment form is not supported", ctx);
  }
}

export function evalCall(callExpr: ts.CallExpression, ctx: CompilerContext): number | undefined {
  return lowerCall(callExpr, ctx, Expr);
}

export function resolveCondition(expr: ts.Expression | AstTable, ctx: CompilerContext, index = -1) {
  return resolveConditionImpl(expr, ctx, Expr, index);
}
