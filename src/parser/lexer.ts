// import { Bytes } from "../bytes";

import { Bytes } from "../bytes";
import { SyntaxKind } from "./syntax";

// Tokens are stored as parallel columns. `start` and `length` point back into
// the original Bytes source, so lexing never builds token objects or strings.
export const TokenKind = {
  End: 0,
  Identifier: 1,
  Number: 2,
  String: 3,
  Punctuation: 4,
  Operator: 5,
} as const;

// Retain broad lexical classes for parser dispatch while `kinds` carries the
// concrete SyntaxKind used by the TypeScript AST and by the native parser.
const kindByText: Record<string, number> = {};
Object.assign(kindByText, {
  "(": 21, ")": 22, "[": 23, "]": 24, ".": 25, ";": 27, ",": 28,
  "?.": 29, "<": 30, ">": 32, "<=": 33, ">=": 34, "==": 35, "!=": 36,
  "===": 37, "!==": 38, "=>": 39, "+": 40, "-": 41, "*": 42,
  "**": 43, "/": 44, "%": 45, "++": 46, "--": 47, "<<": 48,
  ">>": 49, ">>>": 50, "&": 51, "|": 52, "^": 53, "!": 54,
  "~": 55, "&&": 56, "||": 57, "?": 58, ":": 59, "??": 61,
  "=": 64, "+=": 65, "-=": 66, "*=": 67, "/=": 69, "%=": 70,
  "{": 19, "}": 20,
  "false": 97, "null": 106, "true": 112,
  "catch": 85, "const": 87, "continue": 88, "else": 93, "for": 99,
  "function": 100, "if": 101, "import": 102, "in": 103,
  "instanceof": 104, "new": 105, "throw": 111, "try": 113,
  "typeof": 114, "var": 115, "while": 117, "let": 121, "as": 130,
  "await": 135, "from": 161, "of": 165, "async": 134, "type": 156,
});
const kindEntriesByLength = new Map<number, [string, number][]>();
for (const [text, kind] of Object.entries(kindByText)) {
  const entries = kindEntriesByLength.get(text.length) ?? [];
  entries.push([text, kind]);
  kindEntriesByLength.set(text.length, entries);
}

export function tokenKindForText(text: string): number {
  return kindByText[text] ?? (text.length === 1 && "{}()[];,.".includes(text)
    ? TokenKind.Punctuation : TokenKind.Operator);
}

export type TokenTable = {
  // Broad lexer class retained for parser dispatch and compatibility.
  kinds: number[];
  // Specific SyntaxKind for identifiers, keywords, operators, and punctuation.
  specificKinds: number[];
  starts: number[];
  lengths: number[];
};

function isSpace(byte: number): boolean {
  return byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d;
}

function isDigit(byte: number): boolean { return byte >= 0x30 && byte <= 0x39; }
function isHexDigit(byte: number): boolean {
  return isDigit(byte) || (byte >= 0x41 && byte <= 0x46) || (byte >= 0x61 && byte <= 0x66);
}
function isIdentStart(byte: number): boolean {
  return byte === 0x24 || byte === 0x5f || (byte >= 0x41 && byte <= 0x5a) ||
    (byte >= 0x61 && byte <= 0x7a) || byte >= 0x80;
}
function isIdentPart(byte: number): boolean { return isIdentStart(byte) || isDigit(byte); }

const OPERATORS = [
  ">>>=", "===", "!==", "**=", ">>>", "<<=", ">>=", "&&=", "||=", "??=",
  "=>", "==", "!=", "<=", ">=", "++", "--", "+=", "-=", "*=", "/=", "%=",
  "&&", "||", "??", "**", "<<", ">>", "?.", "=", "!", "<", ">", "+", "-",
  "*", "/", "%", "&", "|", "^", "~", "?",
];

function operatorLength(source: Bytes, start: number): number {
  for (const operator of OPERATORS) {
    if (start + operator.length > source.length) continue;
    let matches = true;
    for (let i = 0; i < operator.length; i++) {
      if (source.getUint8(start + i) !== operator.charCodeAt(i)) { matches = false; break; }
    }
    if (matches) return operator.length;
  }
  return 0;
}

export function lex(source: Bytes): TokenTable {
  const kinds: number[] = [];
  const specificKinds: number[] = [];
  const starts: number[] = [];
  const lengths: number[] = [];
  let cursor = 0;

  const push = (kind: number, start: number, end: number, specific = kind): void => {
    kinds.push(kind);
    specificKinds.push(specific);
    starts.push(start);
    lengths.push(end - start);
  };

  while (cursor < source.length) {
    const byte = source.getUint8(cursor);
    if (isSpace(byte)) { cursor++; continue; }

    if (byte === 0x2f && cursor + 1 < source.length) {
      const next = source.getUint8(cursor + 1);
      if (next === 0x2f) {
        cursor += 2;
        while (cursor < source.length && source.getUint8(cursor) !== 0x0a) cursor++;
        continue;
      }
      if (next === 0x2a) {
        const start = cursor;
        cursor += 2;
        while (cursor + 1 < source.length && !(source.getUint8(cursor) === 0x2a && source.getUint8(cursor + 1) === 0x2f)) cursor++;
        if (cursor + 1 >= source.length) throw new SyntaxError(`unterminated comment at byte ${start}`);
        cursor += 2;
        continue;
      }
    }

    const start = cursor;
    if (isIdentStart(byte)) {
      cursor++;
      while (cursor < source.length && isIdentPart(source.getUint8(cursor))) cursor++;
      push(TokenKind.Identifier, start, cursor, specificKind(source, start, cursor, SyntaxKind.Identifier));
      continue;
    }
    if (isDigit(byte)) {
      if (byte === 0x30 && cursor + 1 < source.length) {
        const prefix = source.getUint8(cursor + 1) | 0x20;
        if (prefix === 0x78 || prefix === 0x62 || prefix === 0x6f) {
          cursor += 2;
          while (cursor < source.length) {
            const current = source.getUint8(cursor);
            const digit = prefix === 0x78 ? isHexDigit(current) :
              prefix === 0x62 ? current === 0x30 || current === 0x31 : current >= 0x30 && current <= 0x37;
            if (digit || current === 0x5f) cursor++;
            else break;
          }
          if (cursor === start + 2) throw new SyntaxError(`numeric base prefix requires digits at byte ${start}`);
          push(TokenKind.Number, start, cursor, SyntaxKind.NumericLiteral);
          continue;
        }
      }
      cursor++;
      while (cursor < source.length && (isDigit(source.getUint8(cursor)) || source.getUint8(cursor) === 0x5f)) cursor++;
      if (cursor < source.length && source.getUint8(cursor) === 0x2e) {
        cursor++;
        while (cursor < source.length && (isDigit(source.getUint8(cursor)) || source.getUint8(cursor) === 0x5f)) cursor++;
      }
      if (cursor < source.length && (source.getUint8(cursor) === 0x65 || source.getUint8(cursor) === 0x45)) {
        cursor++;
        if (cursor < source.length && (source.getUint8(cursor) === 0x2b || source.getUint8(cursor) === 0x2d)) cursor++;
        while (cursor < source.length && (isDigit(source.getUint8(cursor)) || source.getUint8(cursor) === 0x5f)) cursor++;
      }
      push(TokenKind.Number, start, cursor, SyntaxKind.NumericLiteral);
      continue;
    }
    if (byte === 0x22 || byte === 0x27 || byte === 0x60) {
      const quote = byte;
      cursor++;
      while (cursor < source.length) {
        const current = source.getUint8(cursor++);
        if (current === 0x5c) { if (cursor < source.length) cursor++; continue; }
        if (current === quote) break;
      }
      if (source.getUint8(cursor - 1) !== quote) throw new SyntaxError(`unterminated string at byte ${start}`);
      push(TokenKind.String, start, cursor, SyntaxKind.StringLiteral);
      continue;
    }

    const operatorBytes = byte === 0x3d || byte === 0x21 || byte === 0x3c || byte === 0x3e ||
      byte === 0x2b || byte === 0x2d || byte === 0x2a || byte === 0x2f || byte === 0x25 ||
      byte === 0x26 || byte === 0x7c || byte === 0x5e || byte === 0x7e || byte === 0x3f;
    if (operatorBytes) {
      cursor += operatorLength(source, cursor) || 1;
      push(TokenKind.Operator, start, cursor, specificKind(source, start, cursor, -2));
      continue;
    }
    if (byte === 0x28 || byte === 0x29 || byte === 0x7b || byte === 0x7d ||
        byte === 0x5b || byte === 0x5d || byte === 0x2e || byte === 0x2c ||
        byte === 0x3b || byte === 0x3a) {
      cursor++;
      push(TokenKind.Punctuation, start, cursor, specificKind(source, start, cursor, -1));
      continue;
    }
    throw new SyntaxError(`unexpected byte 0x${byte.toString(16)} at ${cursor}`);
  }

  push(TokenKind.End, source.length, source.length, SyntaxKind.EndOfFileToken);
  return { kinds, specificKinds, starts, lengths };
}

function specificKind(source: Bytes, start: number, end: number, fallback: number): number {
  for (const [text, kind] of kindEntriesByLength.get(end - start) ?? []) {
    let same = true;
    for (let i = 0; i < text.length; i++) {
      if (source.getUint8(start + i) !== text.charCodeAt(i)) { same = false; break; }
    }
    if (same) return kind;
  }
  return fallback;
}
