// Function calls, positional argument binding, local variables and return values.
import { exit } from "process";

function mix(a, b, c) {
  const value = a * 3 + b * 2 - c;
  return value;
}
const result = mix(10, 11, 3);
if (result == 49) exit(0);
exit(1);
