import { expect, test } from "bun:test";
import {
  createPacketBatch,
  createTCPServerNetwork,
  pollTCPServerNetwork,
  TCP_FLAG_SYN,
  ipv4Checksum,
  tcpChecksum,
} from "../../node_modules/net";

const LOCAL_IP = 0xc000020a;
const REMOTE_IP = 0xc000020b;
const LOCAL_MAC = [0x02, 0x00, 0x00, 0x00, 0x00, 0x0a];
const REMOTE_MAC = [0x02, 0x00, 0x00, 0x00, 0x00, 0x0b];

function packet(flags: number, sequence: number, acknowledgment = 0): Uint8Array {
  const bytes = new Uint8Array(14 + 20 + 20);
  bytes.set(REMOTE_MAC, 0);
  bytes.set(LOCAL_MAC, 6);
  bytes[12] = 0x08;
  bytes[13] = 0x00;
  const ip = 14;
  bytes[ip] = 0x45;
  bytes[ip + 2] = 0;
  bytes[ip + 3] = 40;
  bytes[ip + 6] = 0x40;
  bytes[ip + 8] = 64;
  bytes[ip + 9] = 6;
  bytes[ip + 12] = (REMOTE_IP >>> 24) & 0xff;
  bytes[ip + 13] = (REMOTE_IP >>> 16) & 0xff;
  bytes[ip + 14] = (REMOTE_IP >>> 8) & 0xff;
  bytes[ip + 15] = REMOTE_IP & 0xff;
  bytes[ip + 16] = (LOCAL_IP >>> 24) & 0xff;
  bytes[ip + 17] = (LOCAL_IP >>> 16) & 0xff;
  bytes[ip + 18] = (LOCAL_IP >>> 8) & 0xff;
  bytes[ip + 19] = LOCAL_IP & 0xff;

  const tcp = ip + 20;
  bytes[tcp] = 0xc0;
  bytes[tcp + 1] = 0x00;
  bytes[tcp + 2] = 0x1f;
  bytes[tcp + 3] = 0x90;
  bytes[tcp + 4] = (sequence >>> 24) & 0xff;
  bytes[tcp + 5] = (sequence >>> 16) & 0xff;
  bytes[tcp + 6] = (sequence >>> 8) & 0xff;
  bytes[tcp + 7] = sequence & 0xff;
  bytes[tcp + 8] = (acknowledgment >>> 24) & 0xff;
  bytes[tcp + 9] = (acknowledgment >>> 16) & 0xff;
  bytes[tcp + 10] = (acknowledgment >>> 8) & 0xff;
  bytes[tcp + 11] = acknowledgment & 0xff;
  bytes[tcp + 12] = 0x50;
  bytes[tcp + 13] = flags;
  bytes[tcp + 14] = 0x20;
  bytes[tcp + 15] = 0x00;
  const tcpSum = tcpChecksum(bytes, tcp, 20, REMOTE_IP, LOCAL_IP);
  bytes[tcp + 16] = (tcpSum >>> 8) & 0xff;
  bytes[tcp + 17] = tcpSum & 0xff;
  const ipSum = ipv4Checksum(bytes, ip, 20);
  bytes[ip + 10] = (ipSum >>> 8) & 0xff;
  bytes[ip + 11] = ipSum & 0xff;
  return bytes;
}

function setup() {
  const rx = createPacketBatch(4, 1514);
  const tx = createPacketBatch(8, 1514);
  const network = createTCPServerNetwork(
    rx, tx, 8,
    {
      localAddress: LOCAL_IP,
      macHigh: 0x0200,
      macLow: 0x0000000a,
      mtu: 1500,
      ttl: 64,
      mss: 1460,
      nextIdentification: 1,
    },
    {
      localAddress: LOCAL_IP,
      localPort: 8080,
      receiveWindow: 8192,
      initialSequence: 5000,
    },
  );
  const sent: Uint8Array[] = [];
  let supplied = false;
  const backend = {
    receive(batch: typeof rx, maxPackets: number) {
      if (supplied || maxPackets === 0) {
        batch.count = 0;
        return 0;
      }
      const bytes = packet(TCP_FLAG_SYN, 100);
      batch.data.set(bytes, batch.offsets[0]);
      batch.bufferIds[0] = 12;
      batch.lengths[0] = bytes.length;
      batch.count = 1;
      supplied = true;
      return 1;
    },
    transmit(batch: typeof tx) {
      for (let index = 0; index < batch.count; index++)
        sent.push(batch.data.slice(batch.offsets[index], batch.offsets[index] + batch.lengths[index]));
      return batch.count;
    },
    release(_batch: typeof rx, _first: number, _count: number) {},
    close() {},
  };
  return { network, backend, sent };
}

test("network poll receives SYN, learns neighbor, and transmits SYN-ACK", () => {
  const s = setup();
  const result = pollTCPServerNetwork(s.network, s.backend, 10);
  expect(result.receivedPackets).toBe(1);
  expect(result.malformedPackets).toBe(0);
  expect(result.serializedPackets).toBe(1);
  expect(result.transmittedPackets).toBe(1);
  expect(s.network.connections.state[0]).toBe(1);
  expect(s.network.neighbors.valid[0]).toBe(1);
  expect(s.sent.length).toBe(1);
  expect(s.sent[0][12]).toBe(0x08);
  expect(s.sent[0][13]).toBe(0x00);
  expect(s.network.receiveBatch.count).toBe(0);
  expect(s.network.transmitBatch.count).toBe(0);
});

test("network poll invokes the application callback before releasing receive bytes", () => {
  const s = setup();
  let callbackCount = 0;
  const result = pollTCPServerNetwork(
    s.network, s.backend, 10, 4,
    (events, bytes, connections) => {
      callbackCount++;
      expect(events.count).toBe(0);
      expect(bytes.length).toBeGreaterThan(0);
      expect(connections.state[0]).toBe(1);
    },
  );
  expect(callbackCount).toBe(1);
  expect(result.receivedPackets).toBe(1);
});
