// A growable byte buffer.
//
// The byte payload for machine code (`instructs`) uses this growable wrapper.
// The emitted data ctx.instructs uses a resizable Bytes. The wrapper doubles on
// demand and keeps its own `length`, so call sites still `push` and read
// `length` as before; only the few in-place rewrites (relocation patching) go

export type ResizableBytes = DataView;

function isNumberArray(value: unknown): value is number[] {
  if (value === null || typeof value !== "object") return false;
  const descriptor = Object.getOwnPropertyDescriptor(value, "length");
  return descriptor !== undefined && "value" in descriptor &&
    descriptor.enumerable === false && descriptor.configurable === false &&
    Number.isSafeInteger(descriptor.value) && descriptor.value >= 0;
}

export type OptimizedBytes = Record<number, number> & {
  push(...args: (number | number[] | Uint8Array)[]): void;
  setUint8(offset: number, value: number): void;
  setUint32(offset: number, value: number): void;
  setUint64(offset: number, value: bigint): void;
  getUint8(offset: number): number;
  getUint32(offset: number): number;
  getUint64(offset: number): bigint;
  length: number;
}

export class Bytes {
  buffer: Uint8Array;
  length = 0

  constructor(initialSize: number | Uint8Array = 0, length?: number) {
    if (typeof initialSize === "number") {
      if (length !== undefined) throw new TypeError("length is only valid when wrapping a Uint8Array");
      if (!Number.isSafeInteger(initialSize) || initialSize < 0)
        throw new RangeError("byte buffer capacity must be a non-negative safe integer");
      this.buffer = new Uint8Array(initialSize);
      return;
    }

    if (!(initialSize instanceof Uint8Array))
      throw new TypeError("wrapped byte storage must be a Uint8Array");

    const used = length === undefined ? initialSize.length : length;
    if (!Number.isSafeInteger(used) || used < 0 || used > initialSize.length)
      throw new RangeError("wrapped byte length is outside the backing buffer");
    this.buffer = initialSize;
    this.length = used;
  }

  private requiredLength(size: number): number {
    const required = this.length + size;
    if (!Number.isSafeInteger(this.length) || this.length < 0 ||
        !Number.isSafeInteger(required) || required < this.length)
      throw new RangeError("byte length exceeds safe integer range");
    return required;
  }

  private grow(required: number): void {
    if (!Number.isSafeInteger(required) || required < this.length ||
        !(this.buffer instanceof Uint8Array) || this.buffer.length < this.length)
      throw new RangeError("invalid byte buffer capacity");

    if (required > this.buffer.length) {
      const doubled = this.buffer.length <= Number.MAX_SAFE_INTEGER / 2
        ? this.buffer.length * 2
        : Number.MAX_SAFE_INTEGER;
      const newCapacity = Math.max(required, doubled);
      const newBuffer = new Uint8Array(newCapacity);
      newBuffer.set(this.buffer);
      this.buffer = newBuffer;
    }
  }

  push(...args: (number | number[] | Uint8Array)[]): void {
    const prepared: (number | Uint8Array)[] = [];
    let totalSize = 0;
    for (const arg of args) {
      if (typeof arg === "number") {
        prepared.push(arg);
        totalSize++;
      } else if (isNumberArray(arg) || arg instanceof Uint8Array) {
        // Snapshot and convert every payload before growing or mutating this buffer.
        const bytes = Uint8Array.from(arg);
        if (!Number.isSafeInteger(totalSize + bytes.length))
          throw new RangeError("byte append size exceeds safe integer range");
        prepared.push(bytes);
        totalSize += bytes.length;
      } else {
        throw new TypeError("byte append expects a number, number array, or Uint8Array");
      }
    }

    const required = this.requiredLength(totalSize);
    Bytes.prototype.grow.call(this, required);
    for (const arg of prepared) {
      if (typeof arg === "number") {
        this.buffer[this.length++] = arg;
      } else {
        this.buffer.set(arg, this.length);
        this.length += arg.length;
      }
    }
  }

  setUint8(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > 0xff) {
      throw new RangeError("invalid uint8");
    }

    const required = this.requiredLength(1);
    Bytes.prototype.grow.call(this, required);

    this.buffer[this.length++] = value;
  }

  setUint32(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
      throw new RangeError("invalid uint32");
    }

    const required = this.requiredLength(4);
    Bytes.prototype.grow.call(this, required);

    // Little-endian
    this.buffer[this.length] = value & 0xff;
    this.buffer[this.length + 1] = (value >> 8) & 0xff;
    this.buffer[this.length + 2] = (value >> 16) & 0xff;
    this.buffer[this.length + 3] = (value >> 24) & 0xff;
    this.length = required;
  }

  setUint64(value: bigint): void {
    if (typeof value !== "bigint" || value < 0n || value > 0xffffffffffffffffn) {
      throw new RangeError("invalid uint64");
    }

    const required = this.requiredLength(8);
    Bytes.prototype.grow.call(this, required);

    // Little-endian
    this.buffer[this.length] = Number(value & 0xffn);
    this.buffer[this.length + 1] = Number((value >> 8n) & 0xffn);
    this.buffer[this.length + 2] = Number((value >> 16n) & 0xffn);
    this.buffer[this.length + 3] = Number((value >> 24n) & 0xffn);
    this.buffer[this.length + 4] = Number((value >> 32n) & 0xffn);
    this.buffer[this.length + 5] = Number((value >> 40n) & 0xffn);
    this.buffer[this.length + 6] = Number((value >> 48n) & 0xffn);
    this.buffer[this.length + 7] = Number((value >> 56n) & 0xffn);
    this.length = required;
  }

  private assertReadable(offset: number, size: number): void {
    const end = offset + size;
    if (!Number.isSafeInteger(this.length) || this.length < 0 ||
        !(this.buffer instanceof Uint8Array) || this.buffer.length < this.length ||
        !Number.isSafeInteger(offset) || offset < 0 ||
        !Number.isSafeInteger(end) || end > this.length ||
        end > this.buffer.length)
      throw new RangeError("byte read exceeds logical buffer length");
  }

  getUint8(offset: number): number {
    this.assertReadable(offset, 1);
    return this.buffer[offset];
  }

  getUint32(offset: number): number {
    this.assertReadable(offset, 4);
    return (
      this.buffer[offset] |
      (this.buffer[offset + 1] << 8) |
      (this.buffer[offset + 2] << 16) |
      (this.buffer[offset + 3] << 24)
    ) >>> 0; // >>> 0 untuk memastikan unsigned
  }

  getUint64(offset: number): bigint {
    this.assertReadable(offset, 8);
    return (
      BigInt(this.buffer[offset]) |
      (BigInt(this.buffer[offset + 1]) << 8n) |
      (BigInt(this.buffer[offset + 2]) << 16n) |
      (BigInt(this.buffer[offset + 3]) << 24n) |
      (BigInt(this.buffer[offset + 4]) << 32n) |
      (BigInt(this.buffer[offset + 5]) << 40n) |
      (BigInt(this.buffer[offset + 6]) << 48n) |
      (BigInt(this.buffer[offset + 7]) << 56n)
    );
  }

  writeUtf8(text: string): number {
    const encoded = new TextEncoder().encode(text);
    Bytes.prototype.push.call(this, encoded);
    return encoded.length;
  }
}
