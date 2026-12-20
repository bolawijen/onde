import { expect, test } from "bun:test";
import { createAFXDPServer } from "../../node_modules/net/af-xdp";
import { createDPDKServer } from "../../node_modules/net/dpdk";
import { createPacketBatch } from "../../node_modules/net";

const interfaceConfig = {
  localAddress: 0xc000020a,
  macHigh: 0x0200,
  macLow: 0x0000000a,
  mtu: 1500,
  ttl: 64,
  mss: 1460,
  nextIdentification: 1,
};
const listenerConfig = {
  localAddress: 0xc000020a,
  localPort: 8080,
  receiveWindow: 8192,
  initialSequence: 5000,
};

function sessions() {
  const receiveBatch = createPacketBatch(4, 1514);
  const transmitBatch = createPacketBatch(8, 1514);
  const dpdk = {
    receiveBatch, transmitBatch,
    rxBurst(max: number) { receiveBatch.count = 0; return 0; },
    txBurst() { return 0; },
    release() {},
    close() {},
  };
  const xdp = {
    receiveBatch, transmitBatch,
    consumeRX(max: number) { receiveBatch.count = 0; return 0; },
    submitTX() { return 0; },
    recycle() {},
    close() {},
  };
  return { receiveBatch, transmitBatch, dpdk, xdp };
}

test("DPDK server factory binds the shared SoA batches to the TCP network", () => {
  const s = sessions();
  const result = createDPDKServer(s.dpdk, 16, interfaceConfig, listenerConfig);
  expect(result.network.receiveBatch).toBe(s.receiveBatch);
  expect(result.network.transmitBatch).toBe(s.transmitBatch);
  expect(result.network.connections.capacity).toBe(16);
  expect(result.backend.receive(s.receiveBatch, 4)).toBe(0);
});

test("AF_XDP server factory binds the shared UMEM batches to the TCP network", () => {
  const s = sessions();
  const result = createAFXDPServer(s.xdp, 16, interfaceConfig, listenerConfig);
  expect(result.network.receiveBatch).toBe(s.receiveBatch);
  expect(result.network.transmitBatch).toBe(s.transmitBatch);
  expect(result.network.connections.capacity).toBe(16);
  expect(result.backend.receive(s.receiveBatch, 4)).toBe(0);
});
