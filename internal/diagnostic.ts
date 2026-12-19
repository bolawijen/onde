import type * as ts from "typescript";
import { syntaxKindName } from "../node_modules/parser/syntax";
import type { CompilerContext } from "../node_modules/codegen/context";
import { nodeLength } from "../node_modules/ast";
import type { AstTable } from "../node_modules/ast";


function withoutByteOffsets(warning: string): string {
  const bytes = new TextEncoder().encode(warning);
  const byteLength = bytes.length;
  const output = new Uint8Array(byteLength);
  let source = 0;
  let target = 0;
  while (source < byteLength) {
    let matched = false;
    if (bytes[source] === 32 || bytes[source] === 9 || bytes[source] === 10 || bytes[source] === 13) {
      let marker = source;
      while (marker < byteLength &&
          (bytes[marker] === 32 || bytes[marker] === 9 || bytes[marker] === 10 || bytes[marker] === 13))
        marker++;
      if (marker + 7 <= byteLength &&
          bytes[marker] === 97 && bytes[marker + 1] === 116 && bytes[marker + 2] === 32 &&
          bytes[marker + 3] === 98 && bytes[marker + 4] === 121 &&
          bytes[marker + 5] === 116 && bytes[marker + 6] === 101) {
        let end = marker + 7;
        while (end < byteLength &&
            (bytes[end] === 32 || bytes[end] === 9 || bytes[end] === 10 || bytes[end] === 13))
          end++;
        const digitStart = end;
        while (end < byteLength && bytes[end] >= 48 && bytes[end] <= 57) end++;
        matched = end > digitStart;
        if (matched) source = end;
      }
    }
    if (!matched) {
      output[target] = bytes[source];
      target++;
      source++;
    }
  }
  const trimmed = new Uint8Array(target);
  for (let index = 0; index < target; index++) trimmed[index] = output[index];
  return new TextDecoder().decode(trimmed);
}
// import { Bytes } from "./bytes";

// Source offsets identify occurrences, not distinct unsupported lowering rules.
// Keep the first location while deduplicating the same rule within a source file.
export function warningKey(warning: string): string {
  const normalized = withoutByteOffsets(warning);
  const bytes = new TextEncoder().encode(normalized);
  const byteLength = bytes.length;
  let colon = 0;
  while (colon < byteLength && bytes[colon] !== 58) colon++;
  if (colon >= byteLength) return normalized;
  let lineEnd = colon + 1;
  while (lineEnd < byteLength && bytes[lineEnd] >= 48 && bytes[lineEnd] <= 57) lineEnd++;
  if (lineEnd === colon + 1 || lineEnd >= byteLength || bytes[lineEnd] !== 58) return normalized;
  let columnEnd = lineEnd + 1;
  while (columnEnd < byteLength && bytes[columnEnd] >= 48 && bytes[columnEnd] <= 57) columnEnd++;
  if (columnEnd === lineEnd + 1 || columnEnd + 9 >= byteLength ||
      bytes[columnEnd] !== 58 || bytes[columnEnd + 1] !== 32 ||
      bytes[columnEnd + 2] !== 119 || bytes[columnEnd + 3] !== 97 ||
      bytes[columnEnd + 4] !== 114 || bytes[columnEnd + 5] !== 110 ||
      bytes[columnEnd + 6] !== 105 || bytes[columnEnd + 7] !== 110 ||
      bytes[columnEnd + 8] !== 103 || bytes[columnEnd + 9] !== 58) return normalized;
  const suffixStart = columnEnd + 10;
  const result = new Uint8Array(colon + 10 + byteLength - suffixStart);
  for (let index = 0; index < colon; index++) result[index] = bytes[index];
  result[colon] = 58;
  result[colon + 1] = 32;
  result[colon + 2] = 119;
  result[colon + 3] = 97;
  result[colon + 4] = 114;
  result[colon + 5] = 110;
  result[colon + 6] = 105;
  result[colon + 7] = 110;
  result[colon + 8] = 103;
  result[colon + 9] = 58;
  let target = colon + 10;
  for (let index = suffixStart; index < byteLength; index++) {
    result[target] = bytes[index];
    target++;
  }
  return new TextDecoder().decode(result);
}

export function recordWarning(ctx: CompilerContext, warning: string): void {
  if (ctx.deferPluginErrors) {
    const sourceName = ctx.currentSourceFileName;
    const located = sourceName === undefined ? warning : sourceName + ": " + warning;
    const keys = ctx.warningKeys;
    if (keys.has(located)) return;
    keys.add(located);
    const warnings = ctx.warnings;
    warnings.add(located);
    const messages = ctx.warningMessages;
    messages.push(located);
    return;
  }
  const key = warningKey(warning);
  if (ctx.warningKeys.has(key)) return;
  ctx.warningKeys.add(key);
  ctx.warnings.add(warning);
  ctx.warningMessages[ctx.warningMessages.length] = warning;
}

export function addWarning(ctx: CompilerContext, warning: string): void {
  if (ctx.deferPluginErrors) {
    const sourceName = ctx.currentSourceFileName;
    const located = sourceName === undefined ? warning : sourceName + ": " + warning;
    const keys = ctx.warningKeys;
    if (keys.has(located)) return;
    keys.add(located);
    const warnings = ctx.warnings;
    warnings.add(located);
    const messages = ctx.warningMessages;
    messages.push(located);
    return;
  }
  const normalized = withoutByteOffsets(warning);
  const key = warningKey(normalized);
  if (ctx.warningKeys.has(key)) return;
  ctx.warningKeys.add(key);
  ctx.warnings.add(normalized);
  ctx.warningMessages[ctx.warningMessages.length] = normalized;
}

export function warnUnsupported(node: ts.Node|AstTable, message: string, ctx: CompilerContext): void {
  if (node.source) {
    // tambahin versi soa
  } else if (typeof node.getSourceFile === "function") {
    if (typeof node.getStart === "function") {
      const source = node.getSourceFile();
      const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source, false));
      const warning = `${source.fileName}:${line + 1}:${character + 1}: warning: ${message} (${syntaxKindName(node.kind)})`;
      addWarning(ctx, warning);
      return;
    }
    const kind = typeof node.kind === "number" ? syntaxKindName(node.kind) : "unknown node";
    const warning = `warning: ${message} (${kind})`;
    addWarning(ctx, warning);
  } else {
    const kind = typeof node.kind === "number" ? syntaxKindName(node.kind) : "unknown node";
    const warning = `warning: ${message} (${kind})`;
    addWarning(ctx, warning);
  }
}

// A self-host artifact must not silently omit code after any unsupported
// lowering diagnostic. Normal compilation can still surface these as warnings.
export function assertNoUnsupported(ctx: CompilerContext, detailLimit?: number): void {
  const warningCount = ctx.warningMessages.length;
  if (warningCount === 0) return;
  const limit = detailLimit === undefined ? 20 : detailLimit;
  const end = warningCount < limit ? warningCount : limit;
  let details = "";
  for (let index = 0; index < end; index++) {
    if (index > 0) details += "\n";
    details += `${index + 1}. ${withoutByteOffsets(ctx.warningMessages[index])}`;
  }
  const remaining = warningCount - limit;
  throw `selfhost lowering reached ${warningCount} unsupported construct(s)\n` +
    details +
    (remaining > 0 ? `\n... and ${remaining} more` : "");
}


export function assertSelfhostNoUnsupported(ctx: CompilerContext): void {
  const messages = ctx.warningMessages;
  const warningCount = messages.length;
  if (warningCount === 0) return;

  // Emit every unique diagnostic in deterministic discovery order. Reporting
  // only the first item forced another bootstrap run for each subsequent issue.
  let details = "";
  for (let index = 0; index < warningCount; index++) {
    if (index > 0) details += "\n";
    details += `${index + 1}. ${messages[index]}`;
  }
  throw `selfhost lowering reached ${warningCount} unsupported construct(s)\n${details}`;
}

// pretty-error.ts
//
// Turns "source IfStatement condition at byte 590 is not lowered" into:
//
//   error: source IfStatement condition is not lowered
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

const TAB = "    ";

function srcSlice(src: any, start: number, end: number): Uint8Array {
  if (src.buf && typeof src.buf.subarray === "function") return src.buf.subarray(start, end);
  const len = Math.max(0, end - start);
  const u = new Uint8Array(len);
  for (let i = 0; i < len; i++) u[i] = src.getUint8 ? src.getUint8(start + i) : src[start + i];
  return u;
}

function decodeDiagnosticSlice(src: any, start: number, end: number): string {
  const bytes = srcSlice(src, start, end);
  return new TextDecoder().decode(bytes);
}

function lineStarts(src: any): number[] {
  const table = [0];
  for (let i = 0; i < src.length; i++) {
    if (src[i] === 10) table.push(i + 1);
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

function expandTabs(text: string): string { return text.replace(/\t/g, TAB); }
function clamp(n: number, lo: number, hi: number): number {
  if (n < lo) n = lo;
  if (n > hi) n = hi;
  return n;
}

function defaultColor(): boolean {
  const p = (globalThis as any).process;
  return !!p && !!p.stderr && !!p.stderr.isTTY && !p.env?.NO_COLOR;
}

/** 1-based line and column (in characters) for a byte offset. */
export function locate(src: Bytes, byte: number): { line: number; column: number } {
  const b = clamp(byte, 0, src.length);
  const starts = lineStarts(src);
  const line = lineOf(starts, b);
  const prefix = decodeDiagnosticSlice(src, starts[line], b);
  return { line: line + 1, column: [...prefix].length + 1 };
}

function paintText(color: boolean, code: string, text: string): string {
  return color ? `\x1b[${code}m${text}\x1b[0m` : text;
}

function severityText(color: boolean, severity: string, text: string): string {
  return paintText(color, severity === "error" ? "1;31" : "1;33", text);
}

function blueText(color: boolean, text: string): string {
  return paintText(color, "1;34", text);
}

function boldText(color: boolean, text: string): string {
  return paintText(color, "1", text);
}

function dimText(color: boolean, text: string): string {
  return paintText(color, "2", text);
}

function clipDiagnosticText(text: string, shift: number, maxWidth: number): string {
  if (shift === 0 && text.length <= maxWidth) return text;
  if (text.length <= shift) return "";
  const cut = text.slice(shift, shift + maxWidth);
  return (shift > 0 ? "…" : "") + cut + (shift + maxWidth < text.length ? "…" : "");
}

function appendDiagnosticSourceLine(lines: string[], src: Bytes, state: any, index: number): void {
  const lineState: any = {};
  lineState.bounds = lineBounds(src, state.starts, index);
  lineState.text = expandTabs(decodeDiagnosticSlice(src, lineState.bounds.s, lineState.bounds.e));
  lineState.number = String(index + 1).padStart(state.gutterWidth);
  lines.push(`${blueText(state.color, lineState.number + " |")} ${clipDiagnosticText(lineState.text, state.shift, state.maxWidth)}`);
}

function appendDiagnosticUnderline(lines: string[], state: any): void {
  const mark: any = {};
  mark.more = state.endLine > state.startLine
    ? ` (+${state.endLine - state.startLine} more line${state.endLine - state.startLine > 1 ? "s" : ""})`
    : "";
  mark.label = (state.label ?? "") + mark.more;
  mark.underline = "^".repeat(state.caretWidth < state.maxWidth ? state.caretWidth : state.maxWidth);
  mark.indent = " ".repeat(Math.max(0, state.caretCol - state.shift) + state.ellipsisOffset);
  lines.push(`${state.pad} ${blueText(state.color, "|")} ${mark.indent}${severityText(state.color, state.severity, mark.underline)}${mark.label ? " " + severityText(state.color, state.severity, mark.label) : ""}`);
}

function appendDiagnosticNotes(lines: string[], notes: string[] | undefined, state: any): void {
  for (const note of notes ?? [])
    lines.push(`${state.pad} ${blueText(state.color, "=")} ${boldText(state.color, "note")}:${" "}${dimText(state.color, note)}`);
}

export function formatDiagnostic(
  src: Bytes,
  span: { start: number; length: number },
  opts: DiagnosticOptions,
): string {
  const state: any = {};
  state.color = opts.color ?? defaultColor();
  state.severity = opts.severity ?? "error";
  state.starts = lineStarts(src);
  state.startByte = clamp(span.start, 0, src.length);
  state.endByte = clamp(state.startByte + Math.max(span.length, 1), state.startByte, src.length);
  state.startLine = lineOf(state.starts, state.startByte);
  state.endLine = lineOf(state.starts, Math.max(state.startByte, state.endByte - 1));
  state.context = opts.context ?? 1;
  state.maxWidth = opts.maxWidth ?? 120;
  state.hl = lineBounds(src, state.starts, state.startLine);
  state.prefix = decodeDiagnosticSlice(src, state.hl.s, state.startByte);
  state.caretCol = expandTabs(state.prefix).length;
  state.spanText = decodeDiagnosticSlice(src, state.startByte, Math.max(state.startByte, state.endByte < state.hl.e ? state.endByte : state.hl.e));
  state.caretWidth = Math.max(1, expandTabs(state.spanText).length);
  state.shift = 0;
  state.widest = expandTabs(decodeDiagnosticSlice(src, state.hl.s, state.hl.e)).length;
  if (state.widest > state.maxWidth)
    state.shift = clamp(state.caretCol - 40, 0, state.widest - state.maxWidth);
  state.ellipsisOffset = state.shift > 0 ? 1 : 0;
  state.first = Math.max(0, state.startLine - state.context);
  state.last = state.starts.length - 1 < state.startLine + state.context ? state.starts.length - 1 : state.startLine + state.context;
  state.gutterWidth = String(state.last + 1).length;
  state.pad = " ".repeat(state.gutterWidth);
  state.where = opts.file ? `${opts.file}:` : "";
  state.location = locate(src, state.startByte);
  state.label = opts.label ?? "";

  const lines: string[] = [];
  lines.push(`${severityText(state.color, state.severity, state.severity)}${boldText(state.color, ": " + opts.message)}`);
  lines.push(`${state.pad}${blueText(state.color, "-->")} ${state.where}${state.location.line}:${state.location.column}`);
  lines.push(`${state.pad} ${blueText(state.color, "|")}`);
  for (let i = state.first; i <= state.last; i++) {
    appendDiagnosticSourceLine(lines, src, state, i);
    if (i === state.startLine) appendDiagnosticUnderline(lines, state);
  }
  lines.push(`${state.pad} ${blueText(state.color, "|")}`);
  appendDiagnosticNotes(lines, opts.notes, state);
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
function ancestryPath(t: AstTable, node: number): number[] {
  const walk: any = { nodes: [0], children: [t.firstChildren[0]], path: [0] };
  while (walk.nodes.length && walk.nodes[walk.nodes.length - 1] !== node) {
    const top = walk.nodes.length - 1;
    const child = walk.children[top];
    if (child === -1) {
      walk.nodes.pop();
      walk.children.pop();
      walk.path.pop();
      continue;
    }
    walk.children[top] = t.nextSiblings[child];
    walk.nodes.push(child);
    walk.children.push(t.firstChildren[child]);
    walk.path.push(child);
  }
  return walk.path;
}

function ancestryText(t: AstTable, path: number[], names: KindNames | undefined, limit: number): string {
  const parts: string[] = [];
  for (let i = path.length - 1; i >= 0 && parts.length < limit; i--)
    parts.push(kindName(names, t.kinds[path[i]]));
  return parts.join(" > ");
}

export function ancestry(t: AstTable, node: number, names?: KindNames, limit = 6): string {
  if (node < 0 || node >= t.kinds.length || limit <= 0) return "";
  return ancestryText(t, ancestryPath(t, node), names, limit);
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
/**
 * Drop-in replacement for:
 *   throw new Error(`source IfStatement condition at byte ${start} is not lowered`)
 *
 * Usage:
 *   throw notLowered(table, condNode, { what: "IfStatement condition", kindNames: KIND_NAMES, file });
 */
export function notLowered(
  t: AstTable,
  node: number,
  o: { what: string; backend?: string; file?: string; kindNames?: KindNames; notes?: string[]; color?: boolean },
): Error {
  const backend = o.backend ?? "source";
  const kind = kindName(o.kindNames, t.kinds[node]);
  const pretty = formatNodeError(t, node, {
    message: `${backend} ${o.what} is not lowered`,
    label: `no lowering rule for ${kind}`,
    file: o.file,
    kindNames: o.kindNames,
    notes: o.notes,
    color: o.color,
  });
  return new Error(pretty);
}
