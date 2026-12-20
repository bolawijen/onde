import { expect, test } from "bun:test";
import {
  UDP_HEADER_LENGTH,
  createUDPColumns,
  parseUDPDatagram,
  udpChecksum,
} from "../../node_modules/net";

const SOURCE_ADDRESS = 0xc0000201;
const DESTINATION_ADDRESS = 0xc6336402;

function datagram(payload: number[], withChecksum = true): Uint8Array {
  const bytes = new Uint8Array(UDP_HEADER_LENGTH + payload.length);
  bytes[0] = 0x1f;
  bytes[1] = 0x90; // 8080
  bytes[2] = 0x00;
  bytes[3] = 0x35; // 53
  bytes[4] = bytes.length >>> 8;
  bytes[5] = bytes.length & 0xff;
  bytes.set(payload, UDP_HEADER_LENGTH);
  if (withChecksum) {
    const checksum = udpChecksum(bytes, 0, bytes.length, SOURCE_ADDRESS, DESTINATION_ADDRESS);
    bytes[6] = checksum >>> 8;
    bytes[7] = checksum & 0xff;
  }
  return bytes;
}

test("UDP parser stores ports and payload range in SoA columns", () => {
  const columns = createUDPColumns(1);
  const packet = datagram([0x68, 0x65, 0x6c, 0x6c, 0x6f]);

  parseUDPDatagram(packet, 0, packet.length, SOURCE_ADDRESS, DESTINATION_ADDRESS, columns, 0);

  expect(columns.sourcePort[0]).toBe(8080);
  expect(columns.destinationPort[0]).toBe(53);
  expect(columns.datagramLength[0]).toBe(13);
  expect(columns.checksum[0]).not.toBe(0);
  expect(columns.payloadOffset[0]).toBe(8);
  expect(columns.payloadLength[0]).toBe(5);
});

test("UDP parser validates checksums and permits an explicit zero checksum", () => {
  const columns = createUDPColumns(2);
  const valid = datagram([1, 2, 3, 4]);
  parseUDPDatagram(valid, 0, valid.length, SOURCE_ADDRESS, DESTINATION_ADDRESS, columns, 0);

  const noChecksum = datagram([5, 6], false);
  parseUDPDatagram(noChecksum, 0, noChecksum.length, SOURCE_ADDRESS, DESTINATION_ADDRESS, columns, 1);
  expect(columns.checksum[1]).toBe(0);

  const corrupted = valid.slice();
  corrupted[8] ^= 0xff;
  expect(() => parseUDPDatagram(
    corrupted, 0, corrupted.length, SOURCE_ADDRESS, DESTINATION_ADDRESS, columns, 1,
  )).toThrow("checksum is invalid");
});

test("UDP parser rejects truncated and inconsistent datagram lengths", () => {
  const columns = createUDPColumns(1);
  const packet = datagram([1, 2, 3]);

  expect(() => parseUDPDatagram(packet, 0, 7, SOURCE_ADDRESS, DESTINATION_ADDRESS, columns, 0))
    .toThrow(RangeError);

  const tooShort = packet.slice();
  tooShort[4] = 0;
  tooShort[5] = 7;
  expect(() => parseUDPDatagram(
    tooShort, 0, tooShort.length, SOURCE_ADDRESS, DESTINATION_ADDRESS, columns, 0,
  )).toThrow(RangeError);

  const tooLong = packet.slice();
  tooLong[4] = 0;
  tooLong[5] = 100;
  expect(() => parseUDPDatagram(
    tooLong, 0, tooLong.length, SOURCE_ADDRESS, DESTINATION_ADDRESS, columns, 0,
  )).toThrow(RangeError);
});

test("UDP checksum handles odd payload lengths and rejects invalid ranges", () => {
  const packet = datagram([0x61, 0x62, 0x63]);
  expect(udpChecksum(packet, 0, packet.length, SOURCE_ADDRESS, DESTINATION_ADDRESS)).toBe(0xffff);
  expect(() => udpChecksum(packet, 0, 7, SOURCE_ADDRESS, DESTINATION_ADDRESS)).toThrow(RangeError);
  expect(() => udpChecksum(packet, 0, packet.length, -1, DESTINATION_ADDRESS)).toThrow(RangeError);
});
