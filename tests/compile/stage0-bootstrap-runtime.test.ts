import { expect, test } from "bun:test";
import { bunExecutableCandidates } from "../../stage0/bootstrap-runtime";

test("bootstrap resolves Bun from Unix PATH when launched by npx/Node", () => {
  expect(bunExecutableCandidates("linux", "/usr/local/bin:/opt/bun/bin")).toEqual([
    "/usr/local/bin/bun",
    "/opt/bun/bin/bun",
  ]);
});

test("bootstrap resolves the native Bun executable from Windows PATH", () => {
  expect(bunExecutableCandidates("win32", "C:\\Bun;D:\\Tools\\bun\\bin")).toEqual([
    "C:\\Bun\\bun.exe",
    "D:\\Tools\\bun\\bin\\bun.exe",
  ]);
});

test("bootstrap resolves Bun from macOS PATH", () => {
  expect(bunExecutableCandidates("darwin", "/opt/homebrew/bin:/usr/local/bin")).toEqual([
    "/opt/homebrew/bin/bun",
    "/usr/local/bin/bun",
  ]);
});
