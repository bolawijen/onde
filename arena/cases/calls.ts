// Function calls, positional argument binding, local variables and return values.
function mix(a, b, c) {
  const value = a * 3 + b * 2 - c;
  return value;
}
const result = mix(10, 11, 3);
if (result == 49) process.exit(0);
process.exit(1);
