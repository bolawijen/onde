import { expect, test } from "bun:test";
import "../../node_modules/global";
import { resolveGlobalMember } from "../../node_modules/codegen/global-modules";
import { createContext } from "../../node_modules/codegen/context";
import { createParseContext } from "../../node_modules/parser/parse";
import { Bytes } from "../../node_modules/bytes";
import { writeIntern } from "../../node_modules/codegen/name";

function resolve(specifier: string, member: string) {
  const context = createContext();
  context.currentParseContext = createParseContext(new Bytes());
  return resolveGlobalMember(
    writeIntern(specifier, context), writeIntern(member, context), context,
  );
}
import { log } from "../../node_modules/global/console";
import { constructor as uint8Constructor } from "../../node_modules/global/Uint8Array";
import { constructor as int32Constructor } from "../../node_modules/global/Int32Array";

test("global APIs resolve from stored namespace references", () => {
  expect(resolve("console", "log")).toBe(log);
  expect(resolve("Uint8Array", "constructor")).toBe(uint8Constructor);
  expect(resolve("Int32Array", "constructor")).toBe(int32Constructor);
  expect(resolve("console", "missing")).toBeUndefined();
});
