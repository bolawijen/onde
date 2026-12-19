export function identifierText(identifier: { escapedText: string }): string {
  const text = identifier.escapedText;
  return text.startsWith("__") && !text.startsWith("___") ? text.slice(1) : text;
}
