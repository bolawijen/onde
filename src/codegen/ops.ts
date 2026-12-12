import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";

// ─── internal operator kinds ─────────────────────────────────────────────
// Stable, self-owned numbering. The backend keys its tables off these instead
// of the parser's SyntaxKind so the parser stays a swappable frontend detail.
export enum CmpOp {
  Lt,
  Le,
  Gt,
  Ge,
  Eq,
  Ne,
}

export enum BinOp {
  Add,
  Sub,
  Mul,
  Div,
  Mod,
}

// Comparison operators with their operands swapped: `a < b` ⇔ `b > a`.
const SWAP_CMP: CmpOp[] = [
  CmpOp.Gt, // Lt -> Gt
  CmpOp.Ge, // Le -> Ge
  CmpOp.Lt, // Gt -> Lt
  CmpOp.Le, // Ge -> Le
  CmpOp.Eq, // Eq -> Eq
  CmpOp.Ne, // Ne -> Ne
];

export function swapCmp(op: CmpOp): CmpOp {
  return SWAP_CMP[op];
}

// ─── bootstrap adapter: ts.SyntaxKind -> internal op ─────────────────────
// Bootstrap only. When the in-house parser replaces `typescript`, this file is
// the only thing that has to be rewritten.
const CMP_OP: { [kind: number]: CmpOp } = {
  [SyntaxKind.LessThanToken]: CmpOp.Lt,
  [SyntaxKind.LessThanEqualsToken]: CmpOp.Le,
  [SyntaxKind.GreaterThanToken]: CmpOp.Gt,
  [SyntaxKind.GreaterThanEqualsToken]: CmpOp.Ge,
  [SyntaxKind.EqualsEqualsToken]: CmpOp.Eq,
  [SyntaxKind.EqualsEqualsEqualsToken]: CmpOp.Eq,
  [SyntaxKind.ExclamationEqualsToken]: CmpOp.Ne,
  [SyntaxKind.ExclamationEqualsEqualsToken]: CmpOp.Ne,
};

export function cmpOpOf(kind: ts.SyntaxKind): CmpOp | undefined {
  return CMP_OP[kind];
}

const BIN_OP: { [kind: number]: BinOp } = {
  [SyntaxKind.PlusToken]: BinOp.Add,
  [SyntaxKind.MinusToken]: BinOp.Sub,
  [SyntaxKind.AsteriskToken]: BinOp.Mul,
  [SyntaxKind.SlashToken]: BinOp.Div,
  [SyntaxKind.PercentToken]: BinOp.Mod,
};

export function binOpOf(kind: ts.SyntaxKind): BinOp | undefined {
  return BIN_OP[kind];
}

const COMPOUND_OP: { [kind: number]: BinOp } = {
  [SyntaxKind.PlusEqualsToken]: BinOp.Add,
  [SyntaxKind.MinusEqualsToken]: BinOp.Sub,
  [SyntaxKind.AsteriskEqualsToken]: BinOp.Mul,
  [SyntaxKind.SlashEqualsToken]: BinOp.Div,
  [SyntaxKind.PercentEqualsToken]: BinOp.Mod,
};

export function compoundOpOf(kind: ts.SyntaxKind): BinOp | undefined {
  return COMPOUND_OP[kind];
}
