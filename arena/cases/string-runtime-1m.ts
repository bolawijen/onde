import { readFileSync } from "fs";

const input = readFileSync("/tmp/onde-arena-arithmetic.txt", "utf8");
let checksum = 0;

// @arena:time-start
for (let index = 0; index < 1000000; index++) {
  const joined = input[index & 1] + input[(index + 1) & 1];
  checksum = checksum + joined.charCodeAt(0) + joined.charCodeAt(1);
}
// @arena:time-end
console.log(checksum);
