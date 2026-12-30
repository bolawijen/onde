import { expect, test } from "bun:test";
import { resolveGlobalMember } from "../../node_modules/global/host";
import { log } from "../../node_modules/global/console";
import { constructor as uint8Constructor } from "../../node_modules/global/Uint8Array";
import { constructor as int32Constructor } from "../../node_modules/global/Int32Array";

test("global APIs resolve from stored namespace references", () => {
  expect(resolveGlobalMember("console", "log")).toBe(log);
  expect(resolveGlobalMember("Uint8Array", "constructor")).toBe(uint8Constructor);
  expect(resolveGlobalMember("Int32Array", "constructor")).toBe(int32Constructor);
  expect(resolveGlobalMember("console", "missing")).toBeUndefined();
});
