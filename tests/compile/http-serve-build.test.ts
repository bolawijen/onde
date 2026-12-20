import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("Onde builds and runs http.serve with the SoA packet backend contract", async () => {
  const source = `
    import { serve } from "http";
    import { createPacketBatch, createTCPServerNetwork } from "net";

    const receiveBatch = createPacketBatch(2, 1514);
    const transmitBatch = createPacketBatch(4, 1514);
    const network = createTCPServerNetwork(
      receiveBatch,
      transmitBatch,
      4,
      {
        localAddress: 0xc000020a,
        macHigh: 0x0200,
        macLow: 10,
        mtu: 1500,
        ttl: 64,
        mss: 1460,
        nextIdentification: 1,
      },
      {
        localAddress: 0xc000020a,
        localPort: 8080,
        receiveWindow: 8192,
        initialSequence: 5000,
      },
    );

    const backend = {
      receive(batch, maxPackets) {
        batch.count = 0;
        return 0;
      },
      transmit(batch) { return 0; },
      release(batch, first, count) {},
      close() {},
    };

    const server = serve({
      network,
      backend,
      clock: () => 0,
      maxPolls: 0,
      fetch(request) {
        return { status: 200, body: "hello", close: true };
      },
    });
    console.log(server.pollCount);
  `;

  const result = await compileAndRun(source);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("0\\n");
  expect(result.stderr).toBe("");
});
