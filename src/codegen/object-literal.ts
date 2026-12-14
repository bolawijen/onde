import { SyntaxKind } from "../parser/syntax";
import { nodeLength } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { readUtf8 } from "../name";
import { writeIntern } from "../name";
import type { CompilerContext } from "./context";
import { createObjectLayout, PROP_NUMBER, PROP_OBJECT, PROP_STRING, PROP_BOOLEAN, PROP_UNKNOWN, stringAddr } from "./tables";
import { mmap } from "./syscall";
import { movImm, pushReg, popReg, storeElem, storeElemImm } from "./control-flow";

type LiteralProperty = { name: string; type: number; value: any };

function instanceCapacity(table: AstTable, index: number): number | undefined {
  if (table.kinds[index] !== SyntaxKind.NewExpression) return undefined;
  const call = table.firstChildren[index];
  const callee = call === -1 ? -1 : table.firstChildren[call];
  const argument = callee === -1 ? -1 : table.nextSiblings[callee];
  if (call === -1 || table.kinds[call] !== SyntaxKind.CallExpression || callee === -1 ||
      table.kinds[callee] !== SyntaxKind.Identifier ||
      astName(table, callee) !== "Bytes" && astName(table, callee) !== "Uint8Array" ||
      argument === -1 || table.kinds[argument] !== SyntaxKind.NumericLiteral || table.nextSiblings[argument] !== -1) return undefined;
  const capacity = Number(readUtf8(table.source, table.starts[argument], nodeLength(table, argument)));
  return Number.isSafeInteger(capacity) && capacity >= 0 ? capacity : undefined;
}

function astName(table: AstTable, index: number): string {
  return readUtf8(table.source, table.starts[index], nodeLength(table, index));
}

function literalProperties(table: AstTable, index: number): LiteralProperty[] | undefined {
  if (table.kinds[index] !== SyntaxKind.ObjectLiteralExpression) return undefined;
  const properties: LiteralProperty[] = [];

  for (let property = table.firstChildren[index]; property !== -1; property = table.nextSiblings[property]) {
    if (table.kinds[property] !== SyntaxKind.PropertyAssignment) return undefined;
    const name = table.firstChildren[property];
    if (name < 0 || table.kinds[name] !== SyntaxKind.Identifier) return undefined;
    const value = table.nextSiblings[name];
    if (value < 0) return undefined;

    const nameText = readUtf8(table.source, table.starts[name], nodeLength(table, name));
    const kind = table.kinds[value];
    if (kind === SyntaxKind.NumericLiteral) {
      const number = Number(readUtf8(table.source, table.starts[value], nodeLength(table, value)));
      if (Number.isNaN(number)) return undefined;
      properties.push({ name: nameText, type: PROP_NUMBER, value: number });
    } else if (kind === SyntaxKind.PrefixUnaryExpression) {
      const operand = table.firstChildren[value];
      if (operand < 0 || table.kinds[operand] !== SyntaxKind.NumericLiteral) return undefined;
      const number = -Number(readUtf8(table.source, table.starts[operand], nodeLength(table, operand)));
      if (!Number.isSafeInteger(number)) return undefined;
      properties.push({ name: nameText, type: PROP_NUMBER, value: number });
    } else if (kind === SyntaxKind.NullKeyword) {
      properties.push({ name: nameText, type: PROP_UNKNOWN, value: 0 });
    } else if (kind === SyntaxKind.StringLiteral) {
      const str = readUtf8(table.source, table.starts[value], nodeLength(table, value)).slice(1, -1);
      properties.push({ name: nameText, type: PROP_STRING, value: str });
    } else if (kind === SyntaxKind.TrueKeyword) {
      properties.push({ name: nameText, type: PROP_BOOLEAN, value: 1 });
    } else if (kind === SyntaxKind.FalseKeyword) {
      properties.push({ name: nameText, type: PROP_BOOLEAN, value: 0 });
    } else if (kind === SyntaxKind.ArrayLiteralExpression) {
      properties.push({ name: nameText, type: PROP_OBJECT, value: { arrayNode: value } });
    } else if (kind === SyntaxKind.ObjectLiteralExpression) {
      if (!literalProperties(table, value)) return undefined;
      properties.push({ name: nameText, type: PROP_OBJECT, value: { node: value } });
    } else if (kind === SyntaxKind.NewExpression) {
      const capacity = instanceCapacity(table, value);
      if (capacity === undefined) return undefined;
      properties.push({ name: nameText, type: PROP_OBJECT, value: { instanceCapacity: capacity } });
    } else {
      return undefined;
    }
  }

  return properties;
}

export function registerObjectLiteral(table: AstTable, index: number, ctx: CompilerContext, layoutOverride = -1): number | undefined {
  const properties = literalProperties(table, index);
  if (!properties) return undefined;

  if (layoutOverride >= 0) {
    const start = ctx.objectPropStarts[layoutOverride];
    if (ctx.objectPropCounts[layoutOverride] !== properties.length) return undefined;
    for (let i = 0; i < properties.length; i++) {
      const slot = start + i;
      const property = properties[i];
      if (ctx.objectPropNames[slot] !== writeIntern(property.name, ctx) ||
          ctx.objectPropValueTypes[slot] !== property.type) return undefined;
      if (property.value?.node !== undefined) {
        const childLayout = ctx.objectPropObjectIds[slot];
        if (childLayout < 0 ||
            registerObjectLiteral(table, property.value.node, ctx, childLayout) === undefined) return undefined;
      } else if (property.value?.instanceCapacity !== undefined && ctx.objectPropObjectIds[slot] < 0) return undefined;
    }
  }
  const layout = layoutOverride >= 0 ? layoutOverride : createObjectLayout(properties.map((property) => writeIntern(property.name, ctx)), ctx);
  const start = ctx.objectPropStarts[layout];
  for (let i = 0; i < properties.length; i++) {
    const property = properties[i];
    const slot = start + i;
    ctx.objectPropValueTypes[slot] = property.type;
    if (property.type === PROP_NUMBER || property.type === PROP_BOOLEAN) {
      ctx.objectPropValues[slot] = property.value;
    } else if (property.type === PROP_STRING) {
      ctx.objectPropValues[slot] = writeIntern(property.value, ctx);
    } else if (property.value?.node !== undefined) {
      const existingChild = layoutOverride >= 0 ? ctx.objectPropObjectIds[slot] : -1;
      const childLayout = registerObjectLiteral(table, property.value.node, ctx, existingChild);
      if (childLayout === undefined) return undefined;
      ctx.objectPropObjectIds[slot] = childLayout;
    } else if (property.value?.instanceCapacity !== undefined) {
      const bufferName = writeIntern("buffer", ctx);
      const lengthName = writeIntern("length", ctx);
      let childLayout = layoutOverride >= 0 ? ctx.objectPropObjectIds[slot] : -1;
      if (childLayout >= 0) {
        const childStart = ctx.objectPropStarts[childLayout];
        if (ctx.objectPropCounts[childLayout] !== 2 ||
            ctx.objectPropNames[childStart] !== bufferName ||
            ctx.objectPropNames[childStart + 1] !== lengthName ||
            ctx.objectPropValueTypes[childStart] !== PROP_OBJECT ||
            ctx.objectPropValueTypes[childStart + 1] !== PROP_NUMBER) return undefined;
      } else {
        childLayout = createObjectLayout([bufferName, lengthName], ctx);
        const childStart = ctx.objectPropStarts[childLayout];
        ctx.objectPropValueTypes[childStart] = PROP_OBJECT;
        ctx.objectPropValueTypes[childStart + 1] = PROP_NUMBER;
        ctx.objectPropValues[childStart + 1] = 0;
      }
      ctx.objectPropObjectIds[slot] = childLayout;
    }
  }
  return layout;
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
      const capacity = instanceCapacity(table, value);
      if (capacity === undefined) return undefined;
      let childLayout = ctx.objectPropObjectIds[slot] ?? -1;
      if (childLayout < 0) {
        childLayout = createObjectLayout([writeIntern("buffer", ctx), writeIntern("length", ctx)], ctx);
        ctx.objectPropObjectIds[slot] = childLayout;
        const childStart = ctx.objectPropStarts[childLayout];
        ctx.objectPropValueTypes[childStart] = PROP_OBJECT;
        ctx.objectPropValueTypes[childStart + 1] = PROP_NUMBER;
        ctx.objectPropValues[childStart + 1] = 0;
      }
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
