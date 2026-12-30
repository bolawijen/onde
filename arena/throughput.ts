// One iteration is one update of the dependent accumulator, including loop overhead.
export function throughput(iterations: number, medianMs: number) {
  if (!Number.isSafeInteger(iterations) || iterations <= 0 || !Number.isFinite(medianMs) || medianMs <= 0)
    throw new Error("Throughput requires a positive iteration count and median time");
  const nsPerIteration = medianMs * 1e6 / iterations;
  return { nsPerIteration, millionIterationsPerSecond: 1000 / nsPerIteration };
}
