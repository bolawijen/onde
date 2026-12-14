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
  return undefined;
}

function literalProperties(table: AstTable, index: number): LiteralProperty[] | undefined {
  if (table.kinds[index] !== SyntaxKind.ObjectLiteralExpression) return undefined;
  const properties: LiteralProperty[] = [];
  for (let property = table.firstChildren[index]; property !== -1; property = table.nextSiblings[property]) {
    if (table.kinds[property] !== SyntaxKind.PropertyAssignment) return undefined;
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
  const layout = layoutOverride >= 0
    ? layoutOverride
    : createObjectLayout(properties.map((property) => writeIntern(property.name, ctx)), ctx);
  return populateObjectLayout(table, properties, ctx, layout, layoutOverride) ? layout : undefined;
}


type NativeEval = (dest: number, table: AstTable, index: number, ctx: CompilerContext) => boolean;

// Lower an AST-table object literal into the same mmap-backed representation
// used by the legacy TypeScript-AST object initializer. The destination
// register receives the runtime object pointer; layouts remain compile-time
// metadata only.
export function materializeObjectLiteral(
  dest: number, table: AstTable, index: number, ctx: CompilerContext, evalValue: NativeEval, layoutOverride = -1,
): number | undefined {
  if (table.kinds[index] !== SyntaxKind.ObjectLiteralExpression) return undefined;

  const entries: { name: string; value: number }[] = [];
  for (let property = table.firstChildren[index]; property !== -1; property = table.nextSiblings[property]) {
    if (table.kinds[property] !== SyntaxKind.PropertyAssignment) return undefined;
    const name = table.firstChildren[property];
    const value = name === -1 ? -1 : table.nextSiblings[name];
    if (name === -1 || value === -1 || table.kinds[name] !== SyntaxKind.Identifier) return undefined;
    entries.push({ name: readUtf8(table.source, table.starts[name], nodeLength(table, name)), value });
  }

  const layout = layoutOverride >= 0 ? layoutOverride : createObjectLayout(entries.map(entry => writeIntern(entry.name, ctx)), ctx);
  mmap(Math.max(8, entries.length * 8), dest, ctx);

  const scratch = dest === 10 ? 11 : 10;
  for (let i = 0; i < entries.length; i++) {
    const { value } = entries[i];
    const slot = ctx.objectPropStarts[layout] + i;
    const kind = table.kinds[value];
    const offset = i * 8;

    if (kind === SyntaxKind.NumericLiteral) {
      const number = Number(readUtf8(table.source, table.starts[value], nodeLength(table, value)).replace(/_/g, ""));
      if (!Number.isFinite(number)) return undefined;
      ctx.objectPropValueTypes[slot] = PROP_NUMBER;
      if (Number.isSafeInteger(number)) {
        ctx.objectPropValues[slot] = number;
        storeElemImm(dest, offset, number, 8, ctx);
      } else {
        movImm(scratch, number, ctx);
        storeElem(dest, offset, scratch, 8, ctx);
      }
    } else if (kind === SyntaxKind.PrefixUnaryExpression) {
      const operand = table.firstChildren[value];
      if (operand < 0 || table.kinds[operand] !== SyntaxKind.NumericLiteral) return undefined;
      const number = -Number(readUtf8(table.source, table.starts[operand], nodeLength(table, operand)));
      if (!Number.isSafeInteger(number)) return undefined;
      ctx.objectPropValueTypes[slot] = PROP_NUMBER;
      ctx.objectPropValues[slot] = number;
      storeElemImm(dest, offset, number, 8, ctx);
    } else if (kind === SyntaxKind.NullKeyword) {
      ctx.objectPropValueTypes[slot] = PROP_UNKNOWN;
      storeElemImm(dest, offset, 0, 8, ctx);
    } else if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral) {
      const raw = readUtf8(table.source, table.starts[value], nodeLength(table, value));
      const string = raw.slice(1, -1);
      ctx.objectPropValueTypes[slot] = PROP_STRING;
      stringAddr(scratch, string, ctx);
      storeElem(dest, offset, scratch, 8, ctx);
    } else if (kind === SyntaxKind.TrueKeyword || kind === SyntaxKind.FalseKeyword) {
      const boolean = kind === SyntaxKind.TrueKeyword ? 1 : 0;
      ctx.objectPropValueTypes[slot] = PROP_BOOLEAN;
      ctx.objectPropValues[slot] = boolean;
      storeElemImm(dest, offset, boolean, 8, ctx);
    } else if (kind === SyntaxKind.ObjectLiteralExpression) {
      pushReg(dest, ctx);
      const childLayout = materializeObjectLiteral(
        scratch, table, value, ctx, evalValue, ctx.objectPropObjectIds[slot] ?? -1,
      );
      popReg(dest, ctx);
      if (childLayout === undefined) return undefined;
      ctx.objectPropValueTypes[slot] = PROP_OBJECT;
      ctx.objectPropObjectIds[slot] = childLayout;
      storeElem(dest, offset, scratch, 8, ctx);
    } else if (kind === SyntaxKind.NewExpression) {
      const capacity = byteInstanceCapacity(table, value);
      if (capacity === undefined) return undefined;
      const childLayout = ensureByteInstanceLayout(ctx, ctx.objectPropObjectIds[slot] ?? -1);
      if (childLayout === undefined) return undefined;
      ctx.objectPropObjectIds[slot] = childLayout;
      pushReg(dest, ctx);
      mmap(16, scratch, ctx);
      mmap(Math.max(1, capacity), dest, ctx);
      storeElem(scratch, 0, dest, 8, ctx);
      storeElemImm(scratch, 8, 0, 8, ctx);
      popReg(dest, ctx);
      ctx.objectPropValueTypes[slot] = PROP_OBJECT;
      storeElem(dest, offset, scratch, 8, ctx);
    } else {
      pushReg(dest, ctx);
      const evaluated = evalValue(scratch, table, value, ctx);
      popReg(dest, ctx);
      if (!evaluated) return undefined;
      ctx.objectPropValueTypes[slot] = kind === SyntaxKind.ArrayLiteralExpression ? PROP_OBJECT : PROP_UNKNOWN;
      storeElem(dest, offset, scratch, 8, ctx);
    }
  }
  return layout;
}
