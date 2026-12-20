import { expect, test } from "bun:test";
import {
  IP_PROTOCOL_TCP,
  IP_PROTOCOL_UDP,
  createIPv4Columns,
  ipv4Checksum,
  parseIPv4Packet,
} from "../../node_modules/net";

function ipv4Packet(options: {
  source?: number[];
  destination?: number[];
  protocol?: number;
  ttl?: number;
  identification?: number;
  flagsAndOffset?: number;
  payload?: number[];
  options?: number[];
} = {}): Uint8Array {
  const ipOptions = options.options ?? [];
  const payload = options.payload ?? [];
  const headerLength = 20 + ipOptions.length;
  if ((headerLength & 3) !== 0) throw new Error("test IPv4 options must be 32-bit aligned");
  const packet = new Uint8Array(headerLength + payload.length);
  packet[0] = 0x40 | (headerLength / 4);
  packet[1] = 0x2e;
  packet[2] = packet.length >>> 8;
  packet[3] = packet.length & 0xff;
  packet[4] = (options.identification ?? 0x1234) >>> 8;
  packet[5] = (options.identification ?? 0x1234) & 0xff;
  const flagsAndOffset = options.flagsAndOffset ?? 0x4000;
  packet[6] = flagsAndOffset >>> 8;
  packet[7] = flagsAndOffset & 0xff;
  packet[8] = options.ttl ?? 64;
  packet[9] = options.protocol ?? IP_PROTOCOL_TCP;
  const source = options.source ?? [192, 0, 2, 1];
  const destination = options.destination ?? [198, 51, 100, 2];
  packet.set(source, 12);
  packet.set(destination, 16);
  packet.set(ipOptions, 20);
  packet.set(payload, headerLength);
  const checksum = ipv4Checksum(packet, 0, headerLength);
  packet[10] = checksum >>> 8;
  packet[11] = checksum & 0xff;
  return packet;
}

test("IPv4 parser stores addresses and protocol fields in SoA columns", () => {
  const columns = createIPv4Columns(1);
  const packet = ipv4Packet({ protocol: IP_PROTOCOL_TCP, payload: [0x50, 0x02] });

  parseIPv4Packet(packet, 0, packet.length, columns, 0);

  expect(columns.sourceAddress[0]).toBe(0xc0000201);
  expect(columns.destinationAddress[0]).toBe(0xc6336402);
  expect(columns.protocol[0]).toBe(IP_PROTOCOL_TCP);
  expect(columns.ttl[0]).toBe(64);
  expect(columns.identification[0]).toBe(0x1234);
  expect(columns.headerLength[0]).toBe(20);
  expect(columns.totalLength[0]).toBe(22);
  expect(columns.payloadOffset[0]).toBe(20);
  expect(columns.payloadLength[0]).toBe(2);
  expect(columns.headerChecksum[0]).not.toBe(0);
});

test("IPv4 parser supports options and ignores Ethernet padding after total length", () => {
  const columns = createIPv4Columns(1);
  const packet = ipv4Packet({
    protocol: IP_PROTOCOL_UDP,
    options: [1, 1, 1, 1],
    payload: [0, 1, 2, 3],
  });
  const padded = new Uint8Array(packet.length + 18);
  padded.set(packet);

  parseIPv4Packet(padded, 0, padded.length, columns, 0);

  expect(columns.headerLength[0]).toBe(24);
  expect(columns.totalLength[0]).toBe(28);
  expect(columns.payloadOffset[0]).toBe(24);
  expect(columns.payloadLength[0]).toBe(4);
  expect(columns.protocol[0]).toBe(IP_PROTOCOL_UDP);
});

test("IPv4 parser retains fragmentation flags and offset for reassembly", () => {
  const columns = createIPv4Columns(1);
  const packet = ipv4Packet({ flagsAndOffset: 0x2003 });

  parseIPv4Packet(packet, 0, packet.length, columns, 0);

  expect(columns.flags[0]).toBe(1);
  expect(columns.fragmentOffset[0]).toBe(3);
});

test("IPv4 parser rejects bad version, header length, total length, and checksum", () => {
  const columns = createIPv4Columns(1);
  const packet = ipv4Packet();

  const wrongVersion = packet.slice();
  wrongVersion[0] = 0x60;
  expect(() => parseIPv4Packet(wrongVersion, 0, wrongVersion.length, columns, 0)).toThrow("not IPv4");

  const wrongHeaderLength = packet.slice();
  wrongHeaderLength[0] = 0x44;
  expect(() => parseIPv4Packet(wrongHeaderLength, 0, wrongHeaderLength.length, columns, 0)).toThrow(RangeError);

  const wrongTotalLength = packet.slice();
  wrongTotalLength[2] = 0;
  wrongTotalLength[3] = 19;
  expect(() => parseIPv4Packet(wrongTotalLength, 0, wrongTotalLength.length, columns, 0)).toThrow(RangeError);

  const wrongChecksum = packet.slice();
  wrongChecksum[8] ^= 1;
  expect(() => parseIPv4Packet(wrongChecksum, 0, wrongChecksum.length, columns, 0)).toThrow("checksum is invalid");
});

test("IPv4 parser rejects truncated inputs and invalid SoA rows without mutation", () => {
  const columns = createIPv4Columns(1);
  columns.sourceAddress[0] = 0x01020304;
  const packet = ipv4Packet();

  expect(() => parseIPv4Packet(packet, 0, 19, columns, 0)).toThrow(RangeError);
  expect(() => parseIPv4Packet(packet, -1, packet.length, columns, 0)).toThrow(RangeError);
  expect(() => parseIPv4Packet(packet, 0, packet.length, columns, 1)).toThrow(RangeError);
  expect(columns.sourceAddress[0]).toBe(0x01020304);
});

test("IPv4 checksum validates a completed header", () => {
  const packet = ipv4Packet();
  expect(ipv4Checksum(packet, 0, 20)).toBe(0);
});
