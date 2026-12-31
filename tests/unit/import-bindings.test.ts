import { expect, test } from "bun:test";
import { createContext } from "../../node_modules/codegen/context";
import { namespaceExportNames } from "../../node_modules/compiler/import-bindings";
import { writeIntern } from "../../node_modules/codegen/name";
import { createParseContext } from "../../node_modules/parser/parse";
import { Bytes } from "../../node_modules/bytes";

test("namespace import reads public aliases directly from ParseContext.exportAliases", () => {
  const compileCtx = createContext();
  const parseCtx = createParseContext(new Bytes());
  const namespaceId = writeIntern("api", compileCtx);

  parseCtx.namespaceImportNameIds = [namespaceId];
  parseCtx.namespaceImportModules = [2];
  parseCtx.exportAliases = [
    writeIntern("privateName", compileCtx),
    writeIntern("publicName", compileCtx),
    writeIntern("anotherName", compileCtx),
  ];
  parseCtx.exportStarts = [0, 1, 3];

  expect(namespaceExportNames(parseCtx, namespaceId, compileCtx))
    .toEqual(["publicName", "anotherName"]);
});
