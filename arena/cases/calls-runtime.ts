import { readFileSync } from "fs";

const input = readFileSync("/tmp/onde-arena-arithmetic.txt", "utf8");
function combine(left: number, right: number): number {
  return left + right;
}

const result = combine(input.charCodeAt(0), input.charCodeAt(1));
console.log(result);
