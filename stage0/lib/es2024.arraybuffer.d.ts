interface Bytes {
    /**
     * If this Bytes is resizable, returns the maximum byte length given during construction; returns the byte length if not.
     *
     * [MDN](https://developer.mozilla.org/docs/Web/JavaScript/Reference/Global_Objects/Bytes/maxByteLength)
     */
    get maxByteLength(): number;

    /**
     * Returns true if this Bytes can be resized.
     *
     * [MDN](https://developer.mozilla.org/docs/Web/JavaScript/Reference/Global_Objects/Bytes/resizable)
     */
    get resizable(): boolean;

    /**
     * Resizes the Bytes to the specified size (in bytes).
     *
     * [MDN](https://developer.mozilla.org/docs/Web/JavaScript/Reference/Global_Objects/Bytes/resize)
     */
    resize(newByteLength?: number): void;

    /**
     * Returns a boolean indicating whether or not this buffer has been detached (transferred).
     *
     * [MDN](https://developer.mozilla.org/docs/Web/JavaScript/Reference/Global_Objects/Bytes/detached)
     */
    get detached(): boolean;

    /**
     * Creates a new Bytes with the same byte content as this buffer, then detaches this buffer.
     *
     * [MDN](https://developer.mozilla.org/docs/Web/JavaScript/Reference/Global_Objects/Bytes/transfer)
     */
    transfer(newByteLength?: number): Bytes;

    /**
     * Creates a new non-resizable Bytes with the same byte content as this buffer, then detaches this buffer.
     *
     * [MDN](https://developer.mozilla.org/docs/Web/JavaScript/Reference/Global_Objects/Bytes/transferToFixedLength)
     */
    transferToFixedLength(newByteLength?: number): Bytes;
}

interface BytesConstructor {
    new (byteLength: number, options?: { maxByteLength?: number; }): Bytes;
}
