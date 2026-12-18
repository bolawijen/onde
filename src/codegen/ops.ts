import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";

// ─── internal operator kinds ─────────────────────────────────────────────
// Stable, self-owned numbering. The backend keys its tables off these instead
// of the parser's SyntaxKind so the parser stays a swappable frontend detail.
export type CmpOp = number;
export const CMP_LT = 0;
export const CMP_LE = 1;
export const CMP_GT = 2;
export const CMP_GE = 3;
export const CMP_EQ = 4;
export const CMP_NE = 5;
export const CmpOp = { Lt: CMP_LT, Le: CMP_LE, Gt: CMP_GT, Ge: CMP_GE, Eq: CMP_EQ, Ne: CMP_NE };

export type BinOp = number;
export const BIN_ADD = 0;
export const BIN_SUB = 1;
export const BIN_MUL = 2;
export const BIN_DIV = 3;
export const BIN_MOD = 4;
export const BIN_AND = 5;
export const BIN_OR = 6;
export const BIN_XOR = 7;
export const BIN_POW = 8;
export const BIN_SHL = 9;
export const BIN_SHR = 10;
export const BIN_USHR = 11;
export const BinOp = {
  Add: BIN_ADD, Sub: BIN_SUB, Mul: BIN_MUL, Div: BIN_DIV, Mod: BIN_MOD,
  And: BIN_AND, Or: BIN_OR, Xor: BIN_XOR, Pow: BIN_POW,
  ShiftLeft: BIN_SHL, ShiftRight: BIN_SHR, UnsignedShiftRight: BIN_USHR,
};

// Comparison operators with their operands swapped: `a < b` ⇔ `b > a`.
export function swapCmp(op: CmpOp): CmpOp {
  if (op === CMP_LT) return CMP_GT;
  if (op === CMP_LE) return CMP_GE;
  if (op === CMP_GT) return CMP_LT;
  if (op === CMP_GE) return CMP_LE;
  return op;
}

// ─── bootstrap adapter: ts.SyntaxKind -> internal op ─────────────────────
// Bootstrap only. When the in-house parser replaces `typescript`, this file is
// the only thing that has to be rewritten.

export function cmpOpOf(kind: ts.SyntaxKind): CmpOp | undefined {
  if (kind === SyntaxKind.LessThanToken) return CMP_LT;
  if (kind === SyntaxKind.LessThanEqualsToken) return CMP_LE;
  if (kind === SyntaxKind.GreaterThanToken) return CMP_GT;
  if (kind === SyntaxKind.GreaterThanEqualsToken) return CMP_GE;
  if (kind === SyntaxKind.EqualsEqualsToken || kind === SyntaxKind.EqualsEqualsEqualsToken) return CMP_EQ;
  if (kind === SyntaxKind.ExclamationEqualsToken || kind === SyntaxKind.ExclamationEqualsEqualsToken) return CMP_NE;
  return undefined;
}

export function binOpOf(kind: ts.SyntaxKind): BinOp | undefined {
  if (kind === SyntaxKind.PlusToken) return BIN_ADD;
  if (kind === SyntaxKind.MinusToken) return BIN_SUB;
  if (kind === SyntaxKind.AsteriskToken) return BIN_MUL;
  if (kind === SyntaxKind.AsteriskAsteriskToken) return BIN_POW;
  if (kind === SyntaxKind.SlashToken) return BIN_DIV;
  if (kind === SyntaxKind.PercentToken) return BIN_MOD;
  if (kind === SyntaxKind.AmpersandToken) return BIN_AND;
  if (kind === SyntaxKind.BarToken) return BIN_OR;
  if (kind === SyntaxKind.CaretToken) return BIN_XOR;
  if (kind === SyntaxKind.LessThanLessThanToken) return BIN_SHL;
  if (kind === SyntaxKind.GreaterThanGreaterThanToken) return BIN_SHR;
  if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) return BIN_USHR;
  return undefined;
}

export function compoundOpOf(kind: ts.SyntaxKind): BinOp | undefined {
  if (kind === SyntaxKind.PlusEqualsToken) return BIN_ADD;
  if (kind === SyntaxKind.MinusEqualsToken) return BIN_SUB;
  if (kind === SyntaxKind.AsteriskEqualsToken) return BIN_MUL;
  if (kind === SyntaxKind.SlashEqualsToken) return BIN_DIV;
  if (kind === SyntaxKind.PercentEqualsToken) return BIN_MOD;
  if (kind === SyntaxKind.AsteriskAsteriskEqualsToken) return BIN_POW;
  if (kind === SyntaxKind.LessThanLessThanEqualsToken) return BIN_SHL;
  if (kind === SyntaxKind.GreaterThanGreaterThanEqualsToken) return BIN_SHR;
  if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken) return BIN_USHR;
  if (kind === SyntaxKind.AmpersandEqualsToken) return BIN_AND;
  if (kind === SyntaxKind.BarEqualsToken) return BIN_OR;
  if (kind === SyntaxKind.CaretEqualsToken) return BIN_XOR;
  return undefined;
}
