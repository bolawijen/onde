import type * as ts from "typescript";
import { syntaxKindName } from "./parser/syntax";
import { CompilerContext } from "./codegen/context";
import { AstTable, nodeLength } from "./parser/ast";
// import { Bytes } from "./bytes";

export function warnUnsupported(node: ts.Node|AstTable, message: string, ctx: CompilerContext): void {
  if (node.source) {
    // tambahin versi soa
  } else if (typeof node.getSourceFile === "function") {
    if (typeof node.getStart === "function") {
      const source = node.getSourceFile();
      const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source, false));
      const warning = `${source.fileName}:${line + 1}:${character + 1}: warning: ${message} (${syntaxKindName(node.kind)})`;
      if (!ctx.warnings.includes(warning)) ctx.warnings.push(warning);
      return;
    }
    const kind = typeof node.kind === "number" ? syntaxKindName(node.kind) : "unknown node";
    const warning = `warning: ${message} (${kind})`;
    if (!ctx.warnings.includes(warning)) ctx.warnings.push(warning);
  } else {
    const kind = typeof node.kind === "number" ? syntaxKindName(node.kind) : "unknown node";
    const warning = `warning: ${message} (${kind})`;
    if (!ctx.warnings.includes(warning)) ctx.warnings.push(warning);
  }
}

// A self-host artifact must not silently omit code after any unsupported
// lowering diagnostic. Normal compilation can still surface these as warnings.
export function assertNoUnsupported(ctx: CompilerContext): void {
  if (ctx.warnings.length > 0)
    throw new Error(`selfhost lowering reached ${ctx.warnings.length} unsupported construct(s)`);
}

// pretty-error.ts
//
// Turns "native IfStatement condition at byte 590 is not lowered" into:
//
//   error: native IfStatement condition is not lowered
//     --> main.ts:2:6
//      |
//    1 | function f() {
//    2 |     if (a ?? b) {
//      |         ^^^^^^ no lowering rule for NullishCoalescing
//    3 |         return 1;
//      |
//      = note: node #7 IfStatement > BlockStatement > FunctionDeclaration
//
// Works with any table that has source/kinds/parents/starts/lengths (e.g. AstTable).
// Offsets are BYTE offsets into `source` (UTF-8); columns are shown in characters.


export interface DiagnosticOptions {
  message: string;
  /** Short text printed next to the underline. */
  label?: string;
  /** File name shown in the `-->` line. */
  file?: string;
  severity?: "error" | "warning";
  /** Lines of context before/after the highlighted line. Default 1. */
  context?: number;
  /** Extra `= note:` lines. */
  notes?: string[];
  /** ANSI colors. Default: true only when stderr is a TTY and NO_COLOR is unset. */
  color?: boolean;
  /** Max visible width of a source line before it is clipped. Default 120. */
  maxWidth?: number;
}

const decoder = new TextDecoder("utf-8");
const TAB = "    ";

function srcSlice(src: any, start: number, end: number): Uint8Array {
  if (src.buf && typeof src.buf.subarray === "function") return src.buf.subarray(start, end);
  const len = Math.max(0, end - start);
  const u = new Uint8Array(len);
  for (let i = 0; i < len; i++) u[i] = src.getUint8 ? src.getUint8(start + i) : src[start + i];
  return u;
}

const lineIndexCache = new WeakMap<object, number[]>();

function lineStarts(src: any): number[] {
  let table = lineIndexCache.get(src);
  if (!table) {
    table = [0];
    for (let i = 0; i < src.length; i++) {
      if (src[i] === 10) table.push(i + 1);
    }
    lineIndexCache.set(src, table);
  }
  return table;
}

/** Index of the last line whose start is <= byte. */
function lineOf(starts: number[], byte: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= byte) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function lineBounds(src: Bytes, starts: number[], line: number): { s: number; e: number } {
  const s = starts[line];
  let e = line + 1 < starts.length ? starts[line + 1] - 1 : src.length;
  if (e > s && src[e - 1] === 13) e--; // strip \r
  return { s, e };
}

const expandTabs = (text: string): string => text.replace(/\t/g, TAB);
const clamp = (n: number, lo: number, hi: number): number => Math.min(Math.max(n, lo), hi);

function defaultColor(): boolean {
  const p = (globalThis as any).process;
  return !!p && !!p.stderr && !!p.stderr.isTTY && !p.env?.NO_COLOR;
}

/** 1-based line and column (in characters) for a byte offset. */
export function locate(src: Bytes, byte: number): { line: number; column: number } {
  const b = clamp(byte, 0, src.length);
  const starts = lineStarts(src);
  const line = lineOf(starts, b);
  const prefix = decoder.decode(srcSlice(src, starts[line], b));
  return { line: line + 1, column: [...prefix].length + 1 };
}

export function formatDiagnostic(
  src: Bytes,
  span: { start: number; length: number },
  opts: DiagnosticOptions,
): string {
  const color = opts.color ?? defaultColor();
  const sev = opts.severity ?? "error";
  const paint = (code: string, s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const sevPaint = (s: string) => paint(sev === "error" ? "1;31" : "1;33", s);
  const blue = (s: string) => paint("1;34", s);
  const bold = (s: string) => paint("1", s);
  const dim = (s: string) => paint("2", s);

  const starts = lineStarts(src);
  const startByte = clamp(span.start, 0, src.length);
  const endByte = clamp(startByte + Math.max(span.length, 1), startByte, src.length);
  const startLine = lineOf(starts, startByte);
  const endLine = lineOf(starts, Math.max(startByte, endByte - 1));
  const ctx = opts.context ?? 1;
  const maxWidth = opts.maxWidth ?? 120;

  // Highlighted line geometry (display columns, tabs expanded).
  const hl = lineBounds(src, starts, startLine);
  const prefix = decoder.decode(srcSlice(src, hl.s, startByte));
  const caretCol = expandTabs(prefix).length;
  const inLineEnd = Math.min(endByte, hl.e);
  const spanText = decoder.decode(srcSlice(src, startByte, Math.max(startByte, inLineEnd)));
  const caretWidth = Math.max(1, expandTabs(spanText).length);

  // Clip very long lines around the caret so minified code stays readable.
  let shift = 0;
  const widest = expandTabs(decoder.decode(srcSlice(src, hl.s, hl.e))).length;
  if (widest > maxWidth) {
    shift = clamp(caretCol - 40, 0, widest - maxWidth);
  }
  const clip = (text: string): string => {
    if (shift === 0 && text.length <= maxWidth) return text;
    if (text.length <= shift) return "";
    const cut = text.slice(shift, shift + maxWidth);
    return (shift > 0 ? "…" : "") + cut + (shift + maxWidth < text.length ? "…" : "");
  };
  const ellipsisOffset = shift > 0 ? 1 : 0;

  const first = Math.max(0, startLine - ctx);
  const last = Math.min(starts.length - 1, startLine + ctx);
  const gutterWidth = String(last + 1).length;
  const pad = " ".repeat(gutterWidth);

  const lines: string[] = [];
  const where = opts.file ? `${opts.file}:` : "";
  const { line, column } = locate(src, startByte);

  lines.push(`${sevPaint(sev)}${bold(": " + opts.message)}`);
  lines.push(`${pad}${blue("-->")} ${where}${line}:${column}`);
  lines.push(`${pad} ${blue("|")}`);

  for (let i = first; i <= last; i++) {
    const b = lineBounds(src, starts, i);
    const text = expandTabs(decoder.decode(srcSlice(src, b.s, b.e)));
    const num = String(i + 1).padStart(gutterWidth);
    lines.push(`${blue(num + " |")} ${clip(text)}`);

    if (i === startLine) {
      const more = endLine > startLine ? ` (+${endLine - startLine} more line${endLine - startLine > 1 ? "s" : ""})` : "";
      const label = (opts.label ?? "") + more;
      const underline = "^".repeat(Math.min(caretWidth, maxWidth));
      const indent = " ".repeat(Math.max(0, caretCol - shift) + ellipsisOffset);
      lines.push(`${pad} ${blue("|")} ${indent}${sevPaint(underline)}${label ? " " + sevPaint(label) : ""}`);
    }
  }

  lines.push(`${pad} ${blue("|")}`);
  for (const note of opts.notes ?? []) {
    lines.push(`${pad} ${blue("=")} ${bold("note")}: ${dim(note)}`);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// AST-aware helpers
// ---------------------------------------------------------------------------

export type KindNames = Record<number, string> | ((kind: number) => string);

function kindName(kinds: KindNames | undefined, kind: number): string {
  if (!kinds) return `kind#${kind}`;
  return typeof kinds === "function" ? kinds(kind) : (kinds[kind] ?? `kind#${kind}`);
}

/** Smallest node whose range contains `byte`, or -1. Handy when you only have the offset. */
export function findNodeAt(t: AstTable, byte: number): number {
  let best = -1;
  let bestLen = Infinity;
  for (let i = 0; i < t.starts.length; i++) {
    const s = t.starts[i];
    const l = nodeLength(t, i);
    if (byte >= s && byte < s + Math.max(l, 1) && l < bestLen) {
      best = i;
      bestLen = l;
    }
  }
  return best;
}

/** "IfStatement > BlockStatement > FunctionDeclaration" (innermost first). */
export function ancestry(t: AstTable, node: number, names?: KindNames, limit = 6): string {
  if (node < 0 || node >= t.kinds.length || limit <= 0) return "";
  const nodes = [0];
  const children = [t.firstChildren[0]];
  const path = [0];
  while (nodes.length && nodes[nodes.length - 1] !== node) {
    const top = nodes.length - 1;
    const child = children[top];
    if (child === -1) {
      nodes.pop();
      children.pop();
      path.pop();
      continue;
    }
    children[top] = t.nextSiblings[child];
    nodes.push(child);
    children.push(t.firstChildren[child]);
    path.push(child);
  }
  const parts: string[] = [];
  for (let i = path.length - 1; i >= 0 && parts.length < limit; i--)
    parts.push(kindName(names, t.kinds[path[i]]));
  return parts.join(" > ");
}

export function formatNodeError(
  t: AstTable,
  node: number,
  opts: DiagnosticOptions & { kindNames?: KindNames },
): string {
  const notes = [`node #${node}: ${ancestry(t, node, opts.kindNames)}`, ...(opts.notes ?? [])];
  return formatDiagnostic(
    t.source,
    { start: t.starts[node], length: nodeLength(t, node) },
    { ...opts, notes },
  );
}

/** Error whose `.message` is already the pretty diagnostic. */
export class LoweringError extends Error {
  readonly node: number;
  readonly pretty: string;
  constructor(node: number, pretty: string) {
    super(pretty);
    this.name = "LoweringError";
    this.node = node;
    this.pretty = pretty;
  }
}

/**
 * Drop-in replacement for:
 *   throw new Error(`native IfStatement condition at byte ${start} is not lowered`)
 *
 * Usage:
 *   throw notLowered(table, condNode, { what: "IfStatement condition", kindNames: KIND_NAMES, file });
 */
export function notLowered(
  t: AstTable,
  node: number,
  o: { what: string; backend?: string; file?: string; kindNames?: KindNames; notes?: string[]; color?: boolean },
): LoweringError {
  const backend = o.backend ?? "native";
  const kind = kindName(o.kindNames, t.kinds[node]);
  const pretty = formatNodeError(t, node, {
    message: `${backend} ${o.what} is not lowered`,
    label: `no lowering rule for ${kind}`,
    file: o.file,
    kindNames: o.kindNames,
    notes: o.notes,
    color: o.color,
  });
  return new LoweringError(node, pretty);
}
