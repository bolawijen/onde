import { readFileSync } from "fs";

const input = readFileSync("/tmp/onde-arena-arithmetic.txt", "utf8");
const left = input.charCodeAt(0);
const right = input.charCodeAt(1);
const point = { left, right };
point.right = left + right;
const result = point.right;
console.log(result);
