import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { readArrayElements } from "../../node_modules/parser/array-elements";
import { createParseContext } from "../../node_modules/parser/parse";
import { eat } from "../../node_modules/parser/lexer";
import { SyntaxKind } from "../../node_modules/syntax";

function bytes(text: string): Bytes {
  const source = new Bytes(text.length);
  for (let index = 0; index < text.length; index++) source.push(text.charCodeAt(index));
  return source;
}

function openArray(text: string) {
  const source = bytes(text);
  const context = createParseContext(source);
  expect(eat(context)).toBe(SyntaxKind.OpenBracketToken);
  return { source, context };
}

test("array element starts and token indexes use aligned columns", () => {
  const text = "[11, 22, 33]";
  const { source, context } = openArray(text);
  const scan = readArrayElements(context);

  expect(scan.elementStarts).toEqual([text.indexOf("11"), text.indexOf("22"), text.indexOf("33")]);
  expect(scan.elementTokenIndexes).toEqual([undefined, undefined, undefined]);
  expect(scan.elementStarts).toHaveLength(scan.elementTokenIndexes.length);
  expect(scan).not.toHaveProperty("elements");
  expect(context.index).toBe(source.length);
});

test("nested array literal spreads flatten into aligned columns", () => {
  const text = "[11, ...[22, ...[33]], 44]";
  const { context } = openArray(text);
  const scan = readArrayElements(context);

  expect(scan.unsupported).toBe(false);
  expect(scan.elementStarts).toEqual([
    text.indexOf("11"), text.indexOf("22"), text.indexOf("33"), text.indexOf("44"),
  ]);
  expect(scan.elementTokenIndexes).toEqual([undefined, undefined, undefined, undefined]);
  expect(scan.elementStarts).toHaveLength(scan.elementTokenIndexes.length);
});

test("pretokenized array elements preserve their token indexes in a parallel column", () => {
  const text = "[11, ...[22, 33], 44]";
  const source = bytes(text);
  const tokenContext = createParseContext(source);
  const tokenKinds = new Bytes(source.length);
  const tokenStarts: number[] = [];
  const tokenEnds: number[] = [];

  while (true) {
    const kind = eat(tokenContext);
    if (kind === SyntaxKind.EndOfFileToken) break;
    tokenKinds.push(kind);
    tokenStarts.push(tokenContext.tokenStart);
    tokenEnds.push(tokenContext.index);
  }

  const context = createParseContext(source);
  context.tokenKinds = tokenKinds;
  context.tokenStarts = tokenStarts;
  context.tokenEnds = tokenEnds;
  context.tokenIndex = 0;
  expect(eat(context)).toBe(SyntaxKind.OpenBracketToken);
  const scan = readArrayElements(context);
  const expectedStarts = [
    text.indexOf("11"), text.indexOf("22"), text.indexOf("33"), text.indexOf("44"),
  ];

  expect(scan.elementStarts).toEqual(expectedStarts);
  expect(scan.elementTokenIndexes).toEqual(expectedStarts.map(start => tokenStarts.indexOf(start)));
  expect(scan.elementStarts).toHaveLength(scan.elementTokenIndexes.length);
});

test("unsupported runtime spreads keep supported element columns aligned", () => {
  const text = "[11, ...source, 22]";
  const { context } = openArray(text);
  const scan = readArrayElements(context);

  expect(scan.unsupported).toBe(true);
  expect(scan.elementStarts).toEqual([text.indexOf("11"), text.indexOf("22")]);
  expect(scan.elementTokenIndexes).toEqual([undefined, undefined]);
  expect(scan.elementStarts).toHaveLength(scan.elementTokenIndexes.length);
});
