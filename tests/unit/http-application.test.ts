import { expect, test } from "bun:test";
import {
  appendHTTPData,
  createHTTPParserState,
  parseHTTPRequest,
} from "../../node_modules/http";
import {
  createHTTPApplicationHandler,
  readHTTPRequestHeader,
} from "../../node_modules/http";
import { createHTTPResponseBuffer } from "../../node_modules/http";

test("HTTP application request view exposes parsed fields and zero-copy body", () => {
  const parser = createHTTPParserState(1, 512, 256, 256);
  const request = new TextEncoder().encode(
    "POST /hello HTTP/1.1\r\nHost: example.test\r\nContent-Type: text/plain\r\nContent-Length: 3\r\n\r\nabc",
  );
  appendHTTPData(parser, 0, request, 0, request.length);
  expect(parseHTTPRequest(parser, 0)).toBe(true);

  let bodyView: Uint8Array | undefined;
  const handler = createHTTPApplicationHandler((incoming) => {
    expect(incoming.method).toBe("POST");
    expect(incoming.target).toBe("/hello");
    expect(incoming.host).toBe("example.test");
    expect(incoming.version).toBe("1.1");
    expect(incoming.header("content-type")).toBe("text/plain");
    expect(incoming.shouldClose).toBe(false);
    bodyView = incoming.body;
    return { status: 201, body: "created", contentType: "text/plain", close: true };
  });

  const responses = createHTTPResponseBuffer(1, 512);
  handler(parser, 0, responses);
  expect(bodyView).toBeDefined();
  expect(bodyView!.buffer).toBe(parser.data.buffer);
  expect(responses.lengths[0]).toBeGreaterThan(0);
});

test("HTTP header lookup is case-insensitive and rejects unknown headers", () => {
  const parser = createHTTPParserState(1, 256, 128, 128);
  const request = new TextEncoder().encode(
    "GET / HTTP/1.1\r\nHost: example.test\r\nX-Test: value\r\n\r\n",
  );
  appendHTTPData(parser, 0, request, 0, request.length);
  parseHTTPRequest(parser, 0);
  expect(readHTTPRequestHeader(parser, 0, "X-TEST")).toBe("value");
  expect(readHTTPRequestHeader(parser, 0, "missing")).toBeUndefined();
});

test("HTTP application handler rejects a connection without a ready request", () => {
  const parser = createHTTPParserState(1, 256, 128, 128);
  const responses = createHTTPResponseBuffer(1, 256);
  const handler = createHTTPApplicationHandler(() => ({ body: "unused" }));
  expect(() => handler(parser, 0, responses)).toThrow("received a request that is not ready");
});
