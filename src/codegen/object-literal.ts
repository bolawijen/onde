import { SyntaxKind } from "../parser/syntax";
import { AstTable, nodeLength } from "../parser/ast";
import { readUtf8 } from "../name";
import { writeIntern } from "../name";
import { CompilerContext } from "./context";
import { createObjectLayout, PROP_NUMBER, PROP_OBJECT, PROP_STRING, PROP_BOOLEAN } from "./tables";

type LiteralProperty = { name: string; type: number; value: any };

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
    } else {
      return undefined;
    }
  }

  return properties;
}

export function registerObjectLiteral(table: AstTable, index: number, ctx: CompilerContext): number | undefined {
  const properties = literalProperties(table, index);
  if (!properties) return undefined;

  const layout = createObjectLayout(properties.map((property) => writeIntern(property.name, ctx)), ctx);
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
      const childLayout = registerObjectLiteral(table, property.value.node, ctx);
      if (childLayout === undefined) return undefined;
      ctx.objectPropObjectIds[slot] = childLayout;
    }
  }
  return layout;
}
