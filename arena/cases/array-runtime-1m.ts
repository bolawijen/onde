import { readFileSync } from "fs";

const input = readFileSync("/tmp/onde-arena-arithmetic.txt", "utf8");
const values = [input.charCodeAt(0), input.charCodeAt(1)];
let checksum = 0;

// @arena:time-start
for (let index = 0; index < 1000000; index++) {
  checksum = checksum + values[index & 1];
}
// @arena:time-end
console.log(checksum);
