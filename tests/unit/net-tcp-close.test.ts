import { expect, test } from "bun:test";
import {
  TCP_EVENT_CLOSE,
  TCP_FLAG_ACK,
  TCP_FLAG_FIN,
  TCP_FLAG_SYN,
  TCP_STATE_CLOSED,
  TCP_STATE_FIN_WAIT_1,
  TCP_STATE_FIN_WAIT_2,
  TCP_STATE_LAST_ACK,
  TCP_STATE_TIME_WAIT,
  createTCPActionBatch,
  createTCPConnectionTable,
  createTCPEventBatch,
  createTCPTransmitQueue,
  pollTCPRetransmissions,
  pollTCPTransmit,
  processTCPServerSegment,
  queueTCPData,
  resetTCPActionBatch,
  resetTCPEventBatch,
} from "../../node_modules/net";
import { createIPv4Columns, createTCPColumns } from "../../node_modules/net";

const LOCAL = 0xc000020a;
const REMOTE = 0xc000020b;

function packet(flags: number, sequence: number, acknowledgment: number) {
  const ip = createIPv4Columns(1);
  const tcp = createTCPColumns(1);
  ip.destinationAddress[0] = LOCAL;
  ip.sourceAddress[0] = REMOTE;
  tcp.destinationPort[0] = 8080;
  tcp.sourcePort[0] = 49152;
  tcp.sequenceNumber[0] = sequence;
  tcp.acknowledgmentNumber[0] = acknowledgment;
  tcp.flags[0] = flags;
  tcp.windowSize[0] = 4096;
  return { ip, tcp };
}

function setup() {
  const table = createTCPConnectionTable(1);
  const actions = createTCPActionBatch(16);
  const events = createTCPEventBatch(16);
  const queue = createTCPTransmitQueue(1, 128, 4);
  const listener = {
    localAddress: LOCAL,
    localPort: 8080,
    receiveWindow: 8192,
    initialSequence: 5000,
  };
  const syn = packet(TCP_FLAG_SYN, 100, 0);
  processTCPServerSegment(table, syn.ip, 0, syn.tcp, 0, listener, actions, events, 0, queue);
  const ack = packet(TCP_FLAG_ACK, 101, 5001);
  processTCPServerSegment(table, ack.ip, 0, ack.tcp, 0, listener, actions, events, 1, queue);
  resetTCPActionBatch(actions);
  resetTCPEventBatch(events);
  return { table, actions, events, queue, listener };
}

test("TCP server sends FIN only after every response byte is acknowledged", () => {
  const s = setup();
  s.table.closeAfterSend[0] = 1;
  const body = new TextEncoder().encode("hello");
  queueTCPData(s.table, s.queue, 0, body, 0, body.length);

  expect(pollTCPTransmit(s.table, s.queue, 10, s.actions)).toBe(1);
  expect(s.actions.flags[0] & TCP_FLAG_FIN).toBe(0);
  const dataNext = s.table.sendNext[0];
  resetTCPActionBatch(s.actions);

  const firstAck = packet(TCP_FLAG_ACK, 101, dataNext);
  processTCPServerSegment(
    s.table, firstAck.ip, 0, firstAck.tcp, 0,
    s.listener, s.actions, s.events, 20, s.queue,
  );
  expect(s.table.pendingPayloadLength[0]).toBe(0);
  expect(pollTCPTransmit(s.table, s.queue, 21, s.actions)).toBe(1);
  expect(s.actions.flags[0] & TCP_FLAG_FIN).toBe(0);
  const finalDataNext = s.table.sendNext[0];
  resetTCPActionBatch(s.actions);

  const finalAck = packet(TCP_FLAG_ACK, 101, finalDataNext);
  processTCPServerSegment(
    s.table, finalAck.ip, 0, finalAck.tcp, 0,
    s.listener, s.actions, s.events, 30, s.queue,
  );
  expect(s.table.pendingPayloadLength[0]).toBe(0);
  expect(pollTCPTransmit(s.table, s.queue, 31, s.actions)).toBe(1);
  expect(s.actions.flags[0] & TCP_FLAG_FIN).toBe(TCP_FLAG_FIN);
  expect(s.table.state[0]).toBe(TCP_STATE_FIN_WAIT_1);
  expect(s.table.sendNext[0]).toBe(finalDataNext + 1);
});

test("TCP active close completes FIN_WAIT_1, FIN_WAIT_2, and TIME_WAIT", () => {
  const s = setup();
  s.table.closeAfterSend[0] = 1;
  pollTCPTransmit(s.table, s.queue, 10, s.actions);
  resetTCPActionBatch(s.actions);
  const finSequence = s.table.sendNext[0] - 1;

  const finAck = packet(TCP_FLAG_ACK, 101, finSequence + 1);
  processTCPServerSegment(
    s.table, finAck.ip, 0, finAck.tcp, 0,
    s.listener, s.actions, s.events, 20, s.queue,
  );
  expect(s.table.state[0]).toBe(TCP_STATE_FIN_WAIT_2);

  const peerFin = packet(TCP_FLAG_ACK | TCP_FLAG_FIN, 101, finSequence + 1);
  processTCPServerSegment(
    s.table, peerFin.ip, 0, peerFin.tcp, 0,
    s.listener, s.actions, s.events, 30, s.queue,
  );
  expect(s.table.state[0]).toBe(TCP_STATE_TIME_WAIT);
  expect(s.actions.flags[s.actions.count - 1]).toBe(TCP_FLAG_ACK);
  pollTCPRetransmissions(s.table, 60030, s.actions);
  expect(s.table.state[0]).toBe(TCP_STATE_CLOSED);
});

test("TCP passive close sends FIN in LAST_ACK and frees the row after its ACK", () => {
  const s = setup();
  const peerFin = packet(TCP_FLAG_ACK | TCP_FLAG_FIN, 101, 5001);
  processTCPServerSegment(
    s.table, peerFin.ip, 0, peerFin.tcp, 0,
    s.listener, s.actions, s.events, 10, s.queue,
  );
  expect(s.table.state[0]).toBe(3);
  expect(s.table.closeAfterSend[0]).toBe(1);
  resetTCPActionBatch(s.actions);

  expect(pollTCPTransmit(s.table, s.queue, 11, s.actions)).toBe(1);
  expect(s.table.state[0]).toBe(TCP_STATE_LAST_ACK);
  const finAck = packet(TCP_FLAG_ACK, 102, s.table.sendNext[0]);
  processTCPServerSegment(
    s.table, finAck.ip, 0, finAck.tcp, 0,
    s.listener, s.actions, s.events, 12, s.queue,
  );
  expect(s.table.state[0]).toBe(TCP_STATE_CLOSED);
  expect(s.events.count).toBe(2);
  expect(s.events.kinds[1]).toBe(TCP_EVENT_CLOSE);
});
