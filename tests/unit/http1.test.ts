import { expect, test } from "bun:test";
import {
  HTTP_PARSE_READY,
  appendHTTPData,
  consumeHTTPRequest,
  createHTTPParserState,
  parseHTTPRequest,
  writeHTTPResponse,
} from "../../node_modules/http";

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

test("HTTP parser waits for fragmented request line, headers, and body", () => {
  const state = createHTTPParserState(1, 1024, 512, 512);
  const first = new TextEncoder().encode("POST /submit HTTP/1.1\r\nHost: example.test\r\nContent-Length: 5\r\n");
  const second = new TextEncoder().encode("\r\nhello");

  appendHTTPData(state, 0, first, 0, first.length);
  expect(parseHTTPRequest(state, 0)).toBe(false);

  appendHTTPData(state, 0, second, 0, 2);
  expect(parseHTTPRequest(state, 0)).toBe(false);

  appendHTTPData(state, 0, second, 2, second.length - 2);
  expect(parseHTTPRequest(state, 0)).toBe(true);
  expect(state.ready[0]).toBe(HTTP_PARSE_READY);
  expect(readAscii(state.data, state.methodOffsets[0], state.methodLengths[0])).toBe("POST");
  expect(readAscii(state.data, state.targetOffsets[0], state.targetLengths[0])).toBe("/submit");
  expect(readAscii(state.data, state.hostOffsets[0], state.hostLengths[0])).toBe("example.test");
  expect(state.headerLengths[0]).toBe(first.length + 2);
  expect(state.bodyLengths[0]).toBe(5);
  expect(state.requestLengths[0]).toBe(first.length + 7);
});

test("HTTP parser handles pipelined requests by retaining bytes after consume", () => {
  const state = createHTTPParserState(1, 1024, 512, 512);
  const bytes = new TextEncoder().encode(
    "GET /one HTTP/1.1\r\nHost: example.test\r\n\r\n" +
    "GET /two HTTP/1.1\r\nHost: example.test\r\nConnection: keep-alive, close\r\n\r\n",
  );
  appendHTTPData(state, 0, bytes, 0, bytes.length);

  expect(parseHTTPRequest(state, 0)).toBe(true);
  expect(readAscii(state.data, state.targetOffsets[0], state.targetLengths[0])).toBe("/one");
  expect(state.closeAfterResponse[0]).toBe(0);

  const remaining = consumeHTTPRequest(state, 0);
  expect(remaining).toBeGreaterThan(0);
  expect(parseHTTPRequest(state, 0)).toBe(true);
  expect(readAscii(state.data, state.targetOffsets[0], state.targetLengths[0])).toBe("/two");
  expect(state.closeAfterResponse[0]).toBe(1);
});

test("HTTP parser applies HTTP/1.0 keep-alive defaults and Connection override", () => {
  const state = createHTTPParserState(1, 512, 256, 256);
  const bytes = new TextEncoder().encode(
    "GET /legacy HTTP/1.0\r\nConnection: keep-alive\r\n\r\n",
  );
  appendHTTPData(state, 0, bytes, 0, bytes.length);
  expect(parseHTTPRequest(state, 0)).toBe(true);
  expect(state.httpMinorVersions[0]).toBe(0);
  expect(state.closeAfterResponse[0]).toBe(0);
});

test("HTTP parser rejects malformed and conflicting request headers", () => {
  const cases = [
    "GET / HTTP/1.1\r\n\r\n",
    "GET / HTTP/1.1\r\nHost: example.test\r\nContent-Length: 1\r\nContent-Length: 2\r\n\r\n",
    "GET / HTTP/1.1\r\nHost: example.test\r\nTransfer-Encoding: chunked\r\n\r\n",
    "BAD METHOD / HTTP/1.1\r\nHost: example.test\r\n\r\n",
  ];

  for (const text of cases) {
    const state = createHTTPParserState(1, 512, 256, 256);
    const bytes = new TextEncoder().encode(text);
    appendHTTPData(state, 0, bytes, 0, bytes.length);
    expect(() => parseHTTPRequest(state, 0)).toThrow();
  }
});

test("HTTP parser rejects declared bodies and headers beyond configured limits", () => {
  const bodyState = createHTTPParserState(1, 256, 128, 16);
  const body = new TextEncoder().encode(
    "POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 17\r\n\r\n",
  );
  appendHTTPData(bodyState, 0, body, 0, body.length);
  expect(() => parseHTTPRequest(bodyState, 0)).toThrow(RangeError);

  const headerState = createHTTPParserState(1, 128, 64, 64);
  const header = new TextEncoder().encode("GET / HTTP/1.1\r\nX-Fill: " + "a".repeat(70));
  appendHTTPData(headerState, 0, header, 0, header.length);
  expect(() => parseHTTPRequest(headerState, 0)).toThrow(RangeError);
});

test("HTTP response writer emits content length and connection policy", () => {
  const output = new Uint8Array(512);
  const body = new TextEncoder().encode("hello");
  const length = writeHTTPResponse(output, 8, 200, body, {
    contentType: "text/plain",
    close: false,
  });
  const response = readAscii(output, 8, length);

  expect(response.startsWith("HTTP/1.1 200 OK\r\n")).toBe(true);
  expect(response).toContain("Content-Length: 5\r\n");
  expect(response).toContain("Content-Type: text/plain\r\n");
  expect(response).toContain("Connection: keep-alive\r\n\r\n");
  expect(response.endsWith("hello")).toBe(true);
});

test("HTTP response writer rejects header injection and insufficient output capacity", () => {
  const output = new Uint8Array(64);
  const body = new Uint8Array([1, 2, 3]);

  expect(() => writeHTTPResponse(output, 0, 200, body, {
    contentType: "text/plain\r\nX-Evil: yes",
  })).toThrow(TypeError);
  expect(() => writeHTTPResponse(output, 0, 200, new Uint8Array(64))).toThrow(RangeError);
});
