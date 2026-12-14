// Iterative Fibonacci: stresses loop control and repeated 64-bit addition.
let previous = 0;
let current = 1;
for (let i = 0; i < 40; i++) {
  const next = previous + current;
  previous = current;
  current = next;
}

if (previous == 102334155) console.log("fib-iterative: ok (102334155)");
