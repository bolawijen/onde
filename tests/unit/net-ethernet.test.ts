import { expect, test } from "bun:test";
import {
  ETHERNET_HEADER_LENGTH,
  ETHER_TYPE_IPV4,
  ETHER_TYPE_VLAN,
  createEthernetColumns,
  parseEthernetFrame,
} from "../../node_modules/net";

function frame(
  destination: number[],
  source: number[],
  etherType: number,
  payload: number[] = [],
): Uint8Array {
  return Uint8Array.from([
    ...destination,
    ...source,
    (etherType >>> 8) & 0xff,
    etherType & 0xff,
    ...payload,
  ]);
}

test("Ethernet II parser stores MAC addresses and EtherType in SoA columns", () => {
  const columns = createEthernetColumns(1);
  const packet = frame(
    [0xde, 0xad, 0xbe, 0xef, 0x00, 0x01],
    [0x02, 0x00, 0x5e, 0x10, 0x00, 0x01],
    ETHER_TYPE_IPV4,
    [0x45, 0x00],
  );

  parseEthernetFrame(packet, columns, 0);

  expect(columns.destinationMacHigh[0]).toBe(0xdead);
  expect(columns.destinationMacLow[0]).toBe(0xbeef0001);
  expect(columns.sourceMacHigh[0]).toBe(0x0200);
  expect(columns.sourceMacLow[0]).toBe(0x5e100001);
  expect(columns.etherType[0]).toBe(0x0800);
  expect(columns.frameLength[0]).toBe(16);
});

test("Ethernet parser keeps packet metadata in separate columns across rows", () => {
  const columns = createEthernetColumns(2);
  parseEthernetFrame(frame(
    [0, 1, 2, 3, 4, 5], [6, 7, 8, 9, 10, 11], ETHER_TYPE_IPV4,
  ), columns, 0);
  parseEthernetFrame(frame(
    [12, 13, 14, 15, 16, 17], [18, 19, 20, 21, 22, 23], ETHER_TYPE_VLAN,
    [0, 1, 0x86, 0xdd],
  ), columns, 1);

  expect(columns.destinationMacHigh[0]).toBe(0x0001);
  expect(columns.destinationMacLow[0]).toBe(0x02030405);
  expect(columns.destinationMacHigh[1]).toBe(0x0c0d);
  expect(columns.destinationMacLow[1]).toBe(0x0e0f1011);
  expect(columns.etherType[0]).toBe(ETHER_TYPE_IPV4);
  expect(columns.etherType[1]).toBe(ETHER_TYPE_VLAN);
  expect(columns.frameLength[1]).toBe(18);
});

test("Ethernet parser rejects a truncated header without mutating the target row", () => {
  const columns = createEthernetColumns(1);
  columns.destinationMacHigh[0] = 0x1234;
  columns.destinationMacLow[0] = 0x56789abc;
  columns.etherType[0] = 0x0806;
  columns.frameLength[0] = 60;

  expect(() => parseEthernetFrame(new Uint8Array(ETHERNET_HEADER_LENGTH - 1), columns, 0))
    .toThrow(RangeError);
  expect(columns.destinationMacHigh[0]).toBe(0x1234);
  expect(columns.destinationMacLow[0]).toBe(0x56789abc);
  expect(columns.etherType[0]).toBe(0x0806);
  expect(columns.frameLength[0]).toBe(60);
});

test("Ethernet parser validates the SoA row and equal column capacities", () => {
  const columns = createEthernetColumns(1);
  const packet = frame([0, 0, 0, 0, 0, 1], [0, 0, 0, 0, 0, 2], ETHER_TYPE_IPV4);

  expect(() => parseEthernetFrame(packet, columns, -1)).toThrow(RangeError);
  expect(() => parseEthernetFrame(packet, columns, 1)).toThrow(RangeError);

  const invalid = {
    ...columns,
    frameLength: new Uint32Array(2),
  };
  expect(() => parseEthernetFrame(packet, invalid, 0)).toThrow(RangeError);
  expect(() => createEthernetColumns(-1)).toThrow(RangeError);
  expect(() => createEthernetColumns(1.5)).toThrow(RangeError);
});
