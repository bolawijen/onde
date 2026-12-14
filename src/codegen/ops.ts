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
export function swapCmp(op: CmpOp): CmpOp {
  return SWAP_CMP[op];
}

export function cmpOpOf(kind: ts.SyntaxKind): CmpOp | undefined {
  if (kind === SyntaxKind.LessThanToken) return CmpOp.Lt;
  if (kind === SyntaxKind.LessThanEqualsToken) return CmpOp.Le;
  if (kind === SyntaxKind.GreaterThanToken) return CmpOp.Gt;
  if (kind === SyntaxKind.GreaterThanEqualsToken) return CmpOp.Ge;
  if (kind === SyntaxKind.EqualsEqualsToken || kind === SyntaxKind.EqualsEqualsEqualsToken) return CmpOp.Eq;
  if (kind === SyntaxKind.ExclamationEqualsToken || kind === SyntaxKind.ExclamationEqualsEqualsToken) return CmpOp.Ne;
  return undefined;
}

export function binOpOf(kind: ts.SyntaxKind): BinOp | undefined {
  if (kind === SyntaxKind.PlusToken) return BinOp.Add;
  if (kind === SyntaxKind.MinusToken) return BinOp.Sub;
  if (kind === SyntaxKind.AsteriskToken) return BinOp.Mul;
  if (kind === SyntaxKind.SlashToken) return BinOp.Div;
  if (kind === SyntaxKind.PercentToken) return BinOp.Mod;
  return undefined;
}

export function compoundOpOf(kind: ts.SyntaxKind): BinOp | undefined {
  if (kind === SyntaxKind.PlusEqualsToken) return BinOp.Add;
  if (kind === SyntaxKind.MinusEqualsToken) return BinOp.Sub;
  if (kind === SyntaxKind.AsteriskEqualsToken) return BinOp.Mul;
  if (kind === SyntaxKind.SlashEqualsToken) return BinOp.Div;
  if (kind === SyntaxKind.PercentEqualsToken) return BinOp.Mod;
  return undefined;
}
