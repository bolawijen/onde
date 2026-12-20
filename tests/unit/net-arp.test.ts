import { expect, test } from "bun:test";
import {
  ARP_OPERATION_REPLY,
  ARP_OPERATION_REQUEST,
  createARPColumns,
  parseARPFrame,
  serializeARPReply,
  createPacketBatch,
} from "../../node_modules/net";

const LOCAL_IP = 0xc000020a;
const REMOTE_IP = 0xc000020b;
const LOCAL_MAC_HIGH = 0x0200;
const LOCAL_MAC_LOW = 0x0000000a;
const REMOTE_MAC_HIGH = 0x0200;
const REMOTE_MAC_LOW = 0x0000000b;

function arpRequest(): Uint8Array {
  const bytes = new Uint8Array(60);
  bytes.fill(0xff, 0, 6);
  bytes[6] = 0x02;
  bytes[11] = 0x0b;
  bytes[12] = 0x08;
  bytes[13] = 0x06;
  const arp = 14;
  bytes[arp + 1] = 1;
  bytes[arp + 2] = 0x08;
  bytes[arp + 3] = 0x00;
  bytes[arp + 4] = 6;
  bytes[arp + 5] = 4;
  bytes[arp + 7] = ARP_OPERATION_REQUEST;
  bytes[arp + 8] = 0x02;
  bytes[arp + 12] = 0x0b;
  bytes[arp + 14] = (REMOTE_IP >>> 24) & 0xff;
  bytes[arp + 15] = (REMOTE_IP >>> 16) & 0xff;
  bytes[arp + 16] = (REMOTE_IP >>> 8) & 0xff;
  bytes[arp + 17] = REMOTE_IP & 0xff;
  bytes[arp + 24] = (LOCAL_IP >>> 24) & 0xff;
  bytes[arp + 25] = (LOCAL_IP >>> 16) & 0xff;
  bytes[arp + 26] = (LOCAL_IP >>> 8) & 0xff;
  bytes[arp + 27] = LOCAL_IP & 0xff;
  return bytes;
}

test("ARP parser stores request addresses and MACs in SoA columns", () => {
  const columns = createARPColumns(1);
  const request = arpRequest();
  parseARPFrame(request, 0, request.length, columns, 0);

  expect(columns.operation[0]).toBe(ARP_OPERATION_REQUEST);
  expect(columns.senderAddress[0]).toBe(REMOTE_IP);
  expect(columns.senderMacHigh[0]).toBe(REMOTE_MAC_HIGH);
  expect(columns.senderMacLow[0]).toBe(REMOTE_MAC_LOW);
  expect(columns.targetAddress[0]).toBe(LOCAL_IP);
});

test("ARP reply serializer answers only requests for the local IPv4 address", () => {
  const columns = createARPColumns(1);
  const request = arpRequest();
  parseARPFrame(request, 0, request.length, columns, 0);
  const output = createPacketBatch(1, 64);
  const config = {
    localAddress: LOCAL_IP,
    macHigh: LOCAL_MAC_HIGH,
    macLow: LOCAL_MAC_LOW,
    mtu: 1500,
    ttl: 64,
    mss: 1460,
    nextIdentification: 1,
  };

  expect(serializeARPReply(columns, 0, config, output)).toBe(true);
  expect(output.count).toBe(1);
  expect(output.lengths[0]).toBe(60);
  expect(output.data[12]).toBe(0x08);
  expect(output.data[13]).toBe(0x06);
  expect(output.data[14 + 7]).toBe(ARP_OPERATION_REPLY);
  expect(output.data[14 + 8]).toBe(LOCAL_MAC_HIGH >>> 8);
  expect(output.data[14 + 9]).toBe(LOCAL_MAC_HIGH & 0xff);
  expect(serializeARPReply(columns, 0, { ...config, localAddress: 0xc000020c }, output))
    .toBe(false);
});

test("ARP parser rejects unsupported payload formats without partially updating a row", () => {
  const columns = createARPColumns(1);
  columns.senderAddress[0] = 0x01020304;
  const bytes = arpRequest();
  bytes[14 + 4] = 4;

  expect(() => parseARPFrame(bytes, 0, bytes.length, columns, 0)).toThrow(TypeError);
  expect(columns.senderAddress[0]).toBe(0x01020304);
});
