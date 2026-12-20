import { expect, test } from "bun:test";
import {
  OndeRing,
  ONDERING_OPERATION_READ,
  ONDERING_OPERATION_WRITE,
} from "../../node_modules/io/ondering";

test("OndeRing publishes a request and receives its completion", () => {
  const ring = OndeRing.create();
  expect(ring.submit({
    id: 0x1_0000_0002,
    operation: ONDERING_OPERATION_READ,
    fdSlot: 3,
    fileOffset: 0x2_0000_0004,
    bufferOffset: 128,
    length: 32,
  })).toBe(true);

  const request = ring.takeSubmission();
  expect(request).toEqual({
    id: 0x1_0000_0002,
    operation: ONDERING_OPERATION_READ,
    fdSlot: 3,
    fileOffset: 0x2_0000_0004,
    bufferOffset: 128,
    length: 32,
  });
  expect(ring.complete({ id: request!.id, result: 32, error: 0 })).toBe(true);
  expect(ring.takeCompletion()).toEqual({
    id: 0x1_0000_0002,
    result: 32,
    error: 0,
  });
});

test("OndeRing enforces queue capacity and reuses released slots", () => {
  const ring = OndeRing.create();
  for (let id = 0; id < ring.capacity; id++) {
    expect(ring.submit({
      id,
      operation: ONDERING_OPERATION_WRITE,
      fdSlot: 0,
      fileOffset: id,
      bufferOffset: 0,
      length: 0,
    })).toBe(true);
  }
  expect(ring.submit({
    id: ring.capacity,
    operation: ONDERING_OPERATION_WRITE,
    fdSlot: 0,
    fileOffset: 0,
    bufferOffset: 0,
    length: 0,
  })).toBe(false);

  expect(ring.takeSubmission()?.id).toBe(0);
  expect(ring.submit({
    id: ring.capacity,
    operation: ONDERING_OPERATION_WRITE,
    fdSlot: 0,
    fileOffset: 0,
    bufferOffset: 0,
    length: 0,
  })).toBe(true);
});

test("OndeRing validates shared data ranges and attached ABI", () => {
  const ring = OndeRing.create();
  expect(() => ring.writeData(ring.data.byteLength, new Uint8Array([1])))
    .toThrow(RangeError);
  expect(() => OndeRing.attach(new SharedArrayBuffer(64)))
    .toThrow(RangeError);
});

test("OndeRing copies data through the shared payload region", () => {
  const ring = OndeRing.create();
  ring.writeData(16, new Uint8Array([1, 2, 3, 4]));
  expect([...ring.readData(16, 4)]).toEqual([1, 2, 3, 4]);
});
