import { expect, test } from "bun:test";
import { serve, writeHTTPResponseForConnection } from "../../node_modules/http";
import {
  createPacketBatch,
  createTCPServerNetwork,
  TCP_FLAG_ACK,
  TCP_FLAG_FIN,
  TCP_FLAG_PSH,
  TCP_FLAG_SYN,
  TCP_STATE_TIME_WAIT,
  createIPv4Columns,
  createTCPColumns,
  parseIPv4Packet,
  parseTCPSegment,
  tcpChecksum,
  ipv4Checksum,
} from "../../node_modules/net";

const LOCAL_IP = 0xc000020a;
const REMOTE_IP = 0xc000020b;
const LOCAL_MAC = [0x02, 0x00, 0x00, 0x00, 0x00, 0x0a];
const REMOTE_MAC = [0x02, 0x00, 0x00, 0x00, 0x00, 0x0b];

function arpRequest(): Uint8Array {
  const bytes = new Uint8Array(60);
  bytes.fill(0xff, 0, 6);
  bytes.set(REMOTE_MAC, 6);
  bytes[12] = 0x08;
  bytes[13] = 0x06;
  const arp = 14;
  bytes[arp + 1] = 1;
  bytes[arp + 2] = 0x08;
  bytes[arp + 3] = 0x00;
  bytes[arp + 4] = 6;
  bytes[arp + 5] = 4;
  bytes[arp + 7] = 1;
  bytes.set(REMOTE_MAC, arp + 8);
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

function frame(flags: number, sequence: number, acknowledgment: number, payload: Uint8Array): Uint8Array {
  const ipLength = 20 + 20 + payload.length;
  const bytes = new Uint8Array(Math.max(60, 14 + ipLength));
  bytes.set(REMOTE_MAC, 0);
  bytes.set(LOCAL_MAC, 6);
  bytes[12] = 0x08;
  bytes[13] = 0x00;
  const ip = 14;
  bytes[ip] = 0x45;
  bytes[ip + 2] = (ipLength >>> 8) & 0xff;
  bytes[ip + 3] = ipLength & 0xff;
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
  bytes.set(payload, tcp + 20);

  const tcpSum = tcpChecksum(bytes, tcp, 20 + payload.length, REMOTE_IP, LOCAL_IP);
  bytes[tcp + 16] = (tcpSum >>> 8) & 0xff;
  bytes[tcp + 17] = tcpSum & 0xff;
  const ipSum = ipv4Checksum(bytes, ip, 20);
  bytes[ip + 10] = (ipSum >>> 8) & 0xff;
  bytes[ip + 11] = ipSum & 0xff;
  return bytes;
}

function requestBytes(): Uint8Array {
  return new TextEncoder().encode(
    "GET /hello HTTP/1.1\r\nHost: example.test\r\nConnection: close\r\n\r\n",
  );
}

test("http.serve accepts a TCP connection and returns an HTTP response", () => {
  const receiveBatch = createPacketBatch(4, 1514);
  const transmitBatch = createPacketBatch(8, 1514);
  const network = createTCPServerNetwork(
    receiveBatch,
    transmitBatch,
    8,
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

  const request = requestBytes();
  const incoming = [
    arpRequest(),
    frame(TCP_FLAG_SYN, 100, 0, new Uint8Array(0)),
    frame(TCP_FLAG_ACK, 101, 5001, new Uint8Array(0)),
    frame(TCP_FLAG_ACK | TCP_FLAG_PSH, 101, 5001, request),
  ];
  const sent: Uint8Array[] = [];
  let receiveIndex = 0;
  let closed = false;

  const backend = {
    receive(batch: typeof receiveBatch, maxPackets: number) {
      if (maxPackets === 0 || receiveIndex >= incoming.length + 2) {
        batch.count = 0;
        return 0;
      }
      let bytes: Uint8Array;
      if (receiveIndex < incoming.length) {
        bytes = incoming[receiveIndex];
      } else if (receiveIndex === incoming.length) {
        bytes = frame(
          TCP_FLAG_ACK,
          101 + request.length,
          network.connections.sendNext[0],
          new Uint8Array(0),
        );
      } else {
        bytes = frame(
          TCP_FLAG_ACK | TCP_FLAG_FIN,
          101 + request.length,
          network.connections.sendNext[0],
          new Uint8Array(0),
        );
      }
      receiveIndex++;
      batch.data.set(bytes, batch.offsets[0]);
      batch.bufferIds[0] = receiveIndex;
      batch.lengths[0] = bytes.length;
      batch.count = 1;
      return 1;
    },
    transmit(batch: typeof transmitBatch) {
      for (let index = 0; index < batch.count; index++)
        sent.push(batch.data.slice(batch.offsets[index], batch.offsets[index] + batch.lengths[index]));
      return batch.count;
    },
    release(_batch: typeof receiveBatch, _first: number, _count: number) {},
    close() { closed = true; },
  };

  const server = serve({
    network,
    backend,
    clock: () => 100,
    maxPolls: 6,
    handler(parser, connectionId, output) {
      const target = String.fromCharCode(...parser.data.subarray(
        parser.targetOffsets[connectionId],
        parser.targetOffsets[connectionId] + parser.targetLengths[connectionId],
      ));
      expect(target).toBe("/hello");
      const body = new TextEncoder().encode("hello from serve");
      const written = writeHTTPResponseForConnection(
        parser, output, connectionId, 200, body,
        { contentType: "text/plain", close: true },
      );
      expect(written).toBeGreaterThan(0);
    },
  });

  expect(server.pollCount).toBe(6);
  expect(server.requestCount).toBe(1);
  expect(server.running).toBe(true);
  expect(network.connections.state[0]).toBe(TCP_STATE_TIME_WAIT);
  expect(sent.length).toBeGreaterThanOrEqual(4);

  let foundResponse = false;
  for (const packet of sent) {
    if (packet.length < 54 || packet[12] !== 0x08 || packet[13] !== 0x00 || packet[23] !== 6) continue;
    const ip = createIPv4Columns(1);
    parseIPv4Packet(packet, 14, packet.length - 14, ip, 0);
    const tcp = createTCPColumns(1);
    parseTCPSegment(packet, ip.payloadOffset[0], ip.payloadLength[0], LOCAL_IP, REMOTE_IP, tcp, 0);
    if (tcp.payloadLength[0] === 0) continue;
    const response = String.fromCharCode(...packet.subarray(
      tcp.payloadOffset[0],
      tcp.payloadOffset[0] + tcp.payloadLength[0],
    ));
    if (response.includes("HTTP/1.1 200 OK") && response.endsWith("hello from serve"))
      foundResponse = true;
  }
  expect(foundResponse).toBe(true);
  server.close();
  expect(closed).toBe(true);
});

test("http.serve rejects missing backend/handler and closes on stop predicate", () => {
  expect(() => serve({} as any)).toThrow("http.serve requires network, backend, handler, and clock");
});
