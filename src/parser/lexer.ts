// import { Bytes } from "../bytes";

import { Bytes } from "../bytes";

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

export type TokenTable = {
  kinds: number[];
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
  const starts: number[] = [];
  const lengths: number[] = [];
  let cursor = 0;

  const push = (kind: number, start: number, end: number): void => {
    kinds.push(kind);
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
      push(TokenKind.Identifier, start, cursor);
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
          push(TokenKind.Number, start, cursor);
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
      push(TokenKind.Number, start, cursor);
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
      push(TokenKind.String, start, cursor);
      continue;
    }

    const operatorBytes = byte === 0x3d || byte === 0x21 || byte === 0x3c || byte === 0x3e ||
      byte === 0x2b || byte === 0x2d || byte === 0x2a || byte === 0x2f || byte === 0x25 ||
      byte === 0x26 || byte === 0x7c || byte === 0x5e || byte === 0x7e || byte === 0x3f;
    if (operatorBytes) {
      cursor += operatorLength(source, cursor) || 1;
      push(TokenKind.Operator, start, cursor);
      continue;
    }
    if (byte === 0x28 || byte === 0x29 || byte === 0x7b || byte === 0x7d ||
        byte === 0x5b || byte === 0x5d || byte === 0x2e || byte === 0x2c ||
        byte === 0x3b || byte === 0x3a) {
      cursor++;
      push(TokenKind.Punctuation, start, cursor);
      continue;
    }
    throw new SyntaxError(`unexpected byte 0x${byte.toString(16)} at ${cursor}`);
  }

  push(TokenKind.End, source.length, source.length);
  return { kinds, starts, lengths };
}
