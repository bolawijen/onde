import { readFileSync } from "fs";

const input = readFileSync("/tmp/onde-arena-arithmetic.txt", "utf8");
const point = { left: input.charCodeAt(0), right: input.charCodeAt(1) };

// @arena:time-start
for (let index = 0; index < 1000000; index++) {
  point.left = point.left + point.right;
}
// @arena:time-end
console.log(point.left);
