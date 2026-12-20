import { expect, test } from "bun:test";
import {
  TCP_EVENT_OPEN,
  TCP_FLAG_ACK,
  TCP_FLAG_PSH,
  TCP_FLAG_SYN,
  TCP_STATE_ESTABLISHED,
  createTCPActionBatch,
  createTCPConnectionTable,
  createTCPEventBatch,
  createTCPTransmitQueue,
  pollTCPRetransmissions,
  pollTCPTransmit,
  processTCPServerSegment,
  queueTCPData,
  resetTCPActionBatch,
} from "../../node_modules/net";
import { createIPv4Columns, createTCPColumns } from "../../node_modules/net";

const LOCAL_ADDRESS = 0xc000020a;
const REMOTE_ADDRESS = 0xc000020b;
const LOCAL_PORT = 8080;
const REMOTE_PORT = 49152;

function inputs(flags: number, sequence: number, acknowledgment: number, window = 4096) {
  const ip = createIPv4Columns(1);
  const tcp = createTCPColumns(1);
  ip.destinationAddress[0] = LOCAL_ADDRESS;
  ip.sourceAddress[0] = REMOTE_ADDRESS;
  tcp.destinationPort[0] = LOCAL_PORT;
  tcp.sourcePort[0] = REMOTE_PORT;
  tcp.sequenceNumber[0] = sequence;
  tcp.acknowledgmentNumber[0] = acknowledgment;
  tcp.flags[0] = flags;
  tcp.windowSize[0] = window;
  tcp.payloadOffset[0] = 54;
  return { ip, tcp };
}

function setup() {
  const table = createTCPConnectionTable(1);
  const actions = createTCPActionBatch(16);
  const events = createTCPEventBatch(8);
  const queue = createTCPTransmitQueue(1, 128, 4);
  const listener = {
    localAddress: LOCAL_ADDRESS,
    localPort: LOCAL_PORT,
    receiveWindow: 8192,
    initialSequence: 5000,
  };
  processTCPServerSegment(
    table, inputs(TCP_FLAG_SYN, 100, 0).ip, 0,
    inputs(TCP_FLAG_SYN, 100, 0).tcp, 0,
    listener, actions, events, 0,
  );
  processTCPServerSegment(
    table, inputs(TCP_FLAG_ACK, 101, 5001).ip, 0,
    inputs(TCP_FLAG_ACK, 101, 5001).tcp, 0,
    listener, actions, events, 5,
  );
  resetTCPActionBatch(actions);
  expect(table.state[0]).toBe(TCP_STATE_ESTABLISHED);
  expect(events.kinds[0]).toBe(TCP_EVENT_OPEN);
  return { table, actions, events, queue };
}

test("TCP transmit queue emits payload as SoA action metadata", () => {
  const s = setup();
  const payload = new TextEncoder().encode("hi");
  expect(queueTCPData(s.table, s.queue, 0, payload, 0, payload.length)).toBe(2);

  expect(pollTCPTransmit(s.table, s.queue, 10, s.actions)).toBe(1);
  expect(s.actions.flags[0]).toBe(TCP_FLAG_ACK | TCP_FLAG_PSH);
  expect(s.actions.sequenceNumbers[0]).toBe(5001);
  expect(s.actions.payloadOffsets[0]).toBe(s.queue.bufferOffsets[0]);
  expect(s.actions.payloadLengths[0]).toBe(2);
  expect(Array.from(s.queue.data.subarray(s.actions.payloadOffsets[0], s.actions.payloadOffsets[0] + 2)))
    .toEqual([104, 105]);
  expect(s.table.sendNext[0]).toBe(5003);
});

test("TCP transmit queue waits for ACK before sending the next MSS segment", () => {
  const s = setup();
  const payload = new TextEncoder().encode("abcdefghij");
  queueTCPData(s.table, s.queue, 0, payload, 0, payload.length);

  expect(pollTCPTransmit(s.table, s.queue, 10, s.actions)).toBe(1);
  expect(s.actions.payloadLengths[0]).toBe(4);
  expect(s.table.sendNext[0]).toBe(5005);
  resetTCPActionBatch(s.actions);

  const ack = inputs(TCP_FLAG_ACK, 101, 5005);
  processTCPServerSegment(
    s.table, ack.ip, 0, ack.tcp, 0,
    { localAddress: LOCAL_ADDRESS, localPort: LOCAL_PORT, receiveWindow: 8192, initialSequence: 1 },
    s.actions, s.events, 20, s.queue,
  );

  expect(s.queue.acknowledgedLengths[0]).toBe(4);
  expect(s.table.pendingPayloadLength[0]).toBe(0);
  expect(pollTCPTransmit(s.table, s.queue, 21, s.actions)).toBe(1);
  expect(s.actions.payloadOffsets[0]).toBe(s.queue.bufferOffsets[0] + 4);
  expect(s.actions.payloadLengths[0]).toBe(4);
  expect(s.actions.sequenceNumbers[0]).toBe(5005);
});

test("TCP retransmission repeats the same outstanding payload range", () => {
  const s = setup();
  const payload = new TextEncoder().encode("data");
  queueTCPData(s.table, s.queue, 0, payload, 0, payload.length);
  pollTCPTransmit(s.table, s.queue, 100, s.actions);
  resetTCPActionBatch(s.actions);

  expect(s.table.retransmitAt[0]).toBe(1100);
  expect(pollTCPRetransmissions(s.table, 1100, s.actions)).toBe(1);
  expect(s.actions.flags[0]).toBe(TCP_FLAG_ACK | TCP_FLAG_PSH);
  expect(s.actions.sequenceNumbers[0]).toBe(5001);
  expect(s.actions.payloadOffsets[0]).toBe(s.queue.bufferOffsets[0]);
  expect(s.actions.payloadLengths[0]).toBe(4);
  expect(s.table.retransmitCount[0]).toBe(1);
  expect(s.table.retransmitAt[0]).toBe(3100);
});

test("TCP transmit queue enforces per-connection capacity and source range", () => {
  const s = setup();
  const payload = new Uint8Array(129);
  expect(() => queueTCPData(s.table, s.queue, 0, payload, 0, 129)).toThrow(RangeError);
  expect(() => queueTCPData(s.table, s.queue, 0, payload, 120, 20)).toThrow(RangeError);
  expect(s.queue.lengths[0]).toBe(0);
});
