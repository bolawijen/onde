// import { Bytes } from "../bytes";

import { Bytes } from "../bytes";
import { SyntaxKind } from "./syntax";

// Token kinds and starts are parallel columns; variable token lengths live in
// a separate sparse list, so lexing does not build token objects or strings.
const kindByText: Record<string, number> = {};
Object.assign(kindByText, {
  "(": SyntaxKind.OpenParenToken, ")": SyntaxKind.CloseParenToken,
  "[": SyntaxKind.OpenBracketToken, "]": SyntaxKind.CloseBracketToken,
  ".": SyntaxKind.DotToken, ";": SyntaxKind.SemicolonToken, ",": SyntaxKind.CommaToken,
  "<": SyntaxKind.LessThanToken,
  ">": SyntaxKind.GreaterThanToken, "<=": SyntaxKind.LessThanEqualsToken,
  ">=": SyntaxKind.GreaterThanEqualsToken, "==": SyntaxKind.EqualsEqualsToken,
  "!=": SyntaxKind.ExclamationEqualsToken, "===": SyntaxKind.EqualsEqualsEqualsToken,
  "!==": SyntaxKind.ExclamationEqualsEqualsToken, "=>": SyntaxKind.EqualsGreaterThanToken,
  "+": SyntaxKind.PlusToken, "-": SyntaxKind.MinusToken, "*": SyntaxKind.AsteriskToken,
  "**": SyntaxKind.AsteriskAsteriskToken, "/": SyntaxKind.SlashToken,
  "%": SyntaxKind.PercentToken, "++": SyntaxKind.PlusPlusToken,
  "--": SyntaxKind.MinusMinusToken, "<<": SyntaxKind.LessThanLessThanToken,
  ">>": SyntaxKind.GreaterThanGreaterThanToken,
  ">>>": SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
  "&": SyntaxKind.AmpersandToken, "|": SyntaxKind.BarToken, "^": SyntaxKind.CaretToken,
  "!": SyntaxKind.ExclamationToken, "~": SyntaxKind.TildeToken,
  "&&": SyntaxKind.AmpersandAmpersandToken, "||": SyntaxKind.BarBarToken,
  "?": SyntaxKind.QuestionToken, ":": SyntaxKind.ColonToken,
  "??": SyntaxKind.QuestionQuestionToken, "=": SyntaxKind.EqualsToken,
  "+=": SyntaxKind.PlusEqualsToken, "-=": SyntaxKind.MinusEqualsToken,
  "*=": SyntaxKind.AsteriskEqualsToken,
  "**=": SyntaxKind.AsteriskAsteriskEqualsToken,
  "/=": SyntaxKind.SlashEqualsToken, "%=": SyntaxKind.PercentEqualsToken,
  "<<=": SyntaxKind.LessThanLessThanEqualsToken,
  ">>=": SyntaxKind.GreaterThanGreaterThanEqualsToken,
  ">>>=": SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken,
  "&=": SyntaxKind.AmpersandEqualsToken, "|=": SyntaxKind.BarEqualsToken,
  "||=": SyntaxKind.BarBarEqualsToken, "&&=": SyntaxKind.AmpersandAmpersandEqualsToken,
  "??=": SyntaxKind.QuestionQuestionEqualsToken,
  "{": SyntaxKind.OpenBraceToken, "}": SyntaxKind.CloseBraceToken,
  "break": SyntaxKind.BreakKeyword, "case": SyntaxKind.CaseKeyword,
  "default": SyntaxKind.DefaultKeyword, "export": SyntaxKind.ExportKeyword,
  "enum": SyntaxKind.EnumKeyword,
  "false": SyntaxKind.FalseKeyword, "null": SyntaxKind.NullKeyword,
  "return": SyntaxKind.ReturnKeyword, "switch": SyntaxKind.SwitchKeyword,
  "true": SyntaxKind.TrueKeyword, "catch": SyntaxKind.CatchKeyword, "class": SyntaxKind.ClassKeyword,
  "const": SyntaxKind.ConstKeyword, "continue": SyntaxKind.ContinueKeyword, "delete": SyntaxKind.DeleteKeyword,
  "else": SyntaxKind.ElseKeyword, "for": SyntaxKind.ForKeyword,
  "finally": SyntaxKind.FinallyKeyword,
  "function": SyntaxKind.FunctionKeyword, "if": SyntaxKind.IfKeyword,
  "import": SyntaxKind.ImportKeyword, "in": SyntaxKind.InKeyword,
  "instanceof": SyntaxKind.InstanceOfKeyword, "new": SyntaxKind.NewKeyword,
  "throw": SyntaxKind.ThrowKeyword, "try": SyntaxKind.TryKeyword,
  "typeof": SyntaxKind.TypeOfKeyword, "var": SyntaxKind.VarKeyword,
  "while": SyntaxKind.WhileKeyword, "let": SyntaxKind.LetKeyword,
  "as": SyntaxKind.AsKeyword, "await": SyntaxKind.AwaitKeyword,
  "from": SyntaxKind.FromKeyword, "of": SyntaxKind.OfKeyword,
  "async": SyntaxKind.AsyncKeyword, "type": SyntaxKind.TypeKeyword,
  "interface": SyntaxKind.InterfaceKeyword, "satisfies": SyntaxKind.SatisfiesKeyword,
});
kindByText["?."] = SyntaxKind.QuestionDotToken;
const keywordEntriesByLength = new Map<number, [string, number][]>();
for (const [text, kind] of Object.entries(kindByText)) {
  if (kind < SyntaxKind.BreakKeyword || kind > SyntaxKind.OfKeyword) continue;
  const entries = keywordEntriesByLength.get(text.length) ?? [];
  entries.push([text, kind]);
  keywordEntriesByLength.set(text.length, entries);
}

export function syntaxKindForText(text: string): number {
  return kindByText[text] ?? -1;
}

export type TokenTable = {
  kinds: Uint8Array;
  starts: Uint32Array;
};

export type LexResult = {
  tokens: TokenTable;
  // Flat [token index, length] pairs, only for variable-width token kinds.
  tokenLengths: Uint32Array;
};

const fixedKindLengths = new Uint8Array(512);
for (const [text, kind] of Object.entries(kindByText)) {
  if (kind !== SyntaxKind.Identifier) fixedKindLengths[kind] = text.length;
}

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
  "*", "/", "%", "&=", "|=", "&", "|", "^", "~", "?",
];

function regexCanFollow(kind: number): boolean {
  return [SyntaxKind.EndOfFileToken, SyntaxKind.OpenParenToken, SyntaxKind.OpenBracketToken,
    SyntaxKind.OpenBraceToken, SyntaxKind.CommaToken, SyntaxKind.ColonToken,
    SyntaxKind.SemicolonToken, SyntaxKind.EqualsToken, SyntaxKind.PlusEqualsToken,
    SyntaxKind.MinusEqualsToken, SyntaxKind.AsteriskEqualsToken, SyntaxKind.SlashEqualsToken,
    SyntaxKind.PercentEqualsToken, SyntaxKind.QuestionToken, SyntaxKind.BarBarToken,
    SyntaxKind.AmpersandAmpersandToken, SyntaxKind.BarToken, SyntaxKind.AmpersandToken,
    SyntaxKind.CaretToken, SyntaxKind.ReturnKeyword, SyntaxKind.ThrowKeyword,
    SyntaxKind.CaseKeyword, SyntaxKind.EqualsGreaterThanToken,
    SyntaxKind.ExclamationToken, SyntaxKind.TildeToken].includes(kind);
}

function operatorToken(source: Bytes, start: number): number {
  for (const operator of OPERATORS) {
    if (start + operator.length > source.length) continue;
    let matches = true;
    for (let i = 0; i < operator.length; i++) {
      if (source.getUint8(start + i) !== operator.charCodeAt(i)) { matches = false; break; }
    }
    // Keep kind and width in one integer: low byte is width, upper bits are kind.
    if (matches) return (kindByText[operator] << 8) | operator.length;
  }
  return 0;
}

export function lex(source: Bytes): LexResult {
  const kinds = new Bytes(16);
  const starts = new Bytes(64);
  const tokenLengths = new Bytes(64);
  let cursor = 0;
  let previousKind = SyntaxKind.EndOfFileToken;

  const push = (kind: number, start: number): number => {
    const index = kinds.length;
    kinds.push(kind);
    previousKind = kind;
    starts.setUint32(start);
    return index;
  };

  const recordTokenLength = (index: number, start: number, end: number): void => {
    tokenLengths.setUint32(index);
    tokenLengths.setUint32(end - start);
  };

  while (cursor < source.length) {
    const byte = source.getUint8(cursor);
    if (isSpace(byte)) { cursor++; continue; }

    if (byte === 0x2f && cursor + 1 < source.length) {
      const next = source.getUint8(cursor + 1);
      // `//` starts a line comment, so skip to the next line before lexing again.
      if (next === 0x2f) {
        cursor += 2;
        while (cursor < source.length && source.getUint8(cursor) !== 0x0a) cursor++;
        continue;
      }
      // `/*` starts a block comment, which ends only at the next `*/` pair.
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
    if (byte === 0x2f && regexCanFollow(previousKind)) {
      let at = cursor + 1;
      let inClass = false;
      let closed = false;
      while (at < source.length) {
        const current = source.getUint8(at++);
        if (current === 0x0a || current === 0x0d) break;
        if (current === 0x5c) {
          at++;
          continue;
        }
        if (current === 0x5b) inClass = true;
        else if (current === 0x5d) inClass = false;
        else if (current === 0x2f && !inClass) {
          closed = true;
          break;
        }
      }
      if (!closed) throw new SyntaxError(`unterminated regular expression at byte ${start}`);
      while (at < source.length && isIdentPart(source.getUint8(at))) at++;
      cursor = at;
      recordTokenLength(push(SyntaxKind.RegularExpressionLiteral, start), start, cursor);
      continue;
    }
    if (isIdentStart(byte)) {
      cursor++;
      while (cursor < source.length && isIdentPart(source.getUint8(cursor))) cursor++;
      const kind = keywordKind(source, start, cursor);
      const index = push(kind, start);
      if (kind === SyntaxKind.Identifier) recordTokenLength(index, start, cursor);
      continue;
    }
    if (isDigit(byte)) {
      // Detect a 0x, 0b, or 0o prefix so the whole base-prefixed value is one token.
      if (byte === 0x30 && cursor + 1 < source.length) {
        const prefix = source.getUint8(cursor + 1) | 0x20;
        // Lowercasing the ASCII prefix byte lets this recognize x, b, and o in either case.
        if (prefix === 0x78 || prefix === 0x62 || prefix === 0x6f) {
          cursor += 2;
          while (cursor < source.length) {
            const current = source.getUint8(cursor);
            let digit: boolean;
            switch (prefix) {
              case 0x78: digit = isHexDigit(current); break;
              case 0x62: digit = current === 0x30 || current === 0x31; break;
              default: digit = current >= 0x30 && current <= 0x37;
            }
            // Underscores are allowed between digits but are not part of the numeric value.
            if (digit || current === 0x5f) cursor++;
            else break;
          }
          if (cursor === start + 2) throw new SyntaxError(`numeric base prefix requires digits at byte ${start}`);
          recordTokenLength(push(SyntaxKind.NumericLiteral, start), start, cursor);
          continue;
        }
      }
      cursor++;
      while (cursor < source.length && (isDigit(source.getUint8(cursor)) || source.getUint8(cursor) === 0x5f)) cursor++;
      // A decimal point belongs to this number only when it follows the integer digits.
      if (cursor < source.length && source.getUint8(cursor) === 0x2e) {
        cursor++;
        while (cursor < source.length && (isDigit(source.getUint8(cursor)) || source.getUint8(cursor) === 0x5f)) cursor++;
      }
      // Consume an exponent suffix, including its optional sign and decimal digits.
      if (cursor < source.length && (source.getUint8(cursor) === 0x65 || source.getUint8(cursor) === 0x45)) {
        cursor++;
        // The sign is part of the exponent, not a separate unary operator.
        if (cursor < source.length && (source.getUint8(cursor) === 0x2b || source.getUint8(cursor) === 0x2d)) cursor++;
        while (cursor < source.length && (isDigit(source.getUint8(cursor)) || source.getUint8(cursor) === 0x5f)) cursor++;
      }
      recordTokenLength(push(SyntaxKind.NumericLiteral, start), start, cursor);
      continue;
    }
    // Dispatch from the first byte; operatorToken consumes the longest match.
    switch (byte) {
      case 0x22: case 0x27: case 0x60: {
        const quote = byte;
        cursor++;
        while (cursor < source.length) {
          const current = source.getUint8(cursor++);
          // Escaped quotes do not close the string; skip the escaped byte too.
          if (current === 0x5c) { if (cursor < source.length) cursor++; continue; }
          if (current === quote) break;
        }
        if (source.getUint8(cursor - 1) !== quote)
          throw new SyntaxError(`unterminated string at byte ${start}`);
        const kind = quote === 0x60 ? templateKind(source, start, cursor) : SyntaxKind.StringLiteral;
        recordTokenLength(push(kind, start), start, cursor);
        continue;
      }
      case 0x3d: case 0x21: case 0x3c: case 0x3e:
      case 0x2b: case 0x2d: case 0x2a: case 0x2f: case 0x25:
      case 0x26: case 0x7c: case 0x5e: case 0x7e: case 0x3f: {
        const operator = operatorToken(source, cursor);
        if (operator === 0) throw new SyntaxError(`unknown operator at byte ${cursor}`);
        const length = operator & 0xff;
        cursor += length;
        push(operator >>> 8, start);
        continue;
      }
      case 0x28: push(SyntaxKind.OpenParenToken, start); break;
      case 0x29: push(SyntaxKind.CloseParenToken, start); break;
      case 0x7b: push(SyntaxKind.OpenBraceToken, start); break;
      case 0x7d: push(SyntaxKind.CloseBraceToken, start); break;
      case 0x5b: push(SyntaxKind.OpenBracketToken, start); break;
      case 0x5d: push(SyntaxKind.CloseBracketToken, start); break;
      case 0x2e:
        if (cursor + 2 < source.length && source.getUint8(cursor + 1) === 0x2e &&
            source.getUint8(cursor + 2) === 0x2e) {
          cursor += 3;
          push(SyntaxKind.DotDotDotToken, start);
          continue;
        }
        push(SyntaxKind.DotToken, start);
        break;
      case 0x2c: push(SyntaxKind.CommaToken, start); break;
      case 0x3b: push(SyntaxKind.SemicolonToken, start); break;
      case 0x3a: push(SyntaxKind.ColonToken, start); break;
      default: throw new SyntaxError(`unexpected byte 0x${byte.toString(16)} at ${cursor}`);
    }
    cursor++;
  }

  push(SyntaxKind.EndOfFileToken, source.length);
  return {
    tokens: {
      kinds: kinds.buffer.subarray(0, kinds.length),
      starts: new Uint32Array(starts.buffer.buffer, starts.buffer.byteOffset, starts.length >>> 2),
    },
    tokenLengths: new Uint32Array(
      tokenLengths.buffer.buffer,
      tokenLengths.buffer.byteOffset,
      tokenLengths.length >>> 2,
    ),
  };
}

function keywordKind(source: Bytes, start: number, end: number): number {
  for (const [text, kind] of keywordEntriesByLength.get(end - start) ?? []) {
    let same = true;
    for (let i = 0; i < text.length; i++) {
      if (source.getUint8(start + i) !== text.charCodeAt(i)) { same = false; break; }
    }
    if (same) return kind;
  }
  return SyntaxKind.Identifier;
}

function templateKind(source: Bytes, start: number, end: number): number {
  for (let i = start + 1; i < end - 2; i++) {
    if (source.getUint8(i) === 0x5c) { i++; continue; }
    if (source.getUint8(i) === 0x24 && source.getUint8(i + 1) === 0x7b) return SyntaxKind.TemplateHead;
  }
  return SyntaxKind.NoSubstitutionTemplateLiteral;
}

export function tokenLength(tokens: TokenTable, tokenLengths: Uint32Array, token: number): number {
  const kind = tokens.kinds[token];
  if (kind === SyntaxKind.EndOfFileToken) return 0;
  const fixedLength = fixedKindLengths[kind];
  if (fixedLength !== 0) return fixedLength;

  let low = 0;
  let high = tokenLengths.length >> 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const tokenIndex = tokenLengths[middle << 1];
    if (tokenIndex < token) low = middle + 1;
    else high = middle;
  }
  const pair = low << 1;
  if (pair < tokenLengths.length && tokenLengths[pair] === token) return tokenLengths[pair + 1];
  throw new RangeError(`missing length for variable-width token ${token}`);
}
