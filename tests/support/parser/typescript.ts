import * as ts from "../../../lib/typescript.js";
import { appendNode, createAstTable } from "../../../node_modules/ast";
import type { AstTable } from "../../../node_modules/ast";
import { parseSource } from "../../../node_modules/parser/parse";
import { eat } from "../../../node_modules/parser/lexer";
import { Bytes } from "../../../node_modules/bytes";
import { SyntaxKind, prefixKind } from "../../../node_modules/syntax";

type NormalizedChild = ts.Node | {
  kind: number;
  start: number;
  end: number;
  children?: NormalizedChild[];
  __ondeSynthetic?: true;
};

function sourceNodeStart(text: string, start: number, end: number): number {
  let at = start;
  while (at < end) {
    const char = text[at];
    if (char === " " || char === "\t" || char === "\r" || char === "\n" || char === "\f" || char === "\v") {
      at++;
      continue;
    }
    if (char === "/" && text[at + 1] === "/") {
      at += 2;
      while (at < end && text[at] !== "\r" && text[at] !== "\n") at++;
      continue;
    }
    if (char === "/" && text[at + 1] === "*") {
      at += 2;
      while (at + 1 < end && !(text[at] === "*" && text[at + 1] === "/")) at++;
      at = Math.min(end, at + 2);
      continue;
    }
    break;
  }
  return at;
}

function declarationStart(text: string, start: number, end: number): number {
  let at = sourceNodeStart(text, start, end);
  for (;;) {
    let length = 0;
    for (const modifier of ["export", "default", "declare", "async"]) {
      if (text.slice(at, at + modifier.length) === modifier &&
          !/[\w$]/.test(text[at + modifier.length] ?? "")) {
        length = modifier.length;
        break;
      }
    }
    if (length === 0) return at;
    at = sourceNodeStart(text, at + length, end);
  }
}

function synthetic(
  kind: number,
  node: ts.Node,
  text: string,
  children: NormalizedChild[] = [],
): NormalizedChild {
  return {
    kind,
    start: sourceNodeStart(text, node.pos, node.end),
    end: node.end,
    children,
    __ondeSynthetic: true,
  };
}

export function parserKind(kind: number): number {
  if (kind === ts.SyntaxKind.TypeAliasDeclaration) return SyntaxKind.TypeAliasDeclaration;
  const kinds = SyntaxKind as Record<string, number>;
  const upstream = ts.SyntaxKind as unknown as Record<string, number>;
  for (const name of Object.keys(kinds))
    if (upstream[name] === kind) return kinds[name];
  const name = (ts.SyntaxKind as unknown as Record<number, string>)[kind];
  // Unrepresented upstream nodes must never alias a valid compact AST tag.
  return kinds[name] ?? SyntaxKind.Unknown;
}

function typeAnnotationTokens(node: ts.Node, sourceFile: ts.SourceFile, text: string): NormalizedChild[] {
  const children = node.getChildren(sourceFile);
  if (children.length === 0) {
    const name = ts.SyntaxKind[node.kind] as string;
    const kind = node.kind === ts.SyntaxKind.Identifier || /Keyword$/.test(name)
      ? SyntaxKind.Identifier
      : parserKind(node.kind);
    return [synthetic(kind, node, text)];
  }
  const result: NormalizedChild[] = [];
  for (const child of children) result.push(...typeAnnotationTokens(child, sourceFile, text));
  return result;
}

function normalizedChildren(node: ts.Node, sourceFile: ts.SourceFile, text: string): NormalizedChild[] {
  const kind = node.kind;
  if (kind === ts.SyntaxKind.SourceFile)
    return [...(node as ts.SourceFile).statements].filter((statement) => {
      if (ts.isImportDeclaration(statement)) {
        const clause = statement.importClause;
        if (!clause) return true;
        if (clause.isTypeOnly) return false;
        const bindings = clause.namedBindings;
        return !(bindings && ts.isNamedImports(bindings) && !clause.name &&
          bindings.elements.length > 0 && bindings.elements.every((element) => element.isTypeOnly));
      }
      if (ts.isExportDeclaration(statement)) {
        if (statement.isTypeOnly) return false;
        const clause = statement.exportClause;
        return !(clause && ts.isNamedExports(clause) && clause.elements.length > 0 &&
          clause.elements.every((element) => element.isTypeOnly));
      }
      return true;
    });
  if (kind === ts.SyntaxKind.VariableStatement) {
    const statement = node as ts.VariableStatement;
    const flags = statement.declarationList.flags;
    const modifier = flags & ts.NodeFlags.Const ? SyntaxKind.ConstKeyword
      : flags & ts.NodeFlags.Let ? SyntaxKind.LetKeyword : SyntaxKind.VarKeyword;
    return [
      synthetic(modifier, statement, text),
      ...statement.declarationList.declarations,
    ];
  }
  if (kind === ts.SyntaxKind.VariableDeclaration) {
    const declaration = node as ts.VariableDeclaration;
    return [declaration.name, ...(declaration.initializer ? [declaration.initializer] : [])];
  }
  if (kind === ts.SyntaxKind.NewExpression) {
    const expression = node as ts.NewExpression;
    return [expression.expression, ...(expression.arguments ?? [])];
  }
  if (kind === ts.SyntaxKind.CallExpression) {
    const expression = node as ts.CallExpression;
    return [expression.expression, ...expression.arguments];
  }
  if (kind === ts.SyntaxKind.TypeOfExpression) {
    return [(node as ts.TypeOfExpression).expression];
  }
  if (kind === ts.SyntaxKind.SwitchStatement) {
    const statement = node as ts.SwitchStatement;
    return [statement.expression, ...statement.caseBlock.clauses];
  }
  if (kind === ts.SyntaxKind.BinaryExpression) {
    const expression = node as ts.BinaryExpression;
    return [expression.left, expression.right];
  }
  if (kind === ts.SyntaxKind.ConditionalExpression) {
    const expression = node as ts.ConditionalExpression;
    return [expression.condition, expression.whenTrue, expression.whenFalse];
  }
  if (kind === ts.SyntaxKind.FunctionDeclaration || kind === ts.SyntaxKind.FunctionExpression ||
      kind === ts.SyntaxKind.ArrowFunction) {
    const fn = node as ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction;
    const name = "name" in fn ? fn.name : undefined;
    return [
      ...(name ? [name] : []),
      ...fn.parameters,
      ...(fn.type ? [fn.type] : []),
      ...(fn.body ? [fn.body] : []),
    ];
  }
  if (kind === ts.SyntaxKind.Parameter) {
    const parameter = node as ts.ParameterDeclaration;
    const annotation = parameter.type
      ? synthetic(SyntaxKind.TypeReference, parameter.type, text,
          typeAnnotationTokens(parameter.type, sourceFile, text))
      : undefined;
    return [parameter.name, ...(annotation ? [annotation] : []),
      ...(parameter.initializer ? [parameter.initializer] : [])];
  }
  if (kind === ts.SyntaxKind.ImportDeclaration) {
    const declaration = node as ts.ImportDeclaration;
    const result: NormalizedChild[] = [];
    const clause = declaration.importClause;
    if (clause && !clause.isTypeOnly) {
      if (clause.name)
        result.push(synthetic(SyntaxKind.DefaultClause, clause.name, text, [clause.name]));
      if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
        result.push(synthetic(SyntaxKind.NamespaceImport, clause.namedBindings, text, [clause.namedBindings.name]));
      } else if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const element of clause.namedBindings.elements) {
          if (element.isTypeOnly) continue;
          const imported = element.propertyName ?? element.name;
          result.push(synthetic(SyntaxKind.ImportSpecifier, element, text, [
            imported,
            ...(element.propertyName ? [element.name] : []),
          ]));
        }
      }
    }
    result.push(declaration.moduleSpecifier);
    return result;
  }
  if (kind === ts.SyntaxKind.ExportDeclaration) {
    const declaration = node as ts.ExportDeclaration;
    const result: NormalizedChild[] = [];
    if (declaration.exportClause && ts.isNamedExports(declaration.exportClause)) {
      const named = declaration.exportClause;
      const specifiers = named.elements
        .filter((element) => !element.isTypeOnly)
        .map((element) => {
          const imported = element.propertyName ?? element.name;
          return synthetic(SyntaxKind.ExportSpecifier, element, text, [
            imported,
            ...(element.propertyName ? [element.name] : []),
          ]);
        });
      result.push(synthetic(SyntaxKind.NamedExports, named, text, specifiers));
    } else if (declaration.exportClause && ts.isNamespaceExport(declaration.exportClause)) {
      result.push(synthetic(SyntaxKind.NamespaceExport, declaration.exportClause, text, [
        declaration.exportClause.name,
      ]));
    }
    if (declaration.moduleSpecifier) result.push(declaration.moduleSpecifier);
    return result;
  }
  if (kind === ts.SyntaxKind.ForInStatement || kind === ts.SyntaxKind.ForOfStatement) {
    const loop = node as ts.ForInStatement | ts.ForOfStatement;
    const initializer = ts.isVariableDeclarationList(loop.initializer)
      ? synthetic(SyntaxKind.VariableStatement, loop.initializer, text, [...loop.initializer.declarations])
      : synthetic(SyntaxKind.ExpressionStatement, loop.initializer, text, [loop.initializer]);
    return [initializer, loop.expression, loop.statement];
  }
  if (kind === ts.SyntaxKind.CatchClause) {
    const clause = node as ts.CatchClause;
    return [
      ...(clause.variableDeclaration ? [clause.variableDeclaration.name] : []),
      clause.block,
    ];
  }
  if (kind === ts.SyntaxKind.ForStatement) {
    const loop = node as ts.ForStatement;
    const pos = sourceNodeStart(text, loop.pos, loop.end);
    const omitted = (): NormalizedChild => ({
      kind: SyntaxKind.OmittedExpression,
      start: pos,
      end: pos,
      __ondeSynthetic: true,
    });
    const initializer = loop.initializer && ts.isVariableDeclarationList(loop.initializer)
      ? synthetic(SyntaxKind.VariableStatement, loop.initializer, text, [...loop.initializer.declarations])
      : loop.initializer ?? omitted();
    return [
      initializer,
      loop.condition ?? omitted(),
      loop.incrementor ?? omitted(),
      loop.statement,
    ];
  }
  const children: ts.Node[] = [];
  ts.forEachChild(node, (child) => { children.push(child); });
  return children.flatMap((child): ts.Node[] => {
    // Type assertions affect only static typing. Keep their runtime operand
    // in the normalized AstTable instead of dropping the child with the
    // wrapper; conditional expressions rely on all three ordered children.
    let normalized = child;
    while (normalized.kind === ts.SyntaxKind.AsExpression ||
        normalized.kind === ts.SyntaxKind.SatisfiesExpression ||
        normalized.kind === ts.SyntaxKind.TypeAssertionExpression)
      normalized = (normalized as ts.AsExpression | ts.SatisfiesExpression |
        ts.TypeAssertion).expression;

    return !ts.isTypeNode(normalized) &&
      normalized.kind !== ts.SyntaxKind.TypeReference &&
      normalized.kind !== ts.SyntaxKind.TypeLiteral &&
      normalized.kind !== ts.SyntaxKind.TypeParameter &&
      normalized.kind !== ts.SyntaxKind.TypePredicate &&
      normalized.kind !== ts.SyntaxKind.TypeQuery &&
      normalized.kind !== ts.SyntaxKind.TypeOperator &&
      normalized.kind !== ts.SyntaxKind.Decorator &&
      normalized.kind !== ts.SyntaxKind.ExportKeyword &&
      normalized.kind !== ts.SyntaxKind.DefaultKeyword &&
      normalized.kind !== ts.SyntaxKind.ConstKeyword &&
      normalized.kind !== ts.SyntaxKind.LetKeyword &&
      normalized.kind !== ts.SyntaxKind.VarKeyword
      ? [normalized] : [];
  });
}

export function typeScriptAstTable(sourceFile: ts.SourceFile): AstTable {
  const text = sourceFile.text;
  const bytes = new Bytes(text.length);
  bytes.writeUtf8(text);
  const table = createAstTable(bytes);
  const byteOffsets = new Uint32Array(text.length + 1);
  let byteOffset = 0;
  for (let i = 0; i < text.length; i++) {
    byteOffsets[i] = byteOffset;
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        byteOffsets[i + 1] = byteOffset;
        byteOffset += 4;
        i++;
        continue;
      }
    }
    byteOffset += code < 0x80 ? 1 : code < 0x800 ? 2 : 3;
  }
  byteOffsets[text.length] = byteOffset;

  const add = (node: NormalizedChild, parent: number): void => {
    if (node.kind === ts.SyntaxKind.AsExpression ||
        node.kind === ts.SyntaxKind.TypeAssertionExpression ||
        node.kind === ts.SyntaxKind.SatisfiesExpression) {
      add((node as ts.Node & { expression: ts.Expression }).expression, parent);
      return;
    }
    const isSynthetic = "__ondeSynthetic" in node && node.__ondeSynthetic === true;
    const rawStart = isSynthetic ? node.start : sourceNodeStart(text, node.pos, node.end);
    const end = node.end;
    if (!isSynthetic && ts.isTypeNode(node)) {
      const typeStart = byteOffsets[rawStart];
      const typeBytes = new Bytes(0);
      typeBytes.writeUtf8(text.slice(rawStart, end));
      const cursor = { source: typeBytes, index: 0, tokenStart: 0 };
      const annotation = appendNode(table, SyntaxKind.TypeReference, parent, typeStart, 0);
      while (true) {
        const tokenKind = eat(cursor);
        if (tokenKind === SyntaxKind.EndOfFileToken) break;
        appendNode(table, tokenKind, annotation, typeStart + cursor.tokenStart, cursor.index - cursor.tokenStart);
      }
      return;
    }
    const isDeclaration = !isSynthetic &&
      (node.kind === ts.SyntaxKind.FunctionDeclaration || node.kind === ts.SyntaxKind.VariableStatement);
    const start = isDeclaration ? declarationStart(text, rawStart, end) : rawStart;
    const kind = isSynthetic ? node.kind : parserKind(node.kind);
    const index = appendNode(table, kind, parent, byteOffsets[start] ?? 0,
      (byteOffsets[end] ?? byteOffset) - (byteOffsets[start] ?? 0));
    if (!isSynthetic) {
      switch (node.kind) {
        case ts.SyntaxKind.BinaryExpression:
          table.kinds[index] = parserKind((node as ts.BinaryExpression).operatorToken.kind);
          break;
        case ts.SyntaxKind.PrefixUnaryExpression:
          table.kinds[index] = prefixKind(parserKind((node as ts.PrefixUnaryExpression).operator));
          break;
        case ts.SyntaxKind.PostfixUnaryExpression:
          table.kinds[index] = parserKind((node as ts.PostfixUnaryExpression).operator) === SyntaxKind.PlusPlusToken
            ? SyntaxKind.PostfixIncrement : SyntaxKind.PostfixDecrement;
          break;
        case ts.SyntaxKind.PropertyAccessExpression:
          if ((node as ts.PropertyAccessExpression).questionDotToken)
            table.kinds[index] = SyntaxKind.OptionalPropertyAccessExpression;
          break;
        case ts.SyntaxKind.ElementAccessExpression:
          if ((node as ts.ElementAccessExpression).questionDotToken)
            table.kinds[index] = SyntaxKind.OptionalElementAccessExpression;
          break;
        case ts.SyntaxKind.BindingElement:
          if ((node as ts.BindingElement).propertyName !== undefined)
            table.kinds[index] = SyntaxKind.BindingAlias;
          break;
      }

    }
    const children = isSynthetic ? node.children ?? [] : normalizedChildren(node, sourceFile, text);
    for (const child of children) add(child, index);
    if (!isSynthetic) {
      const modifiers = (node as ts.Node & { modifiers?: ts.NodeArray<ts.ModifierLike> }).modifiers;
      for (const modifier of modifiers ?? []) {
        if (modifier.kind === ts.SyntaxKind.ExportKeyword || modifier.kind === ts.SyntaxKind.DefaultKeyword)
          appendNode(table, parserKind(modifier.kind), index, byteOffsets[sourceNodeStart(text, modifier.pos, modifier.end)], 0);
      }
      if (ts.isVariableStatement(node)) {
        const declarationList = node.declarationList;
        const kind = declarationList.flags & ts.NodeFlags.Const ? SyntaxKind.ConstKeyword :
          declarationList.flags & ts.NodeFlags.Let ? SyntaxKind.LetKeyword : SyntaxKind.VarKeyword;
        appendNode(table, kind, index, byteOffsets[sourceNodeStart(text, declarationList.pos, declarationList.end)], 0);
      }
    }
  };

  add(sourceFile, -1);
  return table;
}

export function parseAstBytes(source: Bytes): AstTable {
  parseSource(source);
  const text = new TextDecoder().decode(source.buffer.subarray(0, source.length));
  return typeScriptAstTable(ts.createSourceFile("source.ts", text, ts.ScriptTarget.Latest, true));
}

export function parseAstSource(source: string): AstTable {
  const bytes = new Bytes(0);
  bytes.writeUtf8(source);
  return parseAstBytes(bytes);
}

export function parseTypeScriptSource(fileOrSource: string | Bytes, text?: string): ts.SourceFile | AstTable {
  if (typeof fileOrSource === "string")
    return ts.createSourceFile(fileOrSource, text ?? "", ts.ScriptTarget.Latest, true);
  return parseAstBytes(fileOrSource);
}

export function identifierText(identifier: { escapedText: string }): string {
  const text = identifier.escapedText;
  return text.startsWith("__") && !text.startsWith("___") ? text.slice(1) : text;
}

export function parseCompilerSource(
  fileName: string,
  text: string,
  useNative: boolean,
): ts.SourceFile | AstTable {
  if (!useNative) return parseTypeScriptSource(fileName, text);
  const source = new Bytes(text.length);
  source.writeUtf8(text);
  return parseTypeScriptSource(source);
}
