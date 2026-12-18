import { SyntaxKind } from "../parser/syntax";
import { nodeLength } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { readUtf8, readIntern, readNumericConstant } from "../name";
import { writeIntern } from "../name";
import type { CompilerContext } from "./context";
import { byteInstanceCapacity, ensureByteInstanceLayout } from "./bytes";
import { createObjectLayout, evalSourceString, PROP_NUMBER, PROP_OBJECT, PROP_STRING, PROP_BOOLEAN, PROP_UNKNOWN, PROP_UNDEFINED, PROP_FLOAT, stringAddr } from "./tables";
import { mmap } from "./syscall";
import { movImm, movFloatImm, pushReg, popReg, storeElem, storeElemImm } from "./control-flow";
import { astNameId, astText, astTextEquals } from "./ast-text";

type LiteralProperty = { name: string; type: number; value: any };

function sourceValuePropertyType(
  table: AstTable, index: number, ctx: CompilerContext, depth = 0,
): number {
  if (index < 0 || depth > 64) return PROP_UNKNOWN;
  let node = index;
  while (table.kinds[node] === SyntaxKind.ParenthesizedExpression ||
      table.kinds[node] === SyntaxKind.AsExpression ||
      table.kinds[node] === SyntaxKind.NonNullExpression ||
      table.kinds[node] === SyntaxKind.SatisfiesExpression) {
    node = table.firstChildren[node];
    if (node < 0) return PROP_UNKNOWN;
  }
  const kind = table.kinds[node];
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
      kind === SyntaxKind.TemplateExpression || kind === SyntaxKind.TypeOfExpression)
    return PROP_STRING;
  if (kind === SyntaxKind.NumericLiteral) {
    const numeric = Number(readUtf8(table.source, table.starts[node], nodeLength(table, node)).replaceAll("_", ""));
    return Number.isSafeInteger(numeric) ? PROP_NUMBER : PROP_FLOAT;
  }
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    const operator = table.operatorKinds[node];
    if (operator === SyntaxKind.ExclamationToken) return PROP_BOOLEAN;
    const operand = table.firstChildren[node];
    if (operand >= 0 && table.kinds[operand] === SyntaxKind.NumericLiteral &&
        (operator === SyntaxKind.MinusToken || operator === SyntaxKind.PlusToken)) {
      const magnitude = Number(readUtf8(table.source, table.starts[operand], nodeLength(table, operand)).replaceAll("_", ""));
      const numeric = operator === SyntaxKind.MinusToken ? -magnitude : magnitude;
      return Number.isSafeInteger(numeric) && !Object.is(numeric, -0) ? PROP_NUMBER : PROP_FLOAT;
    }
    const operandType = operand < 0 ? PROP_UNKNOWN : sourceValuePropertyType(table, operand, ctx, depth + 1);
    return operandType === PROP_FLOAT ? PROP_FLOAT :
      operandType === PROP_NUMBER ? PROP_NUMBER : PROP_UNKNOWN;
  }
  if (kind === SyntaxKind.TrueKeyword || kind === SyntaxKind.FalseKeyword ||
      kind === SyntaxKind.DeleteExpression) return PROP_BOOLEAN;
  if (kind === SyntaxKind.NullKeyword || kind === SyntaxKind.ArrayLiteralExpression ||
      kind === SyntaxKind.ObjectLiteralExpression || kind === SyntaxKind.NewExpression)
    return PROP_OBJECT;
  if (kind === SyntaxKind.VoidExpression) return PROP_UNDEFINED;
  if (kind === SyntaxKind.CallExpression) {
    const callee = table.firstChildren[node];
    if (callee >= 0 && table.kinds[callee] === SyntaxKind.PropertyAccessExpression) {
      const receiver = table.firstChildren[callee];
      const property = receiver < 0 ? -1 : table.nextSiblings[receiver];
      if (receiver >= 0 && property >= 0 && astTextEquals(table, receiver, "Math") &&
          astTextEquals(table, property, "max")) return PROP_FLOAT;
    }
    return PROP_UNKNOWN;
  }
  if (kind === SyntaxKind.Identifier) {
    const name = readUtf8(table.source, table.starts[node], nodeLength(table, node));
    if (astTextEquals(table, node, "undefined")) return PROP_UNDEFINED;
    const id = astNameId(table, node, ctx);
    if (id < 0) return PROP_UNKNOWN;
    if (ctx.runtimeStringVars[id] || evalSourceString(table, node, ctx) !== undefined)
      return PROP_STRING;
    if (ctx.undefinedVars[id]) return PROP_UNDEFINED;
    if (ctx.nullVars[id]) return PROP_OBJECT;
    if (ctx.booleanVars[id]) return PROP_BOOLEAN;
    if (ctx.floatVars[id]) return PROP_FLOAT;
    if (ctx.integerVars[id] || readNumericConstant(id, ctx) !== undefined) return PROP_NUMBER;
    if (ctx.arrayVars[id] === 1 || (ctx.objectLayouts[id] ?? -1) >= 0)
      return PROP_OBJECT;
    return PROP_UNKNOWN;
  }
  if (kind === SyntaxKind.BinaryExpression) {
    const operator = table.operatorKinds[node];
    const left = table.firstChildren[node];
    const right = left < 0 ? -1 : table.nextSiblings[left];
    if (left < 0 || right < 0) return PROP_UNKNOWN;
    if ([SyntaxKind.EqualsEqualsToken, SyntaxKind.EqualsEqualsEqualsToken,
      SyntaxKind.ExclamationEqualsToken, SyntaxKind.ExclamationEqualsEqualsToken,
      SyntaxKind.LessThanToken, SyntaxKind.LessThanEqualsToken, SyntaxKind.GreaterThanToken,
      SyntaxKind.GreaterThanEqualsToken, SyntaxKind.InKeyword].includes(operator))
      return PROP_BOOLEAN;
    const leftType = sourceValuePropertyType(table, left, ctx, depth + 1);
    const rightType = sourceValuePropertyType(table, right, ctx, depth + 1);
    if (operator === SyntaxKind.PlusToken) {
      if (leftType === PROP_STRING || rightType === PROP_STRING) return PROP_STRING;
      return leftType === PROP_FLOAT || rightType === PROP_FLOAT ? PROP_FLOAT : PROP_NUMBER;
    }
    if (operator === SyntaxKind.AmpersandAmpersandToken ||
        operator === SyntaxKind.BarBarToken || operator === SyntaxKind.QuestionQuestionToken)
      return leftType === rightType ? leftType : PROP_UNKNOWN;
    if (operator === SyntaxKind.SlashToken) return PROP_FLOAT;
    return leftType === PROP_FLOAT || rightType === PROP_FLOAT ? PROP_FLOAT : PROP_NUMBER;
  }
  if (kind === SyntaxKind.ConditionalExpression) {
    const condition = table.firstChildren[node];
    const whenTrue = condition < 0 ? -1 : table.nextSiblings[condition];
    const whenFalse = whenTrue < 0 ? -1 : table.nextSiblings[whenTrue];
    if (whenTrue < 0 || whenFalse < 0) return PROP_UNKNOWN;
    const trueType = sourceValuePropertyType(table, whenTrue, ctx, depth + 1);
    const falseType = sourceValuePropertyType(table, whenFalse, ctx, depth + 1);
    return trueType === falseType ? trueType : PROP_UNKNOWN;
  }
  return PROP_UNKNOWN;
}

function decodePropertyString(text: string): string | undefined {
  if (text.length < 2 || text[0] !== text[text.length - 1] ||
      (text[0] !== "'" && text[0] !== '"')) return undefined;
  let result = "";
  for (let index = 1; index < text.length - 1; index++) {
    const current = text[index];
    if (current !== "\\") {
      result += current;
      continue;
    }
    if (++index >= text.length - 1) return undefined;
    const escaped = text[index];
    if (escaped === "\n") continue;
    if (escaped === "\r") {
      if (text[index + 1] === "\n") index++;
      continue;
    }
    const simple: Record<string, string> = {
      "\\": "\\", "'": "'", '"': '"', b: "\b", f: "\f", n: "\n",
      r: "\r", t: "\t", v: "\v", 0: "\0",
    };
    if ((escaped === "0" || escaped === "8" || escaped === "9") && /\d/.test(text[index + 1] ?? ""))
      return undefined;
    if (simple[escaped] !== undefined) {
      result += simple[escaped];
      continue;
    }
    if (escaped === "x") {
      const hex = text.slice(index + 1, index + 3);
      if (!/^[\da-fA-F]{2}$/.test(hex)) return undefined;
      result += String.fromCharCode(parseInt(hex, 16));
      index += 2;
      continue;
    }
    if (escaped === "u") {
      if (text[index + 1] === "{") {
        const close = text.indexOf("}", index + 2);
        const hex = close < 0 ? "" : text.slice(index + 2, close);
        const point = /^[\da-fA-F]{1,6}$/.test(hex) ? parseInt(hex, 16) : -1;
        if (point < 0 || point > 0x10ffff) return undefined;
        result += String.fromCodePoint(point);
        index = close;
        continue;
      }
      const hex = text.slice(index + 1, index + 5);
      if (!/^[\da-fA-F]{4}$/.test(hex)) return undefined;
      result += String.fromCharCode(parseInt(hex, 16));
      index += 4;
      continue;
    }
    result += escaped;
  }
  return result;
}

function objectPropertyName(table: AstTable, node: number): string | undefined {
  if (node < 0) return undefined;
  const kind = table.kinds[node];
  const raw = readUtf8(table.source, table.starts[node], nodeLength(table, node));
  if (kind === SyntaxKind.Identifier) return raw;
  if (kind === SyntaxKind.StringLiteral) return decodePropertyString(raw);
  if (kind === SyntaxKind.NumericLiteral) {
    const numeric = Number(raw.replaceAll("_", ""));
    return Number.isFinite(numeric) ? String(numeric) : undefined;
  }
  return undefined;
}

function objectLiteralPropertyNodes(table: AstTable, index: number, depth = 0): number[] | undefined {
  if (index < 0 || table.kinds[index] !== SyntaxKind.ObjectLiteralExpression || depth > 64)
    return undefined;
  const properties: number[] = [];
  const names: string[] = [];
  for (let property = table.firstChildren[index]; property !== -1; property = table.nextSiblings[property]) {
    if (table.kinds[property] === SyntaxKind.SpreadAssignment) {
      const source = table.firstChildren[property];
      if (source < 0 || table.kinds[source] !== SyntaxKind.ObjectLiteralExpression)
        return undefined;
      const nested = objectLiteralPropertyNodes(table, source, depth + 1);
      if (nested === undefined) return undefined;
      for (const nestedProperty of nested) {
        const nameNode = table.firstChildren[nestedProperty];
        const name = objectPropertyName(table, nameNode);
        if (name === undefined) return undefined;
        const existing = names.indexOf(name);
        if (existing < 0) {
          names.push(name);
          properties.push(nestedProperty);
        } else {
          // Object spread and later assignments overwrite earlier own keys.
          properties[existing] = nestedProperty;
        }
      }
      continue;
    }
    if (table.kinds[property] !== SyntaxKind.PropertyAssignment &&
        table.kinds[property] !== SyntaxKind.ShorthandPropertyAssignment) return undefined;
    const nameNode = table.firstChildren[property];
    const name = objectPropertyName(table, nameNode);
    if (name === undefined) return undefined;
    const existing = names.indexOf(name);
    if (existing < 0) {
      names.push(name);
      properties.push(property);
    } else {
      properties[existing] = property;
    }
  }
  return properties;
}

function literalProperty(table: AstTable, property: number): LiteralProperty | undefined {
  const item: any = {};
  item.name = table.firstChildren[property];
  item.nameText = objectPropertyName(table, item.name);
  if (item.nameText === undefined) return undefined;
  if (table.kinds[property] === SyntaxKind.ShorthandPropertyAssignment)
    return { name: item.nameText, type: PROP_UNKNOWN, value: undefined };
  if (table.kinds[property] !== SyntaxKind.PropertyAssignment) return undefined;
  item.value = table.nextSiblings[item.name];
  if (item.value < 0) return undefined;
  item.kind = table.kinds[item.value];

  if (item.kind === SyntaxKind.NumericLiteral) {
    item.number = Number(readUtf8(table.source, table.starts[item.value], nodeLength(table, item.value)).replaceAll("_", ""));
    if (!Number.isFinite(item.number)) return undefined;
    return {
      name: item.nameText,
      type: Number.isSafeInteger(item.number) ? PROP_NUMBER : PROP_FLOAT,
      value: item.number,
    };
  }
  if (item.kind === SyntaxKind.PrefixUnaryExpression) {
    item.operand = table.firstChildren[item.value];
    if (item.operand < 0 || table.kinds[item.operand] !== SyntaxKind.NumericLiteral) return undefined;
    const operator = table.operatorKinds[item.value];
    if (operator !== SyntaxKind.MinusToken && operator !== SyntaxKind.PlusToken) return undefined;
    const magnitude = Number(readUtf8(table.source, table.starts[item.operand], nodeLength(table, item.operand)).replaceAll("_", ""));
    item.number = operator === SyntaxKind.MinusToken ? -magnitude : magnitude;
    if (!Number.isFinite(item.number)) return undefined;
    const isInteger = Number.isSafeInteger(item.number) && !Object.is(item.number, -0);
    return { name: item.nameText, type: isInteger ? PROP_NUMBER : PROP_FLOAT, value: item.number };
  }
  if (item.kind === SyntaxKind.NullKeyword)
    return { name: item.nameText, type: PROP_UNKNOWN, value: 0 };
  if (item.kind === SyntaxKind.StringLiteral)
    return { name: item.nameText, type: PROP_STRING, value: readUtf8(table.source, table.starts[item.value], nodeLength(table, item.value)).slice(1, -1) };
  if (item.kind === SyntaxKind.TrueKeyword)
    return { name: item.nameText, type: PROP_BOOLEAN, value: 1 };
  if (item.kind === SyntaxKind.FalseKeyword)
    return { name: item.nameText, type: PROP_BOOLEAN, value: 0 };
  if (item.kind === SyntaxKind.ArrayLiteralExpression)
    return { name: item.nameText, type: PROP_OBJECT, value: { arrayNode: item.value } };
  if (item.kind === SyntaxKind.ObjectLiteralExpression) {
    if (!literalProperties(table, item.value)) return undefined;
    return { name: item.nameText, type: PROP_OBJECT, value: { node: item.value } };
  }
  if (item.kind === SyntaxKind.NewExpression) {
    item.capacity = byteInstanceCapacity(table, item.value);
    if (item.capacity === undefined) return undefined;
    return { name: item.nameText, type: PROP_OBJECT, value: { instanceCapacity: item.capacity } };
  }
  // Function-return layout discovery only needs the property names and nested
  // object shapes. Runtime-valued fields (for example state.modules) are
  // evaluated later when the returned object is emitted, so retain their slot
  // as unknown instead of discarding the entire return layout.
  return { name: item.nameText, type: PROP_UNKNOWN, value: undefined };
}

function literalProperties(table: AstTable, index: number): LiteralProperty[] | undefined {
  const propertyNodes = objectLiteralPropertyNodes(table, index);
  if (propertyNodes === undefined) return undefined;
  const properties: LiteralProperty[] = [];
  for (const property of propertyNodes) {
    const parsed = literalProperty(table, property);
    if (!parsed) return undefined;
    properties.push(parsed);
  }
  return properties;
}

function validateObjectLayout(
  table: AstTable, properties: LiteralProperty[], ctx: CompilerContext, layoutOverride: number,
): boolean {
  const state: any = { start: ctx.objectPropStarts[layoutOverride], i: 0 };
  if (ctx.objectPropCounts[layoutOverride] !== properties.length) return false;
  for (; state.i < properties.length; state.i++) {
    state.slot = state.start + state.i;
    state.property = properties[state.i];
    if (ctx.objectPropNames[state.slot] !== writeIntern(state.property.name, ctx) ||
        ctx.objectPropValueTypes[state.slot] !== state.property.type) return false;
    if (state.property.value?.node !== undefined) {
      state.childLayout = ctx.objectPropObjectIds[state.slot];
      if (state.childLayout < 0 ||
          registerObjectLiteral(table, state.property.value.node, ctx, state.childLayout) === undefined) return false;
    } else if (state.property.value?.instanceCapacity !== undefined &&
        ctx.objectPropObjectIds[state.slot] < 0) return false;
  }
  return true;
}

function populateObjectLayout(
  table: AstTable, properties: LiteralProperty[], ctx: CompilerContext, layout: number, layoutOverride: number,
): boolean {
  const state: any = { start: ctx.objectPropStarts[layout], i: 0 };
  for (; state.i < properties.length; state.i++) {
    state.property = properties[state.i];
    state.slot = state.start + state.i;
    ctx.objectPropValueTypes[state.slot] = state.property.type;
    if (state.property.type === PROP_NUMBER || state.property.type === PROP_FLOAT || state.property.type === PROP_BOOLEAN) {
      ctx.objectPropValues[state.slot] = state.property.value;
    } else if (state.property.type === PROP_STRING) {
      ctx.objectPropValues[state.slot] = writeIntern(state.property.value, ctx);
    } else if (state.property.value?.node !== undefined) {
      state.existingChild = layoutOverride >= 0 ? ctx.objectPropObjectIds[state.slot] : -1;
      state.childLayout = registerObjectLiteral(table, state.property.value.node, ctx, state.existingChild);
      if (state.childLayout === undefined) return false;
      ctx.objectPropObjectIds[state.slot] = state.childLayout;
    } else if (state.property.value?.instanceCapacity !== undefined) {
      state.childLayout = ensureByteInstanceLayout(
        ctx, layoutOverride >= 0 ? ctx.objectPropObjectIds[state.slot] : -1,
      );
      if (state.childLayout === undefined) return false;
      ctx.objectPropObjectIds[state.slot] = state.childLayout;
    }
  }
  return true;
}

export function registerObjectLiteral(table: AstTable, index: number, ctx: CompilerContext, layoutOverride = -1): number | undefined {
  const properties = literalProperties(table, index);
  if (!properties) return undefined;
  if (layoutOverride >= 0 && !validateObjectLayout(table, properties, ctx, layoutOverride)) return undefined;
  let layout = layoutOverride;
  if (layout < 0) {
    const propertyNames: number[] = [];
    for (const property of properties) propertyNames.push(writeIntern(property.name, ctx));
    layout = createObjectLayout(propertyNames, ctx);
  }
  return populateObjectLayout(table, properties, ctx, layout, layoutOverride) ? layout : undefined;
}


type EvalSourceValue = (dest: number, table: AstTable, index: number, ctx: CompilerContext) => boolean;

// Lower an AST-table object literal into the same mmap-backed representation
// used by the legacy TypeScript-AST object initializer. The destination
// register receives the runtime object pointer; layouts remain compile-time
// metadata only.
export function materializeObjectLiteral(
  dest: number, table: AstTable, index: number, ctx: CompilerContext, evalValue: EvalSourceValue, layoutOverride = -1,
): number | undefined {
  return materializeObjectLiteralState({ dest, table, index, ctx, evalValue, layoutOverride });
}

function materializeObjectLiteralState(args: any): number | undefined {
  const state: any = { entries: [] };
  if (args.table.kinds[args.index] !== SyntaxKind.ObjectLiteralExpression) return undefined;

  const propertyNodes = objectLiteralPropertyNodes(args.table, args.index);
  if (propertyNodes === undefined) return undefined;
  for (state.property of propertyNodes) {
    state.name = args.table.firstChildren[state.property];
    state.value = state.name === -1 ? -1 :
      args.table.kinds[state.property] === SyntaxKind.ShorthandPropertyAssignment
        ? state.name : args.table.nextSiblings[state.name];
    state.nameText = objectPropertyName(args.table, state.name);
    if (state.name === -1 || state.value === -1 || state.nameText === undefined ||
        args.table.kinds[state.property] !== SyntaxKind.PropertyAssignment &&
        args.table.kinds[state.property] !== SyntaxKind.ShorthandPropertyAssignment) return undefined;
    state.entries.push({
      name: state.nameText,
      value: state.value,
    });
  }
  const entryCount = state.entries.length;

  if (args.layoutOverride >= 0) state.layout = args.layoutOverride;
  else {
    state.names = [];
    for (state.i = 0; state.i < state.entries.length; state.i++)
      state.names.push(writeIntern(state.entries[state.i].name, args.ctx));
    state.layout = createObjectLayout(state.names, args.ctx);
  }
  mmap(Math.max(8, entryCount * 8), args.dest, args.ctx);
  state.scratch = args.dest === 10 ? 11 : 10;

  for (state.i = 0; state.i < state.entries.length; state.i++) {
    state.value = state.entries[state.i].value;
    state.slot = args.ctx.objectPropStarts[state.layout] + state.i;
    state.kind = args.table.kinds[state.value];
    state.offset = state.i * 8;

    if (state.kind === SyntaxKind.NumericLiteral) {
      state.number = Number(readUtf8(args.table.source, args.table.starts[state.value], nodeLength(args.table, state.value)).replace(/_/g, ""));
      if (!Number.isFinite(state.number)) return undefined;
      const isInteger = Number.isSafeInteger(state.number);
      args.ctx.objectPropValueTypes[state.slot] = isInteger ? PROP_NUMBER : PROP_FLOAT;
      args.ctx.objectPropValues[state.slot] = state.number;
      if (isInteger) storeElemImm(args.dest, state.offset, state.number, 8, args.ctx);
      else {
        movFloatImm(state.scratch, state.number, args.ctx);
        storeElem(args.dest, state.offset, state.scratch, 8, args.ctx);
      }
    } else if (state.kind === SyntaxKind.PrefixUnaryExpression) {
      state.operand = args.table.firstChildren[state.value];
      if (state.operand < 0 || args.table.kinds[state.operand] !== SyntaxKind.NumericLiteral) return undefined;
      const operator = args.table.operatorKinds[state.value];
      if (operator !== SyntaxKind.MinusToken && operator !== SyntaxKind.PlusToken) return undefined;
      const magnitude = Number(readUtf8(args.table.source, args.table.starts[state.operand], nodeLength(args.table, state.operand)).replaceAll("_", ""));
      state.number = operator === SyntaxKind.MinusToken ? -magnitude : magnitude;
      if (!Number.isFinite(state.number)) return undefined;
      const isInteger = Number.isSafeInteger(state.number) && !Object.is(state.number, -0);
      args.ctx.objectPropValueTypes[state.slot] = isInteger ? PROP_NUMBER : PROP_FLOAT;
      args.ctx.objectPropValues[state.slot] = state.number;
      if (isInteger) storeElemImm(args.dest, state.offset, state.number, 8, args.ctx);
      else {
        movFloatImm(state.scratch, state.number, args.ctx);
        storeElem(args.dest, state.offset, state.scratch, 8, args.ctx);
      }
    } else if (state.kind === SyntaxKind.NullKeyword) {
      args.ctx.objectPropValueTypes[state.slot] = PROP_OBJECT;
      args.ctx.objectPropObjectIds[state.slot] = -1;
      storeElemImm(args.dest, state.offset, 0, 8, args.ctx);
    } else if (state.kind === SyntaxKind.StringLiteral || state.kind === SyntaxKind.NoSubstitutionTemplateLiteral) {
      state.raw = readUtf8(args.table.source, args.table.starts[state.value], nodeLength(args.table, state.value));
      state.string = state.raw.slice(1, -1);
      args.ctx.objectPropValueTypes[state.slot] = PROP_STRING;
      stringAddr(state.scratch, state.string, args.ctx);
      storeElem(args.dest, state.offset, state.scratch, 8, args.ctx);
    } else if (state.kind === SyntaxKind.TrueKeyword || state.kind === SyntaxKind.FalseKeyword) {
      state.boolean = state.kind === SyntaxKind.TrueKeyword ? 1 : 0;
      args.ctx.objectPropValueTypes[state.slot] = PROP_BOOLEAN;
      args.ctx.objectPropValues[state.slot] = state.boolean;
      storeElemImm(args.dest, state.offset, state.boolean, 8, args.ctx);
    } else if (state.kind === SyntaxKind.ObjectLiteralExpression) {
      pushReg(args.dest, args.ctx);
      state.childLayout = materializeObjectLiteral(
        state.scratch, args.table, state.value, args.ctx, args.evalValue, args.ctx.objectPropObjectIds[state.slot] ?? -1,
      );
      popReg(args.dest, args.ctx);
      if (state.childLayout === undefined) return undefined;
      args.ctx.objectPropValueTypes[state.slot] = PROP_OBJECT;
      args.ctx.objectPropObjectIds[state.slot] = state.childLayout;
      storeElem(args.dest, state.offset, state.scratch, 8, args.ctx);
    } else if (state.kind === SyntaxKind.NewExpression) {
      state.capacity = byteInstanceCapacity(args.table, state.value);
      if (state.capacity === undefined) return undefined;
      state.childLayout = ensureByteInstanceLayout(args.ctx, args.ctx.objectPropObjectIds[state.slot] ?? -1);
      if (state.childLayout === undefined) return undefined;
      args.ctx.objectPropObjectIds[state.slot] = state.childLayout;
      pushReg(args.dest, args.ctx);
      mmap(16, state.scratch, args.ctx);
      mmap(Math.max(1, state.capacity), args.dest, args.ctx);
      storeElem(state.scratch, 0, args.dest, 8, args.ctx);
      storeElemImm(state.scratch, 8, 0, 8, args.ctx);
      popReg(args.dest, args.ctx);
      args.ctx.objectPropValueTypes[state.slot] = PROP_OBJECT;
      storeElem(args.dest, state.offset, state.scratch, 8, args.ctx);
    } else {
      // A shorthand/static string alias may have no runtime variable slot:
      // materialize its known initializer directly instead of dropping it.
      state.staticString = evalSourceString(args.table, state.value, args.ctx);
      pushReg(args.dest, args.ctx);
      if (state.staticString !== undefined) {
        stringAddr(state.scratch, state.staticString, args.ctx);
        state.evaluated = true;
      } else {
        state.evaluated = args.evalValue(state.scratch, args.table, state.value, args.ctx);
      }
      popReg(args.dest, args.ctx);
      if (!state.evaluated) return undefined;

      state.valueType = sourceValuePropertyType(args.table, state.value, args.ctx);
      args.ctx.objectPropValueTypes[state.slot] = state.valueType;
      if (state.valueType === PROP_STRING && state.staticString !== undefined)
        args.ctx.objectPropValues[state.slot] = writeIntern(state.staticString, args.ctx);
      if ((state.valueType === PROP_NUMBER || state.valueType === PROP_FLOAT) && args.table.kinds[state.value] === SyntaxKind.Identifier) {
        state.valueId = astNameId(args.table, state.value, args.ctx);
        args.ctx.objectPropValues[state.slot] =
          state.valueId < 0 ? undefined : readNumericConstant(state.valueId, args.ctx);
      }
      if (state.valueType === PROP_OBJECT && args.table.kinds[state.value] === SyntaxKind.Identifier) {
        state.valueId = astNameId(args.table, state.value, args.ctx);
        args.ctx.objectPropObjectIds[state.slot] =
          state.valueId < 0 ? -1 : (args.ctx.objectLayouts[state.valueId] ?? -1);
      }
      storeElem(args.dest, state.offset, state.scratch, 8, args.ctx);
    }
  }
  return state.layout;
}
