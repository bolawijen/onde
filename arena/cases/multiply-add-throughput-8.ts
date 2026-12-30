import { readFileSync } from "fs";

const input = readFileSync("/tmp/onde-arena-arithmetic.txt", "utf8");
const seed = input.charCodeAt(0) | 0;
const addend = input.charCodeAt(1) | 0;
let a = seed | 0;
let b = (seed + 1) | 0;
let c = (seed + 2) | 0;
let d = (seed + 3) | 0;
let e = (seed + 4) | 0;
let f = (seed + 5) | 0;
let g = (seed + 6) | 0;
let h = (seed + 7) | 0;

// @arena:time-start
for (let i = 0; i < 10000000; i++) {
  a = (a * 31 + addend) | 0;
  b = (b * 31 + addend) | 0;
  c = (c * 31 + addend) | 0;
  d = (d * 31 + addend) | 0;
  e = (e * 31 + addend) | 0;
  f = (f * 31 + addend) | 0;
  g = (g * 31 + addend) | 0;
  h = (h * 31 + addend) | 0;
}
// @arena:time-end
const result = a + b + c + d + e + f + g + h;
console.log(result);
