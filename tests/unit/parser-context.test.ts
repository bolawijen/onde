import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { eat, type ParseContext } from "../../node_modules/parser/lexer";
import { SyntaxKind } from "../../node_modules/syntax";
import { createContext, type CompileContext } from "../../node_modules/codegen/context";
import { createParseContext } from "../../node_modules/parser/parse";
import { PARSE_CONTEXT_FIELDS, PARSE_CONTEXT_ARRAY_FIELDS, PARSE_CONTEXT_BYTE_FIELDS } from "../../node_modules/parser/context-fields";
import { COMPILER_CONTEXT_ARRAY_FIELDS } from "../../node_modules/codegen/eval-property-access";
import { checkpointContext, restoreContext } from "../../node_modules/codegen/checkpoint";
import { readIntern, readInternText, writeIntern, writeInternBytes } from "../../node_modules/codegen/name";
import { objectLayoutForName } from "../../node_modules/codegen/tables";
import { readU32, writeU32 } from "../../node_modules/codegen/args";
import { setParameterType } from "../../node_modules/codegen/binding-types";

function sourceBytes(source: string): Bytes {
  const bytes = new Bytes();
  bytes.writeUtf8(source);
  return bytes;
}

test("ParseContext carries lexer and scanner state", () => {
  const parseCtx: ParseContext = {
    source: sourceBytes("  1"),
    index: 0,
    tokenStart: 0,
    token: SyntaxKind.EndOfFileToken,
    braceDepth: 0,
    parenDepth: 0,
    bracketDepth: 0,
    scanIndex: 0,
    specifierStart: 0,
    moduleSpecifier: "",
    moduleSpecifiers: [],
    stringVals: new Bytes(),
    nameTokenIds: [],
    nameSourceStarts: [],
    nameSourceLengths: [],
    nameSymbolIds: [],
    dataOffsets: [],
    bufferSizes: [], arrayVars: [], integerArrayVars: [], bufferSigned: [],
    bufferLengths: [], bufferByteOffsets: [], bufferBackingIds: [],
    runtimeStringVars: [], floatVars: [], booleanVars: [], undefinedVars: [],
    nullVars: [], bigintVars: [], functionVars: [],
    integerVars: new Uint8Array(0), int32Vars: new Uint8Array(0), contextParams: [],
    blobLengths: [], blobOffsets: [], blobTypes: [], objectLayouts: [],
  };
  expect(eat(parseCtx)).toBe(SyntaxKind.NumericLiteral);
  expect(parseCtx.tokenStart).toBe(2);
  expect(parseCtx.index).toBe(3);
});

test("ParseContext byte columns use growable Bytes storage", () => {
  const parseCtx = createParseContext(new Bytes());
  parseCtx.fieldKinds!.push(1);
  parseCtx.fieldModifiers!.push(SyntaxKind.ConstKeyword);
  expect(parseCtx.fieldKinds!.getUint8(0)).toBe(1);
  expect(parseCtx.fieldModifiers!.getUint8(0)).toBe(SyntaxKind.ConstKeyword);
  expect(Array.isArray(parseCtx.fieldNames)).toBe(true);
  expect(Array.isArray(parseCtx.fieldValues)).toBe(true);
});

test("createContext returns CompileContext", () => {
  const compileCtx: CompileContext = createContext();
  expect(compileCtx.currentParseContext).toBeUndefined();
  expect("fieldNames" in compileCtx).toBe(false);
  expect("integerVars" in compileCtx).toBe(false);
  expect("contextParams" in compileCtx).toBe(false);
  expect("bufferSizes" in compileCtx).toBe(false);
  expect("arrayVars" in compileCtx).toBe(false);
  expect("bufferLengths" in compileCtx).toBe(false);
  expect("dataOffsets" in compileCtx).toBe(false);
  expect("objectLayouts" in compileCtx).toBe(false);
  expect(createParseContext(new Bytes()).fieldNames).toEqual([]);
});

test("intern IDs are local to each ParseContext", () => {
  const compileCtx = createContext();
  const first = createParseContext(new Bytes());
  const second = createParseContext(new Bytes());

  compileCtx.currentParseContext = first;
  expect(writeIntern("alpha", compileCtx)).toBe(0);
  compileCtx.currentParseContext = second;
  expect(writeIntern("beta", compileCtx)).toBe(0);
  expect(readIntern("alpha", compileCtx)).toBe(-1);
  expect(readInternText(0, compileCtx)).toBe("beta");

  compileCtx.currentParseContext = first;
  expect(readInternText(0, compileCtx)).toBe("alpha");
  expect(readIntern("alpha", compileCtx)).toBe(0);
});
test("ParseContext name IDs reference token spans instead of a byte pool", () => {
  const compileCtx = createContext();
  const parseCtx = createParseContext(sourceBytes("alpha"));
  compileCtx.currentParseContext = parseCtx;

  const kind = eat(parseCtx);
  const tokens = new Bytes();
  tokens.push(kind);
  parseCtx.tokens = tokens;
  parseCtx.tokenStarts = [0];
  parseCtx.tokenEnds = [5];

  const id = writeInternBytes(parseCtx.source, 0, 5, compileCtx);
  expect(id).toBe(0);
  expect(parseCtx.nameTokenIds[id]).toBe(0);
  expect(parseCtx.nameSourceStarts[id]).toBe(0);
  expect(parseCtx.nameSourceLengths[id]).toBe(5);
  expect(parseCtx.nameSymbolIds[id]).toBe(-1);
  expect(writeIntern("alpha", compileCtx)).toBe(id);
  expect(readInternText(id, compileCtx)).toBe("alpha");
  expect("internPool" in parseCtx).toBe(false);
});

test("ParseContext native field metadata matches createParseContext layout", () => {
  const parseCtx = createParseContext(new Bytes());
  expect(PARSE_CONTEXT_FIELDS).toEqual(Object.keys(parseCtx));
  expect(PARSE_CONTEXT_ARRAY_FIELDS).toContain("runtimeStringVars");
  expect(PARSE_CONTEXT_ARRAY_FIELDS).toContain("contextParams");
  expect(PARSE_CONTEXT_ARRAY_FIELDS).toContain("bufferSizes");
  expect(PARSE_CONTEXT_ARRAY_FIELDS).toContain("arrayVars");
  expect(PARSE_CONTEXT_ARRAY_FIELDS).toContain("bufferLengths");
  expect(PARSE_CONTEXT_ARRAY_FIELDS).toContain("dataOffsets");
  expect(PARSE_CONTEXT_ARRAY_FIELDS).toContain("blobLengths");
  expect(PARSE_CONTEXT_ARRAY_FIELDS).toContain("blobOffsets");
  expect(PARSE_CONTEXT_ARRAY_FIELDS).toContain("blobTypes");
  expect(PARSE_CONTEXT_ARRAY_FIELDS).toContain("objectLayouts");
  expect(COMPILER_CONTEXT_ARRAY_FIELDS).not.toContain("dataOffsets");
  expect(COMPILER_CONTEXT_ARRAY_FIELDS).not.toContain("objectLayouts");
  expect(PARSE_CONTEXT_BYTE_FIELDS).toContain("stringVals");
  expect(PARSE_CONTEXT_BYTE_FIELDS).toContain("integerVars");
  expect(PARSE_CONTEXT_BYTE_FIELDS).toContain("int32Vars");
});

test("checkpoint restores scalar binding columns with their owning ParseContext", () => {
  const compileCtx = createContext();
  const parseCtx = createParseContext(new Bytes());
  compileCtx.currentParseContext = parseCtx;
  const id = writeIntern("value", compileCtx);
  setParameterType(id, "number", compileCtx);

  const snapshot = checkpointContext(compileCtx);
  setParameterType(id, "string", compileCtx);
  expect(parseCtx.runtimeStringVars[id]).toBe(1);
  restoreContext(compileCtx, snapshot);

  expect(parseCtx.integerVars[id]).toBe(1);
  expect(parseCtx.runtimeStringVars[id]).toBe(0);
});

test("array and buffer metadata stays local and is restored with its ParseContext", () => {
  const compileCtx = createContext();
  const first = createParseContext(new Bytes());
  const second = createParseContext(new Bytes());

  compileCtx.currentParseContext = first;
  const id = writeIntern("values", compileCtx);
  first.arrayVars[id] = 1;
  first.bufferSizes[id] = 8;
  first.bufferLengths[id] = 2;
  first.bufferSigned[id] = 1;
  first.bufferBackingIds[id] = id;

  expect(second.arrayVars[id]).toBeUndefined();
  expect(second.bufferSizes[id]).toBeUndefined();
  expect(second.bufferLengths[id]).toBeUndefined();

  const snapshot = checkpointContext(compileCtx);
  first.arrayVars[id] = 0;
  first.bufferSizes[id] = 1;
  first.bufferLengths[id] = 0;
  first.bufferSigned[id] = 0;
  first.bufferBackingIds[id] = -1;
  restoreContext(compileCtx, snapshot);

  expect(first.arrayVars[id]).toBe(1);
  expect(first.bufferSizes[id]).toBe(8);
  expect(first.bufferLengths[id]).toBe(2);
  expect(first.bufferSigned[id]).toBe(1);
  expect(first.bufferBackingIds[id]).toBe(id);
});

test("data offsets are local to each ParseContext and checkpointed", () => {
  const compileCtx = createContext();
  const first = createParseContext(new Bytes());
  const second = createParseContext(new Bytes());

  compileCtx.currentParseContext = first;
  first.dataOffsets[0] = 24;
  expect(second.dataOffsets[0]).toBeUndefined();

  const snapshot = checkpointContext(compileCtx);
  first.dataOffsets[0] = 48;
  restoreContext(compileCtx, snapshot);

  expect(first.dataOffsets[0]).toBe(24);
  expect(second.dataOffsets[0]).toBeUndefined();
});

test("string value slots are local to each ParseContext", () => {
  const compileCtx = createContext();
  const first = createParseContext(new Bytes());
  const second = createParseContext(new Bytes());

  compileCtx.currentParseContext = first;
  const nameId = writeIntern("message", compileCtx);
  writeU32(first.stringVals, nameId, 77);

  expect(readU32(first.stringVals, nameId)).toBe(77);
  expect(readU32(second.stringVals, nameId)).toBeUndefined();

  const snapshot = checkpointContext(compileCtx);
  writeU32(first.stringVals, nameId, 99);
  restoreContext(compileCtx, snapshot);

  expect(readU32(first.stringVals, nameId)).toBe(77);
  expect(readU32(second.stringVals, nameId)).toBeUndefined();
});

test("blob metadata is local to each ParseContext and checkpointed", () => {
  const compileCtx = createContext();
  const first = createParseContext(new Bytes());
  const second = createParseContext(new Bytes());

  compileCtx.currentParseContext = first;
  const id = writeIntern("payload", compileCtx);
  first.blobLengths[id] = 4;
  first.blobOffsets[id] = 128;
  first.blobTypes[id] = 256;

  expect(second.blobLengths[id]).toBeUndefined();
  expect(second.blobOffsets[id]).toBeUndefined();
  expect(second.blobTypes[id]).toBeUndefined();

  const snapshot = checkpointContext(compileCtx);
  first.blobLengths[id] = 8;
  first.blobOffsets[id] = 512;
  first.blobTypes[id] = 1024;
  restoreContext(compileCtx, snapshot);

  expect(first.blobLengths[id]).toBe(4);
  expect(first.blobOffsets[id]).toBe(128);
  expect(first.blobTypes[id]).toBe(256);
  expect(second.blobLengths[id]).toBeUndefined();
});

test("object layout name mappings are local to each ParseContext and checkpointed", () => {
  const compileCtx = createContext();
  const first = createParseContext(new Bytes());
  const second = createParseContext(new Bytes());

  compileCtx.currentParseContext = first;
  const firstId = writeIntern("record", compileCtx);
  expect(firstId).toBe(0);
  first.objectLayouts[firstId] = 7;

  compileCtx.currentParseContext = second;
  const secondId = writeIntern("other", compileCtx);
  expect(secondId).toBe(0);
  second.objectLayouts[secondId] = 11;

  expect(objectLayoutForName("other", compileCtx)).toBe(11);
  expect(objectLayoutForName("record", compileCtx)).toBe(-1);

  const snapshot = checkpointContext(compileCtx);
  second.objectLayouts[secondId] = 19;
  restoreContext(compileCtx, snapshot);
  expect(second.objectLayouts[secondId]).toBe(11);

  compileCtx.currentParseContext = first;
  expect(objectLayoutForName("record", compileCtx)).toBe(7);
  expect(first.objectLayouts[firstId]).toBe(7);
});
