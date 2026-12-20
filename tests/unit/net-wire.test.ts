import { expect, test } from "bun:test";
import {
  createNeighborTable,
  learnNeighbor,
  serializeTCPActions,
} from "../../node_modules/net";
import {
  createPacketBatch,
  createTCPActionBatch,
  createTCPConnectionTable,
  createTCPTransmitQueue,
  parseEthernetFrame,
  createEthernetColumns,
  ETHER_TYPE_IPV4,
  parseIPv4Packet,
  createIPv4Columns,
  parseTCPSegment,
  createTCPColumns,
  TCP_FLAG_ACK,
  TCP_FLAG_SYN,
} from "../../node_modules/net";

const LOCAL_IP = 0xc000020a;
const REMOTE_IP = 0xc000020b;
const LOCAL_MAC_HIGH = 0x0200;
const LOCAL_MAC_LOW = 0x0000000a;
const REMOTE_MAC_HIGH = 0x0200;
const REMOTE_MAC_LOW = 0x0000000b;

function setup(payload: number[] = [], flags = TCP_FLAG_ACK) {
  const connections = createTCPConnectionTable(1);
  connections.state[0] = 2;
  connections.localAddress[0] = LOCAL_IP;
  connections.remoteAddress[0] = REMOTE_IP;
  connections.localPort[0] = 8080;
  connections.remotePort[0] = 49152;

  const actions = createTCPActionBatch(1);
  actions.count = 1;
  actions.connectionIds[0] = 0;
  actions.flags[0] = flags;
  actions.sequenceNumbers[0] = 0x12345678;
  actions.acknowledgmentNumbers[0] = 0x90abcdef;
  actions.windowSizes[0] = 8192;
  actions.payloadOffsets[0] = 0;
  actions.payloadLengths[0] = payload.length;

  const queue = createTCPTransmitQueue(1, 128, 1460);
  queue.data.set(payload);
  queue.lengths[0] = payload.length;

  const neighbors = createNeighborTable(4);
  learnNeighbor(neighbors, REMOTE_IP, REMOTE_MAC_HIGH, REMOTE_MAC_LOW, 1);

  const output = createPacketBatch(1, 1600);
  const config = {
    localAddress: LOCAL_IP,
    macHigh: LOCAL_MAC_HIGH,
    macLow: LOCAL_MAC_LOW,
    mtu: 1500,
    ttl: 64,
    mss: 1460,
    nextIdentification: 1,
  };
  return { connections, actions, queue, neighbors, output, config };
}

test("TCP action serializer writes Ethernet, IPv4, TCP and checksums", () => {
  const payload = Uint8Array.from([0x68, 0x65, 0x6c, 0x6c, 0x6f]);
  const s = setup(Array.from(payload));

  expect(serializeTCPActions(
    s.actions, s.connections, s.queue, s.neighbors, s.config, s.output,
  )).toBe(1);
  expect(s.output.count).toBe(1);
  expect(s.output.lengths[0]).toBe(Math.max(60, 14 + 20 + 20 + payload.length));

  const ethernet = createEthernetColumns(1);
  parseEthernetFrame(
    s.output.data.subarray(s.output.offsets[0], s.output.offsets[0] + s.output.lengths[0]),
    ethernet, 0,
  );
  expect(ethernet.etherType[0]).toBe(ETHER_TYPE_IPV4);
  expect(ethernet.destinationMacHigh[0]).toBe(REMOTE_MAC_HIGH);
  expect(ethernet.destinationMacLow[0]).toBe(REMOTE_MAC_LOW);
  expect(ethernet.sourceMacHigh[0]).toBe(LOCAL_MAC_HIGH);
  expect(ethernet.sourceMacLow[0]).toBe(LOCAL_MAC_LOW);

  const ip = createIPv4Columns(1);
  const frame = s.output.data.subarray(s.output.offsets[0], s.output.offsets[0] + s.output.lengths[0]);
  parseIPv4Packet(frame, 14, frame.length - 14, ip, 0);
  expect(ip.sourceAddress[0]).toBe(LOCAL_IP);
  expect(ip.destinationAddress[0]).toBe(REMOTE_IP);
  expect(ip.protocol[0]).toBe(6);
  expect(ip.totalLength[0]).toBe(45);

  const tcp = createTCPColumns(1);
  parseTCPSegment(frame, 34, 25, LOCAL_IP, REMOTE_IP, tcp, 0);
  expect(tcp.sourcePort[0]).toBe(8080);
  expect(tcp.destinationPort[0]).toBe(49152);
  expect(tcp.sequenceNumber[0]).toBe(0x12345678);
  expect(tcp.acknowledgmentNumber[0]).toBe(0x90abcdef);
  expect(tcp.payloadLength[0]).toBe(5);
  expect(Array.from(frame.subarray(tcp.payloadOffset[0], tcp.payloadOffset[0] + 5)))
    .toEqual(Array.from(payload));
});

test("TCP SYN action includes an MSS option and valid checksums", () => {
  const s = setup([], TCP_FLAG_SYN);
  s.actions.flags[0] = TCP_FLAG_SYN | TCP_FLAG_ACK;
  serializeTCPActions(s.actions, s.connections, s.queue, s.neighbors, s.config, s.output);

  const frame = s.output.data.subarray(0, s.output.lengths[0]);
  expect(frame[46] >>> 4).toBe(6);
  expect(Array.from(frame.subarray(54, 58))).toEqual([2, 4, 0x05, 0xb4]);
  const ip = createIPv4Columns(1);
  parseIPv4Packet(frame, 14, frame.length - 14, ip, 0);
  const tcp = createTCPColumns(1);
  parseTCPSegment(frame, 34, 24, LOCAL_IP, REMOTE_IP, tcp, 0);
  expect(tcp.headerLength[0]).toBe(24);
});

test("TCP action serializer skips unresolved neighbors and rejects MTU overflow", () => {
  const s = setup();
  s.neighbors.valid[0] = 0;
  expect(serializeTCPActions(
    s.actions, s.connections, s.queue, s.neighbors, s.config, s.output,
  )).toBe(0);
  expect(s.output.count).toBe(0);

  s.neighbors.valid[0] = 1;
  s.actions.payloadLengths[0] = 1500;
  expect(() => serializeTCPActions(
    s.actions, s.connections, s.queue, s.neighbors, s.config, s.output,
  )).toThrow(RangeError);
});
