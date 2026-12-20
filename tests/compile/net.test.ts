import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";
import { SYS_SOCKET } from "../../node_modules/codegen/syscall";

test('net.socket emits Linux x86-64 SYS_SOCKET with literal arguments', () => {
  const ctx = compile('import { socket } from "net"; const fd = socket(2, 2, 0);');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);

  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const syscall = [0xb8, SYS_SOCKET, 0, 0, 0];
  expect(code.some((_value, index) =>
    index + syscall.length <= code.length &&
    syscall.every((byte, offset) => code[index + offset] === byte),
  )).toBe(true);
});

test("net.socket accepts integer variables in its three syscall arguments", () => {
  const ctx = compile(
    'import { socket } from "net"; const domain = 2; const kind = 2; const protocol = 0; const fd = socket(domain, kind, protocol);',
  );
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(5);
});

test("net.socket rejects an incorrect argument count", () => {
  expect(() => compile('import { socket } from "net"; const fd = socket(2, 2);'))
    .toThrow("socket accepts exactly domain, type, and protocol");
});

test("net.socket rejects negative literal arguments before emitting the syscall", () => {
  expect(() => compile('import { socket } from "net"; const fd = socket(-1, 2, 0);'))
    .toThrow(RangeError);
});

test("net.socket creates and closes an IPv4 datagram socket", async () => {
  const source = `
    import { socket } from "net";
    import { closeSync } from "fs";
    const fd = socket(2, 2, 0);
    closeSync(fd);
  `;
  const result = await compileAndRun(source);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
});
