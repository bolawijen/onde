import { expect, test } from "bun:test";
import { createContext } from "../../node_modules/codegen/context";
import { namespaceExportNames } from "../../node_modules/compiler/import-bindings";
import { writeIntern, writeSymbolIntern } from "../../node_modules/codegen/name";
import { createParseContext } from "../../node_modules/parser/parse";
import { Bytes } from "../../node_modules/bytes";

test("namespace import reads public aliases from the target ParseContext exports", () => {
  const compileCtx = createContext();
  const parseCtx = createParseContext(new Bytes());
  compileCtx.currentParseContext = parseCtx;
  const firstModule = createParseContext(new Bytes());
  const importedModule = createParseContext(new Bytes());
  const namespaceId = writeIntern("api", compileCtx);

  parseCtx.namespaceImportNameIds = [namespaceId];
  parseCtx.namespaceImportModules = [2];
  parseCtx.moduleContexts = [firstModule, importedModule];
  firstModule.exportAliases = [writeSymbolIntern("privateName", compileCtx)];
  importedModule.exportAliases = [
    writeSymbolIntern("publicName", compileCtx),
    writeSymbolIntern("anotherName", compileCtx),
  ];

  expect(namespaceExportNames(parseCtx, namespaceId, compileCtx))
    .toEqual(["publicName", "anotherName"]);
});
