import { expect, test } from "bun:test";
import {
  createPacketBatch,
  resetPacketBatch,
  setPacketRange,
  validatePacketBatch,
} from "../../node_modules/net";

test("packet batches allocate SoA descriptor columns and fixed packet slots", () => {
  const batch = createPacketBatch(3, 2048);

  expect(batch.capacity).toBe(3);
  expect(batch.slotSize).toBe(2048);
  expect(batch.count).toBe(0);
  expect(batch.data.length).toBe(6144);
  expect(batch.bufferIds).toBeInstanceOf(Uint32Array);
  expect(batch.offsets).toBeInstanceOf(Uint32Array);
  expect(batch.lengths).toBeInstanceOf(Uint32Array);
  expect(Array.from(batch.offsets)).toEqual([0, 2048, 4096]);
  expect(Array.from(batch.bufferIds)).toEqual([0, 1, 2]);
});

test("packet batches append received packet descriptors without packet objects", () => {
  const batch = createPacketBatch(2, 64);
  setPacketRange(batch, 0, 71, 0, 60);
  setPacketRange(batch, 1, 95, 64, 42);

  validatePacketBatch(batch);
  expect(batch.count).toBe(2);
  expect(Array.from(batch.bufferIds.subarray(0, batch.count))).toEqual([71, 95]);
  expect(Array.from(batch.offsets.subarray(0, batch.count))).toEqual([0, 64]);
  expect(Array.from(batch.lengths.subarray(0, batch.count))).toEqual([60, 42]);
});

test("packet batches reject ranges outside the shared packet memory", () => {
  const batch = createPacketBatch(1, 64);

  expect(() => setPacketRange(batch, 0, 1, 60, 8)).toThrow(RangeError);
  expect(batch.count).toBe(0);
  expect(batch.bufferIds[0]).toBe(0);
  expect(batch.offsets[0]).toBe(0);
  expect(batch.lengths[0]).toBe(0);
});

test("packet batches reject slot overflow and non-contiguous row insertion", () => {
  const batch = createPacketBatch(2, 64);

  expect(() => setPacketRange(batch, 0, 1, 0, 65)).toThrow(RangeError);
  expect(() => setPacketRange(batch, 1, 2, 64, 12)).toThrow(RangeError);
  expect(batch.count).toBe(0);
  expect(batch.bufferIds[0]).toBe(0);
  expect(batch.lengths[0]).toBe(0);
});

test("packet batch validation detects corrupted descriptor columns", () => {
  const batch = createPacketBatch(2, 64);
  setPacketRange(batch, 0, 5, 0, 10);
  batch.lengths[0] = 65;
  expect(() => validatePacketBatch(batch)).toThrow(RangeError);

  batch.lengths[0] = 10;
  batch.count = 3;
  expect(() => validatePacketBatch(batch)).toThrow(RangeError);
});

test("packet batch reset clears the active row count without reallocating columns", () => {
  const batch = createPacketBatch(2, 128);
  setPacketRange(batch, 0, 10, 0, 80);
  const data = batch.data;
  const offsets = batch.offsets;
  const lengths = batch.lengths;

  resetPacketBatch(batch);

  expect(batch.count).toBe(0);
  expect(batch.data).toBe(data);
  expect(batch.offsets).toBe(offsets);
  expect(batch.lengths).toBe(lengths);
});

test("packet batch creation rejects unsafe capacities and byte offsets", () => {
  expect(() => createPacketBatch(-1, 64)).toThrow(RangeError);
  expect(() => createPacketBatch(1, 0)).toThrow(RangeError);
  expect(() => createPacketBatch(0x100000, 0x10000)).toThrow(RangeError);
});
