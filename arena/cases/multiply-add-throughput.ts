import { readFileSync } from "fs";

const input = readFileSync("/tmp/onde-arena-arithmetic.txt", "utf8");
let x = input.charCodeAt(0) | 0;
const y = input.charCodeAt(1) | 0;
// @arena:time-start
for (let i = 0; i < 10000000; i++) {
  x = (x * 31 + y) | 0;
}
// @arena:time-end
console.log(x);
