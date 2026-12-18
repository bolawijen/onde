// import { Bytes } from "../bytes";

import { Bytes } from "../bytes";
import { SyntaxKind } from "./syntax";

// Token kinds and starts are parallel columns; variable token lengths live in
// a separate sparse list, so lexing does not build token objects or strings.
export function syntaxKindForText(text: string): number {
  switch (text) {
    case "(": return SyntaxKind.OpenParenToken;
    case ")": return SyntaxKind.CloseParenToken;
    case "[": return SyntaxKind.OpenBracketToken;
    case "]": return SyntaxKind.CloseBracketToken;
    case ".": return SyntaxKind.DotToken;
    case ";": return SyntaxKind.SemicolonToken;
    case ",": return SyntaxKind.CommaToken;
    case "<": return SyntaxKind.LessThanToken;
    case ">": return SyntaxKind.GreaterThanToken;
    case "<=": return SyntaxKind.LessThanEqualsToken;
    case ">=": return SyntaxKind.GreaterThanEqualsToken;
    case "==": return SyntaxKind.EqualsEqualsToken;
    case "!=": return SyntaxKind.ExclamationEqualsToken;
    case "===": return SyntaxKind.EqualsEqualsEqualsToken;
    case "!==": return SyntaxKind.ExclamationEqualsEqualsToken;
    case "=>": return SyntaxKind.EqualsGreaterThanToken;
    case "+": return SyntaxKind.PlusToken;
    case "-": return SyntaxKind.MinusToken;
    case "*": return SyntaxKind.AsteriskToken;
    case "**": return SyntaxKind.AsteriskAsteriskToken;
    case "/": return SyntaxKind.SlashToken;
    case "%": return SyntaxKind.PercentToken;
    case "++": return SyntaxKind.PlusPlusToken;
    case "--": return SyntaxKind.MinusMinusToken;
    case "<<": return SyntaxKind.LessThanLessThanToken;
    case ">>": return SyntaxKind.GreaterThanGreaterThanToken;
    case ">>>": return SyntaxKind.GreaterThanGreaterThanGreaterThanToken;
    case "&": return SyntaxKind.AmpersandToken;
    case "|": return SyntaxKind.BarToken;
    case "^": return SyntaxKind.CaretToken;
    case "!": return SyntaxKind.ExclamationToken;
    case "~": return SyntaxKind.TildeToken;
    case "&&": return SyntaxKind.AmpersandAmpersandToken;
    case "||": return SyntaxKind.BarBarToken;
    case "?": return SyntaxKind.QuestionToken;
    case ":": return SyntaxKind.ColonToken;
    case "??": return SyntaxKind.QuestionQuestionToken;
    case "=": return SyntaxKind.EqualsToken;
    case "+=": return SyntaxKind.PlusEqualsToken;
    case "-=": return SyntaxKind.MinusEqualsToken;
    case "*=": return SyntaxKind.AsteriskEqualsToken;
    case "**=": return SyntaxKind.AsteriskAsteriskEqualsToken;
    case "/=": return SyntaxKind.SlashEqualsToken;
    case "%=": return SyntaxKind.PercentEqualsToken;
    case "<<=": return SyntaxKind.LessThanLessThanEqualsToken;
    case ">>=": return SyntaxKind.GreaterThanGreaterThanEqualsToken;
    case ">>>=": return SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken;
    case "&=": return SyntaxKind.AmpersandEqualsToken;
    case "|=": return SyntaxKind.BarEqualsToken;
    case "||=": return SyntaxKind.BarBarEqualsToken;
    case "&&=": return SyntaxKind.AmpersandAmpersandEqualsToken;
    case "??=": return SyntaxKind.QuestionQuestionEqualsToken;
    case "{": return SyntaxKind.OpenBraceToken;
    case "}": return SyntaxKind.CloseBraceToken;
    case "?.": return SyntaxKind.QuestionDotToken;
    case "break": return SyntaxKind.BreakKeyword;
    case "case": return SyntaxKind.CaseKeyword;
    case "default": return SyntaxKind.DefaultKeyword;
    case "export": return SyntaxKind.ExportKeyword;
    case "enum": return SyntaxKind.EnumKeyword;
    case "false": return SyntaxKind.FalseKeyword;
    case "null": return SyntaxKind.NullKeyword;
    case "return": return SyntaxKind.ReturnKeyword;
    case "switch": return SyntaxKind.SwitchKeyword;
    case "true": return SyntaxKind.TrueKeyword;
    case "catch": return SyntaxKind.CatchKeyword;
    case "class": return SyntaxKind.ClassKeyword;
    case "const": return SyntaxKind.ConstKeyword;
    case "continue": return SyntaxKind.ContinueKeyword;
    case "delete": return SyntaxKind.DeleteKeyword;
    case "else": return SyntaxKind.ElseKeyword;
    case "for": return SyntaxKind.ForKeyword;
    case "finally": return SyntaxKind.FinallyKeyword;
    case "function": return SyntaxKind.FunctionKeyword;
    case "if": return SyntaxKind.IfKeyword;
    case "import": return SyntaxKind.ImportKeyword;
    case "in": return SyntaxKind.InKeyword;
    case "instanceof": return SyntaxKind.InstanceOfKeyword;
    case "new": return SyntaxKind.NewKeyword;
    case "throw": return SyntaxKind.ThrowKeyword;
    case "try": return SyntaxKind.TryKeyword;
    case "typeof": return SyntaxKind.TypeOfKeyword;
    case "var": return SyntaxKind.VarKeyword;
    case "while": return SyntaxKind.WhileKeyword;
    case "let": return SyntaxKind.LetKeyword;
    case "as": return SyntaxKind.AsKeyword;
    case "await": return SyntaxKind.AwaitKeyword;
    case "from": return SyntaxKind.FromKeyword;
    case "of": return SyntaxKind.OfKeyword;
    case "async": return SyntaxKind.AsyncKeyword;
    case "type": return SyntaxKind.TypeKeyword;
    case "interface": return SyntaxKind.InterfaceKeyword;
    case "satisfies": return SyntaxKind.SatisfiesKeyword;
    default: return -1;
  }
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

function fixedKindLength(kind: number): number {
  switch (kind) {
    case SyntaxKind.EndOfFileToken:
    case SyntaxKind.Identifier:
    case SyntaxKind.NumericLiteral:
    case SyntaxKind.BigIntLiteral:
    case SyntaxKind.StringLiteral:
    case SyntaxKind.RegularExpressionLiteral:
    case SyntaxKind.TemplateHead:
    case SyntaxKind.NoSubstitutionTemplateLiteral:
      return 0;
    case SyntaxKind.GreaterThanGreaterThanGreaterThanToken:
    case SyntaxKind.EqualsEqualsEqualsToken:
    case SyntaxKind.ExclamationEqualsEqualsToken:
    case SyntaxKind.AsteriskAsteriskEqualsToken:
    case SyntaxKind.LessThanLessThanEqualsToken:
    case SyntaxKind.GreaterThanGreaterThanEqualsToken:
    case SyntaxKind.BarBarEqualsToken:
    case SyntaxKind.AmpersandAmpersandEqualsToken:
    case SyntaxKind.QuestionQuestionEqualsToken:
      return 3;
    case SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken:
      return 4;
    case SyntaxKind.DotDotDotToken:
      return 3;
    case SyntaxKind.EqualsGreaterThanToken:
    case SyntaxKind.LessThanEqualsToken:
    case SyntaxKind.GreaterThanEqualsToken:
    case SyntaxKind.EqualsEqualsToken:
    case SyntaxKind.ExclamationEqualsToken:
    case SyntaxKind.AsteriskAsteriskToken:
    case SyntaxKind.PlusPlusToken:
    case SyntaxKind.MinusMinusToken:
    case SyntaxKind.LessThanLessThanToken:
    case SyntaxKind.GreaterThanGreaterThanToken:
    case SyntaxKind.AmpersandAmpersandToken:
    case SyntaxKind.BarBarToken:
    case SyntaxKind.QuestionQuestionToken:
    case SyntaxKind.PlusEqualsToken:
    case SyntaxKind.MinusEqualsToken:
    case SyntaxKind.AsteriskEqualsToken:
    case SyntaxKind.SlashEqualsToken:
    case SyntaxKind.PercentEqualsToken:
    case SyntaxKind.AmpersandEqualsToken:
    case SyntaxKind.BarEqualsToken:
    case SyntaxKind.QuestionDotToken:
      return 2;
    case SyntaxKind.BreakKeyword:
    case SyntaxKind.FalseKeyword:
    case SyntaxKind.CatchKeyword:
    case SyntaxKind.ClassKeyword:
    case SyntaxKind.ConstKeyword:
      return 5;
    case SyntaxKind.CaseKeyword:
    case SyntaxKind.EnumKeyword:
    case SyntaxKind.NullKeyword:
    case SyntaxKind.TrueKeyword:
    case SyntaxKind.ElseKeyword:
    case SyntaxKind.LetKeyword:
    case SyntaxKind.TypeKeyword:
    case SyntaxKind.FromKeyword:
      return 4;
    case SyntaxKind.DefaultKeyword:
    case SyntaxKind.FinallyKeyword:
      return 7;
    case SyntaxKind.ExportKeyword:
    case SyntaxKind.ReturnKeyword:
    case SyntaxKind.SwitchKeyword:
    case SyntaxKind.DeleteKeyword:
    case SyntaxKind.ImportKeyword:
    case SyntaxKind.TypeofKeyword:
      return 6;
    case SyntaxKind.ContinueKeyword:
    case SyntaxKind.FunctionKeyword:
      return 8;
    case SyntaxKind.ForKeyword:
    case SyntaxKind.NewKeyword:
    case SyntaxKind.TryKeyword:
    case SyntaxKind.VarKeyword:
      return 3;
    case SyntaxKind.IfKeyword:
    case SyntaxKind.InKeyword:
    case SyntaxKind.AsKeyword:
    case SyntaxKind.OfKeyword:
      return 2;
    case SyntaxKind.InstanceOfKeyword:
      return 10;
    case SyntaxKind.ThrowKeyword:
    case SyntaxKind.WhileKeyword:
    case SyntaxKind.AwaitKeyword:
    case SyntaxKind.AsyncKeyword:
      return 5;
    case SyntaxKind.InterfaceKeyword:
    case SyntaxKind.SatisfiesKeyword:
      return 9;
    default:
      return 1;
  }
}

function isSpace(byte: number): boolean {
  return byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d;
}

function isDigit(byte: number): boolean { return byte >= 0x30 && byte <= 0x39; }
function isHexDigit(byte: number): boolean {
  return isDigit(byte) || (byte >= 0x41 && byte <= 0x46) || (byte >= 0x61 && byte <= 0x66);
}

function validateNumericSeparators(source: Bytes, start: number, end: number, radix: number): void {
  for (let at = start; at < end; at++) {
    if (source.getUint8(at) !== 0x5f) continue;
    if (at === start || at + 1 >= end)
      throw new SyntaxError(`numeric separator must be between digits at byte ${at}`);
    const previous = source.getUint8(at - 1);
    const next = source.getUint8(at + 1);
    let previousIsDigit = false;
    let nextIsDigit = false;
    switch (radix) {
      case 2:
        previousIsDigit = previous === 0x30 || previous === 0x31;
        nextIsDigit = next === 0x30 || next === 0x31;
        break;
      case 8:
        previousIsDigit = previous >= 0x30 && previous <= 0x37;
        nextIsDigit = next >= 0x30 && next <= 0x37;
        break;
      case 16:
        previousIsDigit = isHexDigit(previous);
        nextIsDigit = isHexDigit(next);
        break;
      default:
        previousIsDigit = isDigit(previous);
        nextIsDigit = isDigit(next);
        break;
    }
    if (!previousIsDigit || !nextIsDigit)
      throw new SyntaxError(`numeric separator must be between digits at byte ${at}`);
  }
}
function isIdentStart(byte: number): boolean {
  return byte === 0x24 || byte === 0x5f || (byte >= 0x41 && byte <= 0x5a) ||
    (byte >= 0x61 && byte <= 0x7a) || byte >= 0x80;
}
function isIdentPart(byte: number): boolean { return isIdentStart(byte) || isDigit(byte); }

function operatorMatch(source: Bytes, start: number, text: string, kind: number): number {
  if (start + text.length > source.length) return 0;
  for (let index = 0; index < text.length; index++)
    if (source.getUint8(start + index) !== text.charCodeAt(index)) return 0;
  return (kind << 8) | text.length;
}

function regexCanFollow(kind: number): boolean {
  switch (kind) {
    case SyntaxKind.EndOfFileToken:
    case SyntaxKind.OpenParenToken:
    case SyntaxKind.OpenBracketToken:
    case SyntaxKind.OpenBraceToken:
    case SyntaxKind.CommaToken:
    case SyntaxKind.ColonToken:
    case SyntaxKind.SemicolonToken:
    case SyntaxKind.EqualsToken:
    case SyntaxKind.PlusEqualsToken:
    case SyntaxKind.MinusEqualsToken:
    case SyntaxKind.AsteriskEqualsToken:
    case SyntaxKind.SlashEqualsToken:
    case SyntaxKind.PercentEqualsToken:
    case SyntaxKind.QuestionToken:
    case SyntaxKind.BarBarToken:
    case SyntaxKind.AmpersandAmpersandToken:
    case SyntaxKind.BarToken:
    case SyntaxKind.AmpersandToken:
    case SyntaxKind.CaretToken:
    case SyntaxKind.ReturnKeyword:
    case SyntaxKind.ThrowKeyword:
    case SyntaxKind.CaseKeyword:
    case SyntaxKind.EqualsGreaterThanToken:
    case SyntaxKind.ExclamationToken:
    case SyntaxKind.TildeToken:
      return true;
    default:
      return false;
  }
}

function operatorToken(source: Bytes, start: number): number {
  const first = source.getUint8(start);
  let encoded = 0;
  switch (first) {
    case 62:
      encoded = operatorMatch(source, start, ">>>=", SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, ">>>", SyntaxKind.GreaterThanGreaterThanGreaterThanToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, ">>=", SyntaxKind.GreaterThanGreaterThanEqualsToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, ">=", SyntaxKind.GreaterThanEqualsToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, ">>", SyntaxKind.GreaterThanGreaterThanToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, ">", SyntaxKind.GreaterThanToken);
      if (encoded !== 0) return encoded;
      break;
    case 61:
      encoded = operatorMatch(source, start, "===", SyntaxKind.EqualsEqualsEqualsToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "=>", SyntaxKind.EqualsGreaterThanToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "==", SyntaxKind.EqualsEqualsToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "=", SyntaxKind.EqualsToken);
      if (encoded !== 0) return encoded;
      break;
    case 33:
      encoded = operatorMatch(source, start, "!==", SyntaxKind.ExclamationEqualsEqualsToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "!=", SyntaxKind.ExclamationEqualsToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "!", SyntaxKind.ExclamationToken);
      if (encoded !== 0) return encoded;
      break;
    case 42:
      encoded = operatorMatch(source, start, "**=", SyntaxKind.AsteriskAsteriskEqualsToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "*=", SyntaxKind.AsteriskEqualsToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "**", SyntaxKind.AsteriskAsteriskToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "*", SyntaxKind.AsteriskToken);
      if (encoded !== 0) return encoded;
      break;
    case 60:
      encoded = operatorMatch(source, start, "<<=", SyntaxKind.LessThanLessThanEqualsToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "<=", SyntaxKind.LessThanEqualsToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "<<", SyntaxKind.LessThanLessThanToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "<", SyntaxKind.LessThanToken);
      if (encoded !== 0) return encoded;
      break;
    case 38:
      encoded = operatorMatch(source, start, "&&=", SyntaxKind.AmpersandAmpersandEqualsToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "&&", SyntaxKind.AmpersandAmpersandToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "&=", SyntaxKind.AmpersandEqualsToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "&", SyntaxKind.AmpersandToken);
      if (encoded !== 0) return encoded;
      break;
    case 124:
      encoded = operatorMatch(source, start, "||=", SyntaxKind.BarBarEqualsToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "||", SyntaxKind.BarBarToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "|=", SyntaxKind.BarEqualsToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "|", SyntaxKind.BarToken);
      if (encoded !== 0) return encoded;
      break;
    case 63:
      encoded = operatorMatch(source, start, "??=", SyntaxKind.QuestionQuestionEqualsToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "??", SyntaxKind.QuestionQuestionToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "?.", SyntaxKind.QuestionDotToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "?", SyntaxKind.QuestionToken);
      if (encoded !== 0) return encoded;
      break;
    case 43:
      encoded = operatorMatch(source, start, "++", SyntaxKind.PlusPlusToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "+=", SyntaxKind.PlusEqualsToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "+", SyntaxKind.PlusToken);
      if (encoded !== 0) return encoded;
      break;
    case 45:
      encoded = operatorMatch(source, start, "--", SyntaxKind.MinusMinusToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "-=", SyntaxKind.MinusEqualsToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "-", SyntaxKind.MinusToken);
      if (encoded !== 0) return encoded;
      break;
    case 47:
      encoded = operatorMatch(source, start, "/=", SyntaxKind.SlashEqualsToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "/", SyntaxKind.SlashToken);
      if (encoded !== 0) return encoded;
      break;
    case 37:
      encoded = operatorMatch(source, start, "%=", SyntaxKind.PercentEqualsToken);
      if (encoded !== 0) return encoded;
      encoded = operatorMatch(source, start, "%", SyntaxKind.PercentToken);
      if (encoded !== 0) return encoded;
      break;
    case 94:
      encoded = operatorMatch(source, start, "^", SyntaxKind.CaretToken);
      if (encoded !== 0) return encoded;
      break;
    case 126:
      encoded = operatorMatch(source, start, "~", SyntaxKind.TildeToken);
      if (encoded !== 0) return encoded;
      break;
    default:
      return 0;
  }
  return 0;
}

type LexerState = { previousKind: number };

function pushToken(state: LexerState, kinds: Bytes, starts: Bytes, kind: number, start: number): number {
  const index = kinds.length;
  kinds.push(kind);
  state.previousKind = kind;
  starts.setUint32(start);
  return index;
}

function recordTokenLengthEntry(tokenLengths: Bytes, index: number, start: number, end: number): void {
  tokenLengths.setUint32(index);
  tokenLengths.setUint32(end - start);
}

export function lex(source: Bytes): LexResult {
  const kinds = new Bytes(16);
  const starts = new Bytes(64);
  const tokenLengths = new Bytes(64);
  let cursor = 0;
  const state: LexerState = { previousKind: SyntaxKind.EndOfFileToken };

                                                         
                               
                     
                        
                            
                 
    

                                                                                  
                                  
                                        
    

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
    if (byte === 0x2f && regexCanFollow(state.previousKind)) {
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
      recordTokenLengthEntry(tokenLengths, pushToken(state, kinds, starts, SyntaxKind.RegularExpressionLiteral, start), start, cursor);
      continue;
    }
    if (isIdentStart(byte)) {
      cursor++;
      while (cursor < source.length && isIdentPart(source.getUint8(cursor))) cursor++;
      const kind = keywordKind(source, start, cursor);
      const index = pushToken(state, kinds, starts, kind, start);
      if (kind === SyntaxKind.Identifier) recordTokenLengthEntry(tokenLengths, index, start, cursor);
      continue;
    }
    if (byte === 0x2e && cursor + 1 < source.length && isDigit(source.getUint8(cursor + 1))) {
      cursor++;
      while (cursor < source.length && (isDigit(source.getUint8(cursor)) || source.getUint8(cursor) === 0x5f)) cursor++;
      if (cursor < source.length && (source.getUint8(cursor) === 0x65 || source.getUint8(cursor) === 0x45)) {
        cursor++;
        if (cursor < source.length && (source.getUint8(cursor) === 0x2b || source.getUint8(cursor) === 0x2d)) cursor++;
        const exponentStart = cursor;
        while (cursor < source.length && (isDigit(source.getUint8(cursor)) || source.getUint8(cursor) === 0x5f)) cursor++;
        if (cursor === exponentStart) throw new SyntaxError(`numeric exponent requires digits at byte ${start}`);
      }
      validateNumericSeparators(source, start + 1, cursor, 10);
      recordTokenLengthEntry(tokenLengths, pushToken(state, kinds, starts, SyntaxKind.NumericLiteral, start), start, cursor);
      continue;
    }

    if (isDigit(byte)) {
      // Keep radix-prefixed integers as one token and validate separators in-place.
      if (byte === 0x30 && cursor + 1 < source.length) {
        const prefix = source.getUint8(cursor + 1) | 0x20;
        if (prefix === 0x78 || prefix === 0x62 || prefix === 0x6f) {
          const radix = prefix === 0x78 ? 16 : prefix === 0x62 ? 2 : 8;
          cursor += 2;
          let digitCount = 0;
          while (cursor < source.length) {
            const current = source.getUint8(cursor);
            let digit: boolean;
            switch (radix) {
              case 16: digit = isHexDigit(current); break;
              case 2: digit = current === 0x30 || current === 0x31; break;
              default: digit = current >= 0x30 && current <= 0x37;
            }
            if (digit) {
              digitCount++;
              cursor++;
            } else if (current === 0x5f) {
              cursor++;
            } else {
              break;
            }
          }
          if (digitCount === 0) throw new SyntaxError(`numeric base prefix requires digits at byte ${start}`);
          validateNumericSeparators(source, start + 2, cursor, radix);
          let kind = SyntaxKind.NumericLiteral;
          if (cursor < source.length && source.getUint8(cursor) === 0x6e) {
            kind = SyntaxKind.BigIntLiteral;
            cursor++;
          }
          recordTokenLengthEntry(tokenLengths, pushToken(state, kinds, starts, kind, start), start, cursor);
          continue;
        }
      }

      cursor++;
      while (cursor < source.length && (isDigit(source.getUint8(cursor)) || source.getUint8(cursor) === 0x5f)) cursor++;
      let hasDecimalPoint = false;
      let hasExponent = false;
      // A decimal point belongs to this number only when it follows the integer digits.
      if (cursor < source.length && source.getUint8(cursor) === 0x2e) {
        hasDecimalPoint = true;
        cursor++;
        while (cursor < source.length && (isDigit(source.getUint8(cursor)) || source.getUint8(cursor) === 0x5f)) cursor++;
      }
      // Consume an exponent suffix, including its optional sign and decimal digits.
      if (cursor < source.length && (source.getUint8(cursor) === 0x65 || source.getUint8(cursor) === 0x45)) {
        hasExponent = true;
        cursor++;
        if (cursor < source.length && (source.getUint8(cursor) === 0x2b || source.getUint8(cursor) === 0x2d)) cursor++;
        const exponentStart = cursor;
        while (cursor < source.length && (isDigit(source.getUint8(cursor)) || source.getUint8(cursor) === 0x5f)) cursor++;
        if (cursor === exponentStart) throw new SyntaxError(`numeric exponent requires digits at byte ${start}`);
      }
      validateNumericSeparators(source, start, cursor, 10);
      let kind = SyntaxKind.NumericLiteral;
      if (!hasDecimalPoint && !hasExponent && cursor < source.length && source.getUint8(cursor) === 0x6e) {
        kind = SyntaxKind.BigIntLiteral;
        cursor++;
      }
      recordTokenLengthEntry(tokenLengths, pushToken(state, kinds, starts, kind, start), start, cursor);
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
        recordTokenLengthEntry(tokenLengths, pushToken(state, kinds, starts, kind, start), start, cursor);
        continue;
      }
      case 0x3d: case 0x21: case 0x3c: case 0x3e:
      case 0x2b: case 0x2d: case 0x2a: case 0x2f: case 0x25:
      case 0x26: case 0x7c: case 0x5e: case 0x7e: case 0x3f: {
        const operator = operatorToken(source, cursor);
        if (operator === 0) throw new SyntaxError(`unknown operator at byte ${cursor}`);
        const length = operator & 0xff;
        cursor += length;
        pushToken(state, kinds, starts, operator >>> 8, start);
        continue;
      }
      case 0x28: pushToken(state, kinds, starts, SyntaxKind.OpenParenToken, start); break;
      case 0x29: pushToken(state, kinds, starts, SyntaxKind.CloseParenToken, start); break;
      case 0x7b: pushToken(state, kinds, starts, SyntaxKind.OpenBraceToken, start); break;
      case 0x7d: pushToken(state, kinds, starts, SyntaxKind.CloseBraceToken, start); break;
      case 0x5b: pushToken(state, kinds, starts, SyntaxKind.OpenBracketToken, start); break;
      case 0x5d: pushToken(state, kinds, starts, SyntaxKind.CloseBracketToken, start); break;
      case 0x2e:
        if (cursor + 2 < source.length && source.getUint8(cursor + 1) === 0x2e &&
            source.getUint8(cursor + 2) === 0x2e) {
          cursor += 3;
          pushToken(state, kinds, starts, SyntaxKind.DotDotDotToken, start);
          continue;
        }
        pushToken(state, kinds, starts, SyntaxKind.DotToken, start);
        break;
      case 0x2c: pushToken(state, kinds, starts, SyntaxKind.CommaToken, start); break;
      case 0x3b: pushToken(state, kinds, starts, SyntaxKind.SemicolonToken, start); break;
      case 0x3a: pushToken(state, kinds, starts, SyntaxKind.ColonToken, start); break;
      default: throw new SyntaxError(`unexpected byte 0x${byte.toString(16)} at ${cursor}`);
    }
    cursor++;
  }

  pushToken(state, kinds, starts, SyntaxKind.EndOfFileToken, source.length);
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

function wordEquals(source: Bytes, start: number, text: string): boolean {
  for (let index = 0; index < text.length; index++)
    if (source.getUint8(start + index) !== text.charCodeAt(index)) return false;
  return true;
}

function keywordKind(source: Bytes, start: number, end: number): number {
  switch (end - start) {
    case 2:
      if (wordEquals(source, start, "if")) return SyntaxKind.IfKeyword;
      if (wordEquals(source, start, "in")) return SyntaxKind.InKeyword;
      if (wordEquals(source, start, "as")) return SyntaxKind.AsKeyword;
      if (wordEquals(source, start, "of")) return SyntaxKind.OfKeyword;
      break;
    case 3:
      if (wordEquals(source, start, "for")) return SyntaxKind.ForKeyword;
      if (wordEquals(source, start, "new")) return SyntaxKind.NewKeyword;
      if (wordEquals(source, start, "try")) return SyntaxKind.TryKeyword;
      if (wordEquals(source, start, "var")) return SyntaxKind.VarKeyword;
      if (wordEquals(source, start, "let")) return SyntaxKind.LetKeyword;
      break;
    case 4:
      if (wordEquals(source, start, "case")) return SyntaxKind.CaseKeyword;
      if (wordEquals(source, start, "enum")) return SyntaxKind.EnumKeyword;
      if (wordEquals(source, start, "null")) return SyntaxKind.NullKeyword;
      if (wordEquals(source, start, "true")) return SyntaxKind.TrueKeyword;
      if (wordEquals(source, start, "else")) return SyntaxKind.ElseKeyword;
      if (wordEquals(source, start, "from")) return SyntaxKind.FromKeyword;
      if (wordEquals(source, start, "type")) return SyntaxKind.TypeKeyword;
      break;
    case 5:
      if (wordEquals(source, start, "break")) return SyntaxKind.BreakKeyword;
      if (wordEquals(source, start, "false")) return SyntaxKind.FalseKeyword;
      if (wordEquals(source, start, "catch")) return SyntaxKind.CatchKeyword;
      if (wordEquals(source, start, "class")) return SyntaxKind.ClassKeyword;
      if (wordEquals(source, start, "const")) return SyntaxKind.ConstKeyword;
      if (wordEquals(source, start, "throw")) return SyntaxKind.ThrowKeyword;
      if (wordEquals(source, start, "while")) return SyntaxKind.WhileKeyword;
      if (wordEquals(source, start, "await")) return SyntaxKind.AwaitKeyword;
      if (wordEquals(source, start, "async")) return SyntaxKind.AsyncKeyword;
      break;
    case 6:
      if (wordEquals(source, start, "export")) return SyntaxKind.ExportKeyword;
      if (wordEquals(source, start, "return")) return SyntaxKind.ReturnKeyword;
      if (wordEquals(source, start, "switch")) return SyntaxKind.SwitchKeyword;
      if (wordEquals(source, start, "delete")) return SyntaxKind.DeleteKeyword;
      if (wordEquals(source, start, "import")) return SyntaxKind.ImportKeyword;
      if (wordEquals(source, start, "typeof")) return SyntaxKind.TypeOfKeyword;
      break;
    case 7:
      if (wordEquals(source, start, "default")) return SyntaxKind.DefaultKeyword;
      if (wordEquals(source, start, "finally")) return SyntaxKind.FinallyKeyword;
      break;
    case 8:
      if (wordEquals(source, start, "continue")) return SyntaxKind.ContinueKeyword;
      if (wordEquals(source, start, "function")) return SyntaxKind.FunctionKeyword;
      break;
    case 9:
      if (wordEquals(source, start, "interface")) return SyntaxKind.InterfaceKeyword;
      if (wordEquals(source, start, "satisfies")) return SyntaxKind.SatisfiesKeyword;
      break;
    case 10:
      if (wordEquals(source, start, "instanceof")) return SyntaxKind.InstanceOfKeyword;
      break;
    default:
      break;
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
  const fixedLength = fixedKindLength(kind);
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
