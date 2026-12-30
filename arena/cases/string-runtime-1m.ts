import { readFileSync } from "fs";

const input = readFileSync("/tmp/onde-arena-arithmetic.txt", "utf8");
let joined = input;

// @arena:time-start
for (let index = 0; index < 1000000; index++) {
  joined = input + ":" + input;
}
// @arena:time-end
console.log(joined);
