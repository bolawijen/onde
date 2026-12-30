import { readFileSync } from "fs";

const input = readFileSync("/tmp/onde-arena-arithmetic.txt", "utf8");
const step = input.charCodeAt(1);
function add(value: number, amount: number): number {
  return value + amount;
}
let total = input.charCodeAt(0);

// @arena:time-start
for (let index = 0; index < 1000000; index++) {
  total = add(total, step);
}
// @arena:time-end
console.log(total);
