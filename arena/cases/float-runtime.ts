import { readFileSync } from "fs";

const input = readFileSync("/tmp/onde-arena-arithmetic.txt", "utf8");
const left = input.charCodeAt(0) + 0.5;
const right = input.charCodeAt(1) + 0.5;
const result = (left + right) | 0;
console.log(result);
