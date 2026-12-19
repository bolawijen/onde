/** Convert a literal element index into an encodable signed 32-bit byte displacement. */
export function elementDisplacement(index: number, size: number): number | undefined {
  const displacement = index * size;
  return Number.isSafeInteger(displacement) && displacement >= -0x80000000 && displacement <= 0x7fffffff
    ? displacement
    : undefined;
}
