import { SyntaxKind } from "../parser/syntax";
import { nodeLength } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { readUtf8 } from "../name";
import { writeIntern } from "../name";
import type { CompilerContext } from "./context";
import { byteInstanceCapacity, ensureByteInstanceLayout } from "./bytes";
import { createObjectLayout, PROP_NUMBER, PROP_OBJECT, PROP_STRING, PROP_BOOLEAN, PROP_UNKNOWN, stringAddr } from "./tables";
import { mmap } from "./syscall";
import { movImm, pushReg, popReg, storeElem, storeElemImm } from "./control-flow";

type LiteralProperty = { name: string; type: number; value: any };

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
        const name = readUtf8(table.source, table.starts[nameNode], nodeLength(table, nameNode));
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
    if (table.kinds[property] !== SyntaxKind.PropertyAssignment) return undefined;
    const nameNode = table.firstChildren[property];
    if (nameNode < 0 || table.kinds[nameNode] !== SyntaxKind.Identifier) return undefined;
    const name = readUtf8(table.source, table.starts[nameNode], nodeLength(table, nameNode));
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
  if (item.name < 0 || table.kinds[item.name] !== SyntaxKind.Identifier) return undefined;
  item.value = table.nextSiblings[item.name];
  if (item.value < 0) return undefined;
  item.nameText = readUtf8(table.source, table.starts[item.name], nodeLength(table, item.name));
  item.kind = table.kinds[item.value];

  if (item.kind === SyntaxKind.NumericLiteral) {
    item.number = Number(readUtf8(table.source, table.starts[item.value], nodeLength(table, item.value)));
    if (Number.isNaN(item.number)) return undefined;
    return { name: item.nameText, type: PROP_NUMBER, value: item.number };
  }
  if (item.kind === SyntaxKind.PrefixUnaryExpression) {
    item.operand = table.firstChildren[item.value];
    if (item.operand < 0 || table.kinds[item.operand] !== SyntaxKind.NumericLiteral) return undefined;
    item.number = -Number(readUtf8(table.source, table.starts[item.operand], nodeLength(table, item.operand)));
    if (!Number.isSafeInteger(item.number)) return undefined;
    return { name: item.nameText, type: PROP_NUMBER, value: item.number };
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
    if (state.property.type === PROP_NUMBER || state.property.type === PROP_BOOLEAN) {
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
    state.value = state.name === -1 ? -1 : args.table.nextSiblings[state.name];
    if (state.name === -1 || state.value === -1 ||
        args.table.kinds[state.name] !== SyntaxKind.Identifier) return undefined;
    state.entries.push({
      name: readUtf8(args.table.source, args.table.starts[state.name], nodeLength(args.table, state.name)),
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
      args.ctx.objectPropValueTypes[state.slot] = PROP_NUMBER;
      if (Number.isSafeInteger(state.number)) {
        args.ctx.objectPropValues[state.slot] = state.number;
        storeElemImm(args.dest, state.offset, state.number, 8, args.ctx);
      } else {
        movImm(state.scratch, state.number, args.ctx);
        storeElem(args.dest, state.offset, state.scratch, 8, args.ctx);
      }
    } else if (state.kind === SyntaxKind.PrefixUnaryExpression) {
      state.operand = args.table.firstChildren[state.value];
      if (state.operand < 0 || args.table.kinds[state.operand] !== SyntaxKind.NumericLiteral) return undefined;
      state.number = -Number(readUtf8(args.table.source, args.table.starts[state.operand], nodeLength(args.table, state.operand)));
      if (!Number.isSafeInteger(state.number)) return undefined;
      args.ctx.objectPropValueTypes[state.slot] = PROP_NUMBER;
      args.ctx.objectPropValues[state.slot] = state.number;
      storeElemImm(args.dest, state.offset, state.number, 8, args.ctx);
    } else if (state.kind === SyntaxKind.NullKeyword) {
      args.ctx.objectPropValueTypes[state.slot] = PROP_UNKNOWN;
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
      pushReg(args.dest, args.ctx);
      state.evaluated = args.evalValue(state.scratch, args.table, state.value, args.ctx);
      popReg(args.dest, args.ctx);
      if (!state.evaluated) return undefined;
      args.ctx.objectPropValueTypes[state.slot] =
        state.kind === SyntaxKind.ArrayLiteralExpression ? PROP_OBJECT : PROP_UNKNOWN;
      storeElem(args.dest, state.offset, state.scratch, 8, args.ctx);
    }
  }
  return state.layout;
}
