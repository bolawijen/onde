import { expect, test } from "bun:test";
import {
  TCP_FLAG_ACK,
  TCP_FLAG_PSH,
  TCP_FLAG_SYN,
  createTCPColumns,
  parseTCPSegment,
  tcpChecksum,
} from "../../node_modules/net";

const SOURCE_ADDRESS = 0xc0000201;
const DESTINATION_ADDRESS = 0xc6336402;

function segment(payload: number[] = [], options: number[] = []): Uint8Array {
  if ((options.length & 3) !== 0) throw new Error("test TCP options must be 32-bit aligned");
  const headerLength = 20 + options.length;
  const bytes = new Uint8Array(headerLength + payload.length);
  bytes[0] = 0x30;
  bytes[1] = 0x39; // source 12345
  bytes[2] = 0x01;
  bytes[3] = 0xbb; // destination 443
  bytes[4] = 0x12;
  bytes[5] = 0x34;
  bytes[6] = 0x56;
  bytes[7] = 0x78;
  bytes[8] = 0x9a;
  bytes[9] = 0xbc;
  bytes[10] = 0xde;
  bytes[11] = 0xf0;
  bytes[12] = ((headerLength / 4) << 4) | 1; // data offset + NS
  bytes[13] = TCP_FLAG_SYN | TCP_FLAG_ACK;
  bytes[14] = 0x20;
  bytes[15] = 0x00;
  bytes[18] = 0;
  bytes[19] = 0;
  bytes.set(options, 20);
  bytes.set(payload, headerLength);
  const checksum = tcpChecksum(bytes, 0, bytes.length, SOURCE_ADDRESS, DESTINATION_ADDRESS);
  bytes[16] = checksum >>> 8;
  bytes[17] = checksum & 0xff;
  return bytes;
}

test("TCP parser stores ports, sequence numbers, flags, and payload in SoA", () => {
  const columns = createTCPColumns(1);
  const packet = segment([0x68, 0x69]);

  parseTCPSegment(packet, 0, packet.length, SOURCE_ADDRESS, DESTINATION_ADDRESS, columns, 0);

  expect(columns.sourcePort[0]).toBe(12345);
  expect(columns.destinationPort[0]).toBe(443);
  expect(columns.sequenceNumber[0]).toBe(0x12345678);
  expect(columns.acknowledgmentNumber[0]).toBe(0x9abcdef0);
  expect(columns.flags[0]).toBe(TCP_FLAG_SYN | TCP_FLAG_ACK | 0x100);
  expect(columns.windowSize[0]).toBe(0x2000);
  expect(columns.headerLength[0]).toBe(20);
  expect(columns.payloadOffset[0]).toBe(20);
  expect(columns.payloadLength[0]).toBe(2);
});

test("TCP parser supports aligned options and push/ack flags", () => {
  const columns = createTCPColumns(1);
  const packet = segment([0x41, 0x42], [2, 4, 0x05, 0xb4]);

  parseTCPSegment(packet, 0, packet.length, SOURCE_ADDRESS, DESTINATION_ADDRESS, columns, 0);

  expect(columns.headerLength[0]).toBe(24);
  expect(columns.flags[0] & (TCP_FLAG_SYN | TCP_FLAG_ACK)).toBe(TCP_FLAG_SYN | TCP_FLAG_ACK);
  expect(columns.payloadOffset[0]).toBe(24);
  expect(columns.payloadLength[0]).toBe(2);
  expect(columns.flags[0] & TCP_FLAG_PSH).toBe(0);
});

test("TCP parser rejects invalid data offsets and checksums", () => {
  const columns = createTCPColumns(1);
  const packet = segment();

  const badOffset = packet.slice();
  badOffset[12] = 0x40;
  const checksum = tcpChecksum(badOffset, 0, badOffset.length, SOURCE_ADDRESS, DESTINATION_ADDRESS);
  badOffset[16] = checksum >>> 8;
  badOffset[17] = checksum & 0xff;
  expect(() => parseTCPSegment(
    badOffset, 0, badOffset.length, SOURCE_ADDRESS, DESTINATION_ADDRESS, columns, 0,
  )).toThrow(RangeError);

  const badChecksum = packet.slice();
  badChecksum[8] ^= 1;
  expect(() => parseTCPSegment(
    badChecksum, 0, badChecksum.length, SOURCE_ADDRESS, DESTINATION_ADDRESS, columns, 0,
  )).toThrow("checksum is invalid");
});

test("TCP parser rejects truncated segments and invalid SoA row indexes", () => {
  const columns = createTCPColumns(1);
  const packet = segment();

  expect(() => parseTCPSegment(packet, 0, 19, SOURCE_ADDRESS, DESTINATION_ADDRESS, columns, 0))
    .toThrow(RangeError);
  expect(() => parseTCPSegment(packet, -1, packet.length, SOURCE_ADDRESS, DESTINATION_ADDRESS, columns, 0))
    .toThrow(RangeError);
  expect(() => parseTCPSegment(packet, 0, packet.length, SOURCE_ADDRESS, DESTINATION_ADDRESS, columns, 1))
    .toThrow(RangeError);
});

test("TCP checksum handles odd payload lengths", () => {
  const packet = segment([0x61, 0x62, 0x63]);
  expect(tcpChecksum(packet, 0, packet.length, SOURCE_ADDRESS, DESTINATION_ADDRESS)).toBe(0xffff);
});
