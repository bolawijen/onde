import { readFileSync } from "fs";

const input = readFileSync("/tmp/onde-arena-arithmetic.txt", "utf8");
const left = input.charCodeAt(0);
const right = input.charCodeAt(1);
// Report twice the quotient as an integer to preserve half units.
const result = ((left / right) * 2) | 0;
console.log(result);
