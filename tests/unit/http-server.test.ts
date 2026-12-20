import { expect, test } from "bun:test";
import {
  createHTTPServerState,
  processHTTPEvents,
  writeHTTPResponseForConnection,
} from "../../node_modules/http";
import {
  TCP_EVENT_DATA,
  TCP_EVENT_OPEN,
  TCP_STATE_ESTABLISHED,
  createTCPActionBatch,
  createTCPConnectionTable,
  createTCPEventBatch,
  createTCPTransmitQueue,
  pollTCPTransmit,
} from "../../node_modules/net";

function serverSetup() {
  const state = createHTTPServerState(1, 1024, 1024);
  const connections = createTCPConnectionTable(1);
  connections.state[0] = TCP_STATE_ESTABLISHED;
  connections.sendUnacknowledged[0] = 100;
  connections.sendNext[0] = 100;
  connections.receiveNext[0] = 500;
  connections.peerWindow[0] = 4096;
  connections.receiveWindow[0] = 8192;
  const queue = createTCPTransmitQueue(1, 4096, 1200);
  const events = createTCPEventBatch(8);
  return { state, connections, queue, events };
}

function handler(parser: ReturnType<typeof createHTTPServerState>["parser"], id: number, response: any) {
  const body = new TextEncoder().encode("hello from Onde");
  writeHTTPResponseForConnection(parser, response, id, 200, body, {
    contentType: "text/plain; charset=utf-8",
  });
}

test("HTTP server pipeline turns one TCP DATA event into a queued TCP response", () => {
  const s = serverSetup();
  const request = new TextEncoder().encode("GET / HTTP/1.1\r\nHost: example.test\r\n\r\n");
  const received = new Uint8Array(256);
  received.set(request, 32);

  s.events.kinds[0] = TCP_EVENT_DATA;
  s.events.connectionIds[0] = 0;
  s.events.payloadOffsets[0] = 32;
  s.events.payloadLengths[0] = request.length;
  s.events.count = 1;

  const count = processHTTPEvents(
    s.state, s.events, received, s.connections, s.queue, handler,
  );

  expect(count).toBe(1);
  expect(s.queue.lengths[0]).toBeGreaterThan(request.length);
  const wire = String.fromCharCode(...s.queue.data.subarray(
    s.queue.bufferOffsets[0],
    s.queue.bufferOffsets[0] + s.queue.lengths[0],
  ));
  expect(wire.startsWith("HTTP/1.1 200 OK\r\n")).toBe(true);
  expect(wire).toContain("Content-Length: 15\r\n");
  expect(wire.endsWith("hello from Onde")).toBe(true);

  const actions = createTCPActionBatch(2);
  expect(pollTCPTransmit(s.connections, s.queue, 10, actions)).toBe(1);
  expect(actions.payloadLengths[0]).toBe(s.queue.lengths[0]);
});

test("HTTP server buffers fragmented TCP data until a full request is available", () => {
  const s = serverSetup();
  const first = new TextEncoder().encode("GET /fragment HTTP/1.1\r\nHost: example.test\r\n");
  const second = new TextEncoder().encode("\r\n");

  const received = new Uint8Array(256);
  received.set(first, 0);
  s.events.kinds[0] = TCP_EVENT_DATA;
  s.events.connectionIds[0] = 0;
  s.events.payloadOffsets[0] = 0;
  s.events.payloadLengths[0] = first.length;
  s.events.count = 1;

  expect(processHTTPEvents(
    s.state, s.events, received, s.connections, s.queue, handler,
  )).toBe(0);

  s.events.payloadOffsets[0] = 128;
  s.events.payloadLengths[0] = second.length;
  received.set(second, 128);
  expect(processHTTPEvents(
    s.state, s.events, received, s.connections, s.queue, handler,
  )).toBe(1);
});

test("HTTP server handles pipelined requests without allocating per-request records", () => {
  const s = serverSetup();
  const request = new TextEncoder().encode(
    "GET /one HTTP/1.1\r\nHost: example.test\r\n\r\n" +
    "GET /two HTTP/1.1\r\nHost: example.test\r\n\r\n",
  );
  const received = request.slice();
  s.events.kinds[0] = TCP_EVENT_DATA;
  s.events.connectionIds[0] = 0;
  s.events.payloadOffsets[0] = 0;
  s.events.payloadLengths[0] = request.length;
  s.events.count = 1;

  expect(processHTTPEvents(
    s.state, s.events, received, s.connections, s.queue, handler,
  )).toBe(2);
  expect(s.queue.lengths[0]).toBeGreaterThan(200);
});

test("HTTP server resets parser state when a TCP connection opens", () => {
  const s = serverSetup();
  s.state.parser.bufferLengths[0] = 17;
  s.state.parser.ready[0] = 1;
  s.events.kinds[0] = TCP_EVENT_OPEN;
  s.events.connectionIds[0] = 0;
  s.events.count = 1;

  expect(processHTTPEvents(
    s.state, s.events, new Uint8Array(0), s.connections, s.queue, handler,
  )).toBe(0);
  expect(s.state.parser.bufferLengths[0]).toBe(0);
  expect(s.state.parser.ready[0]).toBe(0);
});
