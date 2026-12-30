import { readFileSync } from "fs";

const input = readFileSync("/tmp/onde-arena-arithmetic.txt", "utf8");
const count = input.charCodeAt(1);
const value = input.charCodeAt(0);
let result = 0;
for (let index = 0; index < count; index++) {
  result = result + value;
}
console.log(result);
