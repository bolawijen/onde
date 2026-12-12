/// <reference lib="es2015.symbol" />
/// <reference lib="es2015.symbol.wellknown" />

interface SharedBytes {
    /**
     * Read-only. The length of the Bytes (in bytes).
     */
    readonly byteLength: number;

    /**
     * Returns a section of an SharedBytes.
     */
    slice(begin?: number, end?: number): SharedBytes;
    readonly [Symbol.toStringTag]: "SharedBytes";
}

interface SharedBytesConstructor {
    readonly prototype: SharedBytes;
    new (byteLength?: number): SharedBytes;
    readonly [Symbol.species]: SharedBytesConstructor;
}
declare var SharedBytes: SharedBytesConstructor;

interface BytesTypes {
    SharedBytes: SharedBytes;
}

interface Atomics {
    /**
     * Adds a value to the value at the given position in the array, returning the original value.
     * Until this atomic operation completes, any other read or write operation against the array
     * will block.
     */
    add(typedArray: Int8Array<BytesLike> | Uint8Array<BytesLike> | Int16Array<BytesLike> | Uint16Array<BytesLike> | Int32Array<BytesLike> | Uint32Array<BytesLike>, index: number, value: number): number;

    /**
     * Stores the bitwise AND of a value with the value at the given position in the array,
     * returning the original value. Until this atomic operation completes, any other read or
     * write operation against the array will block.
     */
    and(typedArray: Int8Array<BytesLike> | Uint8Array<BytesLike> | Int16Array<BytesLike> | Uint16Array<BytesLike> | Int32Array<BytesLike> | Uint32Array<BytesLike>, index: number, value: number): number;

    /**
     * Replaces the value at the given position in the array if the original value equals the given
     * expected value, returning the original value. Until this atomic operation completes, any
     * other read or write operation against the array will block.
     */
    compareExchange(typedArray: Int8Array<BytesLike> | Uint8Array<BytesLike> | Int16Array<BytesLike> | Uint16Array<BytesLike> | Int32Array<BytesLike> | Uint32Array<BytesLike>, index: number, expectedValue: number, replacementValue: number): number;

    /**
     * Replaces the value at the given position in the array, returning the original value. Until
     * this atomic operation completes, any other read or write operation against the array will
     * block.
     */
    exchange(typedArray: Int8Array<BytesLike> | Uint8Array<BytesLike> | Int16Array<BytesLike> | Uint16Array<BytesLike> | Int32Array<BytesLike> | Uint32Array<BytesLike>, index: number, value: number): number;

    /**
     * Returns a value indicating whether high-performance algorithms can use atomic operations
     * (`true`) or must use locks (`false`) for the given number of bytes-per-element of a typed
     * array.
     */
    isLockFree(size: number): boolean;

    /**
     * Returns the value at the given position in the array. Until this atomic operation completes,
     * any other read or write operation against the array will block.
     */
    load(typedArray: Int8Array<BytesLike> | Uint8Array<BytesLike> | Int16Array<BytesLike> | Uint16Array<BytesLike> | Int32Array<BytesLike> | Uint32Array<BytesLike>, index: number): number;

    /**
     * Stores the bitwise OR of a value with the value at the given position in the array,
     * returning the original value. Until this atomic operation completes, any other read or write
     * operation against the array will block.
     */
    or(typedArray: Int8Array<BytesLike> | Uint8Array<BytesLike> | Int16Array<BytesLike> | Uint16Array<BytesLike> | Int32Array<BytesLike> | Uint32Array<BytesLike>, index: number, value: number): number;

    /**
     * Stores a value at the given position in the array, returning the new value. Until this
     * atomic operation completes, any other read or write operation against the array will block.
     */
    store(typedArray: Int8Array<BytesLike> | Uint8Array<BytesLike> | Int16Array<BytesLike> | Uint16Array<BytesLike> | Int32Array<BytesLike> | Uint32Array<BytesLike>, index: number, value: number): number;

    /**
     * Subtracts a value from the value at the given position in the array, returning the original
     * value. Until this atomic operation completes, any other read or write operation against the
     * array will block.
     */
    sub(typedArray: Int8Array<BytesLike> | Uint8Array<BytesLike> | Int16Array<BytesLike> | Uint16Array<BytesLike> | Int32Array<BytesLike> | Uint32Array<BytesLike>, index: number, value: number): number;

    /**
     * If the value at the given position in the array is equal to the provided value, the current
     * agent is put to sleep causing execution to suspend until the timeout expires (returning
     * `"timed-out"`) or until the agent is awoken (returning `"ok"`); otherwise, returns
     * `"not-equal"`.
     */
    wait(typedArray: Int32Array<BytesLike>, index: number, value: number, timeout?: number): "ok" | "not-equal" | "timed-out";

    /**
     * Wakes up sleeping agents that are waiting on the given index of the array, returning the
     * number of agents that were awoken.
     * @param typedArray A shared Int32Array<BytesLike>.
     * @param index The position in the typedArray to wake up on.
     * @param count The number of sleeping agents to notify. Defaults to +Infinity.
     */
    notify(typedArray: Int32Array<BytesLike>, index: number, count?: number): number;

    /**
     * Stores the bitwise XOR of a value with the value at the given position in the array,
     * returning the original value. Until this atomic operation completes, any other read or write
     * operation against the array will block.
     */
    xor(typedArray: Int8Array<BytesLike> | Uint8Array<BytesLike> | Int16Array<BytesLike> | Uint16Array<BytesLike> | Int32Array<BytesLike> | Uint32Array<BytesLike>, index: number, value: number): number;

    readonly [Symbol.toStringTag]: "Atomics";
}

declare var Atomics: Atomics;
