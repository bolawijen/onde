import { expect, test } from "bun:test";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { Bytes } from "../../node_modules/bytes";
import {
  createContext, FLAG_REGISTER_ONLY_GLOBALS,
} from "../../node_modules/codegen/context";
import { parseModuleGraph } from "../../node_modules/compiler/modules";
import { createParseContext } from "../../node_modules/parser/parse";

test("compiler worker module graph resolves transitive shared modules", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "onde-module-graph-"));
  try {
    const entryPath = path.join(root, "entry.ts");
    fs.writeFileSync(
      entryPath,
      'import { runA } from "./a"; import { runB } from "./b"; runA(); runB();',
    );
    fs.writeFileSync(
      path.join(root, "a.ts"),
      'import { value } from "./shared"; export function runA() { return value(); }',
    );
    fs.writeFileSync(
      path.join(root, "b.ts"),
      'import { value } from "./shared"; export function runB() { return value(); }',
    );
    fs.writeFileSync(
      path.join(root, "shared.ts"),
      "export function value() { return 7; }",
    );

    const context = createContext();
    await parseModuleGraph(entryPath, context);

    expect(Array.from(context.warnings)).toEqual([]);
    expect(context.callFuncs).toHaveLength(4);
    expect(context.instructs.length).toBeGreaterThan(0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("compiler filesystem module graph fills source and dependency columns", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "onde-module-graph-columns-"));
  try {
    const entryId = path.join(root, "entry.ts");
    const dependency = path.join(root, "shared.ts");
    fs.writeFileSync(dependency, "export function value() { return 7; }");

    fs.writeFileSync(entryId, 'import "./shared";');
    const context = createContext();
    await parseModuleGraph(entryId, context);

    expect(context.moduleSourceNames).toEqual([entryId, dependency]);
    expect(context.importOffsets).toEqual([0, 1]);
    expect(context.importsModule).toEqual([2]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("single-file scalar module graph uses register-only global storage", async () => {
  const context = createContext();
  const source = new Bytes(new TextEncoder().encode(
    "let x = 105; let y = 42; for (let i = 0; i < 100; i++) { x = (x * 31 + y) | 0; }",
  ));
  await parseModuleGraph("/virtual/entry.ts", context,
    async () => createParseContext(source));

  expect(context.flags & FLAG_REGISTER_ONLY_GLOBALS).toBe(FLAG_REGISTER_ONLY_GLOBALS);
  expect(context.nameLocationOffsets.every(offset => offset === -1)).toBe(true);
});

test("single-file function module graph keeps addressable global storage", async () => {
  const context = createContext();
  const source = new Bytes(new TextEncoder().encode(
    "let shared = 1; function read() { return shared; }",
  ));
  await parseModuleGraph("/virtual/entry.ts", context,
    async () => createParseContext(source));

  expect(context.flags & FLAG_REGISTER_ONLY_GLOBALS).toBe(0);
  expect(context.nameLocationOffsets.some(offset => offset >= 0)).toBe(true);
});
