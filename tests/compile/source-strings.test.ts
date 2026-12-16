import { test, expect } from "bun:test";
import { compile } from "../harness";
import { ARG_STRING, readArgKind, readArgString } from "../../src/codegen/args";

test("source call folds chained compile-time string concatenation", () => {
  const ctx = compile([
    'const a = "hello ";',
    'const b = "from ";',
    'const c = "onde ";',
    'const d = "arena showdown!\\n";',
    'console.log(a + b + c + d);',
  ].join("\n"));

  expect(readArgKind(0, 0, ctx)).toBe(ARG_STRING);
  expect(readArgString(0, 0, ctx)).toBe("hello from onde arena showdown!\n");
});

test("source declaration folds interpolated template strings for later calls", () => {
  const ctx = compile([
    'const who = "onde";',
    'const msg = `hello ${who} from arena\\n`;',
    'console.log(msg);',
  ].join("\n"));

  expect(readArgKind(0, 0, ctx)).toBe(ARG_STRING);
  expect(readArgString(0, 0, ctx)).toBe("hello onde from arena\n");
});
