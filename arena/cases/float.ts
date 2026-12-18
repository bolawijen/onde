// SSE2 floating-point arithmetic and compound assignment.
let value = 1.5;
value += 2.25;
value *= 2;
value -= 0.5;
value /= 2;

if (value) process.exit(0);
process.exit(1);
