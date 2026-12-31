import { expect, test } from "bun:test";
import { createContext } from "../../node_modules/codegen/context";
import { ARRAY_BUFFER_KIND } from "../../node_modules/codegen/builtin-values";
import { appendTemplateValue } from "../../node_modules/compiler/template";
import { compile } from "../harness";

test("invalid variable declaration reports the syntax kind name", () => {
  let message = "";
  try {
    compile("let 42 = 1;");
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  expect(message).toContain("got NumericLiteral");
  expect(message).not.toMatch(/got \\d+/);
});

test("template interpolation reports the value kind name", () => {
  let message = "";
  try {
    appendTemplateValue(0, 1, 2, ARRAY_BUFFER_KIND, false, false, 12, createContext());
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  expect(message).toContain("kind=ArrayBuffer");
  expect(message).not.toContain("kind=" + ARRAY_BUFFER_KIND);
});
