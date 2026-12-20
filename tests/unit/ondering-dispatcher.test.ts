import { expect, test } from "bun:test";
import {
  OndeRing,
  OndeRingDispatcher,
  OndeFileDescriptorTable,
  ONDERING_OPERATION_READ,
  ONDERING_OPERATION_WRITE,
} from "../../node_modules/io/ondering";

test("OndeRing dispatcher runs filesystem reads and writes", async () => {
  const ring = OndeRing.create();
  const files = new OndeFileDescriptorTable();
  const dispatcher = new OndeRingDispatcher(ring, files);
  const storage = new Uint8Array([10, 20, 30, 40]);

  files.register(2, {
    read(_fd, offset, destination) {
      const count = Math.min(destination.length, storage.length - offset);
      destination.set(storage.subarray(offset, offset + count));
      return count;
    },
    write(_fd, offset, source) {
      const count = Math.min(source.length, storage.length - offset);
      storage.set(source.subarray(0, count), offset);
      return count;
    },
  });

  expect(ring.submit({
    id: 1,
    operation: ONDERING_OPERATION_READ,
    fdSlot: 2,
    fileOffset: 1,
    bufferOffset: 32,
    length: 2,
  })).toBe(true);
  expect(ring.submit({
    id: 2,
    operation: ONDERING_OPERATION_WRITE,
    fdSlot: 2,
    fileOffset: 0,
    bufferOffset: 64,
    length: 2,
  })).toBe(true);
  ring.writeData(64, new Uint8Array([90, 91]));

  expect(await dispatcher.dispatchAvailable()).toBe(2);
  expect([...ring.readData(32, 2)]).toEqual([20, 30]);
  expect(storage[0]).toBe(90);
  expect(storage[1]).toBe(91);
  expect(ring.takeCompletion()).toEqual({ id: 1, result: 2, error: 0 });
  expect(ring.takeCompletion()).toEqual({ id: 2, result: 2, error: 0 });
});

test("OndeRing dispatcher completes requests for unregistered descriptors", async () => {
  const ring = OndeRing.create();
  const dispatcher = new OndeRingDispatcher(ring, new OndeFileDescriptorTable());
  ring.submit({
    id: 9,
    operation: ONDERING_OPERATION_READ,
    fdSlot: 4,
    fileOffset: 0,
    bufferOffset: 0,
    length: 8,
  });

  expect(await dispatcher.dispatchAvailable()).toBe(1);
  expect(ring.takeCompletion()).toEqual({ id: 9, result: -1, error: 9 });
});
