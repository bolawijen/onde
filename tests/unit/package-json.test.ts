import { expect, test } from "bun:test";
import { parsePackageJson } from "../../node_modules/json";

test("package.json uses JSONC comments and trailing commas", () => {
  const document = parsePackageJson(`{
    // package metadata
    "name": "onde",
    "version": "0.1.0",
    "exports": {
      ".": "./index.ts",
    },
    "dependencies": {
      "json5": "^2.2.3",
    },
  }`);
  expect(document.format).toBe("jsonc");
  expect(document.string(document.property(document.root, "name"))).toBe("onde");
  expect(document.string(document.property(document.root, "version"))).toBe("0.1.0");
  expect(document.string(document.propertyPath(document.root, ["exports", "."]))).toBe("./index.ts");
  expect(document.string(document.propertyPath(document.root, ["dependencies", "json5"])))
    .toBe("^2.2.3");
});

test("package.json property lookup handles nested engines and scripts", () => {
  const document = parsePackageJson(`{
    "engines": { "node": ">=20", "bun": ">=1.2" },
    "scripts": { "test": "bun test", },
  }`);
  expect(document.string(document.propertyPath(document.root, ["engines", "node"]))).toBe(">=20");
  expect(document.string(document.propertyPath(document.root, ["engines", "bun"]))).toBe(">=1.2");
  expect(document.string(document.propertyPath(document.root, ["scripts", "test"]))).toBe("bun test");
});
