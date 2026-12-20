import { expect, test } from "bun:test";
import {
  TCP_EVENT_DATA,
  TCP_EVENT_END,
  TCP_EVENT_OPEN,
  TCP_EVENT_RESET,
  TCP_FLAG_ACK,
  TCP_FLAG_FIN,
  TCP_FLAG_RST,
  TCP_FLAG_SYN,
  TCP_STATE_CLOSED,
  TCP_STATE_CLOSE_WAIT,
  TCP_STATE_ESTABLISHED,
  TCP_STATE_SYN_RECEIVED,
  createTCPActionBatch,
  createTCPConnectionTable,
  createTCPEventBatch,
  pollTCPRetransmissions,
  processTCPServerSegment,
  resetTCPActionBatch,
  resetTCPEventBatch,
} from "../../node_modules/net";
import { createIPv4Columns } from "../../node_modules/net";
import { createTCPColumns } from "../../node_modules/net";

const LOCAL_ADDRESS = 0xc000020a;
const REMOTE_ADDRESS = 0xc000020b;
const LOCAL_PORT = 8080;
const REMOTE_PORT = 49152;

function inputs(options: {
  flags: number;
  sequence?: number;
  acknowledgment?: number;
  payloadOffset?: number;
  payloadLength?: number;
  window?: number;
}): { ip: ReturnType<typeof createIPv4Columns>; tcp: ReturnType<typeof createTCPColumns> } {
  const ip = createIPv4Columns(1);
  const tcp = createTCPColumns(1);
  ip.destinationAddress[0] = LOCAL_ADDRESS;
  ip.sourceAddress[0] = REMOTE_ADDRESS;
  tcp.destinationPort[0] = LOCAL_PORT;
  tcp.sourcePort[0] = REMOTE_PORT;
  tcp.sequenceNumber[0] = options.sequence ?? 100;
  tcp.acknowledgmentNumber[0] = options.acknowledgment ?? 0;
  tcp.flags[0] = options.flags;
  tcp.windowSize[0] = options.window ?? 4096;
  tcp.payloadOffset[0] = options.payloadOffset ?? 54;
  tcp.payloadLength[0] = options.payloadLength ?? 0;
  return { ip, tcp };
}

function listener(initialSequence = 5000) {
  return {
    localAddress: LOCAL_ADDRESS,
    localPort: LOCAL_PORT,
    receiveWindow: 8192,
    initialSequence,
    initialRtoMs: 1000,
  };
}

function setup() {
  return {
    table: createTCPConnectionTable(4),
    actions: createTCPActionBatch(16),
    events: createTCPEventBatch(16),
  };
}

function process(
  s: ReturnType<typeof setup>,
  packet: ReturnType<typeof inputs>,
  nowMs = 0,
) {
  return processTCPServerSegment(
    s.table, packet.ip, 0, packet.tcp, 0, listener(),
    s.actions, s.events, nowMs,
  );
}

test("TCP server accepts SYN and returns a tracked SYN-ACK action", () => {
  const s = setup();
  const packet = inputs({ flags: TCP_FLAG_SYN, sequence: 100 });

  const id = process(s, packet);

  expect(id).toBe(0);
  expect(s.table.state[0]).toBe(TCP_STATE_SYN_RECEIVED);
  expect(s.table.receiveNext[0]).toBe(101);
  expect(s.table.sendUnacknowledged[0]).toBe(5000);
  expect(s.table.sendNext[0]).toBe(5001);
  expect(s.actions.count).toBe(1);
  expect(s.actions.flags[0]).toBe(TCP_FLAG_SYN | TCP_FLAG_ACK);
  expect(s.actions.sequenceNumbers[0]).toBe(5000);
  expect(s.actions.acknowledgmentNumbers[0]).toBe(101);
  expect(s.events.count).toBe(0);
});

test("TCP three-way handshake transitions to ESTABLISHED and emits OPEN", () => {
  const s = setup();
  process(s, inputs({ flags: TCP_FLAG_SYN, sequence: 100 }));
  resetTCPActionBatch(s.actions);

  const id = process(s, inputs({
    flags: TCP_FLAG_ACK,
    sequence: 101,
    acknowledgment: 5001,
  }), 5);

  expect(id).toBe(0);
  expect(s.table.state[0]).toBe(TCP_STATE_ESTABLISHED);
  expect(s.table.sendUnacknowledged[0]).toBe(5001);
  expect(s.table.retransmitAt[0]).toBe(0);
  expect(s.events.count).toBe(1);
  expect(s.events.kinds[0]).toBe(TCP_EVENT_OPEN);
  expect(s.events.connectionIds[0]).toBe(0);
});

test("TCP server emits ordered DATA and END events and acknowledges received bytes", () => {
  const s = setup();
  process(s, inputs({ flags: TCP_FLAG_SYN, sequence: 100 }));
  process(s, inputs({ flags: TCP_FLAG_ACK, sequence: 101, acknowledgment: 5001 }));
  resetTCPEventBatch(s.events);
  resetTCPActionBatch(s.actions);

  const payload = inputs({
    flags: TCP_FLAG_ACK,
    sequence: 101,
    acknowledgment: 5001,
    payloadOffset: 54,
    payloadLength: 5,
  });
  process(s, payload, 10);

  expect(s.table.receiveNext[0]).toBe(106);
  expect(s.events.count).toBe(1);
  expect(s.events.kinds[0]).toBe(TCP_EVENT_DATA);
  expect(s.events.payloadOffsets[0]).toBe(54);
  expect(s.events.payloadLengths[0]).toBe(5);
  expect(s.actions.count).toBe(1);
  expect(s.actions.flags[0]).toBe(TCP_FLAG_ACK);
  expect(s.actions.acknowledgmentNumbers[0]).toBe(106);

  resetTCPEventBatch(s.events);
  resetTCPActionBatch(s.actions);
  process(s, inputs({
    flags: TCP_FLAG_ACK | TCP_FLAG_FIN,
    sequence: 106,
    acknowledgment: 5001,
  }), 15);

  expect(s.table.state[0]).toBe(TCP_STATE_CLOSE_WAIT);
  expect(s.table.receiveNext[0]).toBe(107);
  expect(s.events.count).toBe(1);
  expect(s.events.kinds[0]).toBe(TCP_EVENT_END);
  expect(s.actions.acknowledgmentNumbers[0]).toBe(107);
});

test("TCP server ACKs duplicate and out-of-order data without delivering it", () => {
  const s = setup();
  process(s, inputs({ flags: TCP_FLAG_SYN, sequence: 100 }));
  process(s, inputs({ flags: TCP_FLAG_ACK, sequence: 101, acknowledgment: 5001 }));
  resetTCPEventBatch(s.events);
  resetTCPActionBatch(s.actions);

  process(s, inputs({
    flags: TCP_FLAG_ACK,
    sequence: 103,
    acknowledgment: 5001,
    payloadLength: 4,
  }));

  expect(s.events.count).toBe(0);
  expect(s.actions.count).toBe(1);
  expect(s.actions.acknowledgmentNumbers[0]).toBe(101);
});

test("TCP server releases a connection and emits RESET after peer RST", () => {
  const s = setup();
  process(s, inputs({ flags: TCP_FLAG_SYN, sequence: 100 }));
  process(s, inputs({ flags: TCP_FLAG_ACK, sequence: 101, acknowledgment: 5001 }));
  resetTCPEventBatch(s.events);

  process(s, inputs({ flags: TCP_FLAG_RST, sequence: 101 }));

  expect(s.table.state[0]).toBe(TCP_STATE_CLOSED);
  expect(s.events.count).toBe(1);
  expect(s.events.kinds[0]).toBe(TCP_EVENT_RESET);
});

test("TCP server retransmits SYN-ACK with exponential backoff then expires", () => {
  const s = setup();
  process(s, inputs({ flags: TCP_FLAG_SYN, sequence: 100 }));

  expect(pollTCPRetransmissions(s.table, 999, s.actions, 2)).toBe(0);
  expect(pollTCPRetransmissions(s.table, 1000, s.actions, 2)).toBe(1);
  expect(s.actions.flags[1]).toBe(TCP_FLAG_SYN | TCP_FLAG_ACK);
  expect(s.table.retransmitCount[0]).toBe(1);
  expect(s.table.retransmitAt[0]).toBe(3000);

  expect(pollTCPRetransmissions(s.table, 2999, s.actions, 2)).toBe(0);
  expect(pollTCPRetransmissions(s.table, 3000, s.actions, 2)).toBe(1);
  expect(s.table.retransmitAt[0]).toBe(7000);

  expect(pollTCPRetransmissions(s.table, 7000, s.actions, 2)).toBe(0);
  expect(s.table.state[0]).toBe(TCP_STATE_CLOSED);
});

test("TCP server handles sequence number wraparound during SYN acceptance", () => {
  const s = setup();
  const packet = inputs({ flags: TCP_FLAG_SYN, sequence: 0xffffffff });
  process(s, packet);
  expect(s.table.receiveNext[0]).toBe(0);
  expect(s.actions.acknowledgmentNumbers[0]).toBe(0);
});

test("TCP server rejects a full connection table without emitting an action", () => {
  const s = {
    table: createTCPConnectionTable(0),
    actions: createTCPActionBatch(2),
    events: createTCPEventBatch(2),
  };
  const id = process(s, inputs({ flags: TCP_FLAG_SYN }));

  expect(id).toBe(-1);
  expect(s.actions.count).toBe(0);
  expect(s.events.count).toBe(0);
});

test("TCP server does not mutate connection state when action output is full", () => {
  const s = {
    table: createTCPConnectionTable(1),
    actions: createTCPActionBatch(0),
    events: createTCPEventBatch(1),
  };
  expect(() => process(s, inputs({ flags: TCP_FLAG_SYN }))).toThrow("action batch is full");
  expect(s.table.state[0]).toBe(TCP_STATE_CLOSED);
});
