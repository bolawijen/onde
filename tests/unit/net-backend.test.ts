import { expect, test } from "bun:test";
import {
  createAFXDPBackend,
  type AFXDPSocketSession,
} from "../../node_modules/net/af-xdp";
import {
  createDPDKBackend,
  type DPDKPortSession,
} from "../../node_modules/net/dpdk";
import { createPacketBatch } from "../../node_modules/net";

function fakeSession(kind: "dpdk" | "afxdp") {
  const receiveBatch = createPacketBatch(4, 2048);
  const transmitBatch = createPacketBatch(4, 2048);
  const released: Array<[number, number]> = [];
  let closed = false;
  let nextReceive = 0;

  const session = {
    receiveBatch,
    transmitBatch,
    rxBurst(maxPackets: number) {
      const count = Math.min(maxPackets, 2);
      receiveBatch.count = count;
      for (let index = 0; index < count; index++) {
        receiveBatch.bufferIds[index] = 100 + nextReceive++;
        receiveBatch.lengths[index] = 60;
      }
      return count;
    },
    txBurst() {
      return Math.min(1, transmitBatch.count);
    },
    consumeRX(maxPackets: number) {
      const count = Math.min(maxPackets, 2);
      receiveBatch.count = count;
      for (let index = 0; index < count; index++) {
        receiveBatch.bufferIds[index] = 200 + nextReceive++;
        receiveBatch.lengths[index] = 60;
      }
      return count;
    },
    submitTX() {
      return Math.min(1, transmitBatch.count);
    },
    release(_batch: typeof receiveBatch, first: number, count: number) {
      released.push([first, count]);
    },
    recycle(_batch: typeof receiveBatch, first: number, count: number) {
      released.push([first, count]);
    },
    close() { closed = true; },
  };

  return { session, released, isClosed: () => closed };
}

test("DPDK adapter forwards RX/TX and releases mbuf ranges without copying", () => {
  const fake = fakeSession("dpdk");
  const backend = createDPDKBackend(fake.session as DPDKPortSession);

  expect(backend.receive(fake.session.receiveBatch, 4)).toBe(2);
  expect(fake.session.receiveBatch.bufferIds[0]).toBe(100);
  fake.session.transmitBatch.count = 3;
  expect(backend.transmit(fake.session.transmitBatch)).toBe(1);
  backend.release(fake.session.receiveBatch, 0, 2);
  expect(fake.released).toEqual([[0, 2]]);
  backend.close();
  expect(fake.isClosed()).toBe(true);
});

test("AF_XDP adapter forwards ring operations over the UMEM batches", () => {
  const fake = fakeSession("afxdp");
  const backend = createAFXDPBackend(fake.session as AFXDPSocketSession);

  expect(backend.receive(fake.session.receiveBatch, 4)).toBe(2);
  expect(fake.session.receiveBatch.bufferIds[0]).toBe(200);
  fake.session.transmitBatch.count = 2;
  expect(backend.transmit(fake.session.transmitBatch)).toBe(1);
  backend.release(fake.session.transmitBatch, 1, 1);
  expect(fake.released).toEqual([[1, 1]]);
  backend.close();
  expect(fake.isClosed()).toBe(true);
});

test("packet backend adapters reject foreign batches and invalid counts", () => {
  const dpdk = fakeSession("dpdk");
  const backend = createDPDKBackend(dpdk.session as DPDKPortSession);
  const foreign = createPacketBatch(4, 2048);
  expect(() => backend.receive(foreign, 4)).toThrow("does not belong");
  expect(() => backend.receive(dpdk.session.receiveBatch, 5)).toThrow(RangeError);

  const afxdp = fakeSession("afxdp");
  const xdp = createAFXDPBackend(afxdp.session as AFXDPSocketSession);
  expect(() => xdp.transmit(foreign)).toThrow("does not belong");
  expect(() => xdp.release(afxdp.session.receiveBatch, 3, 2)).toThrow(RangeError);
});
