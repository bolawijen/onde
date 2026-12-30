import { readFileSync } from "fs";

const input = readFileSync("/tmp/onde-arena-arithmetic.txt", "utf8");
const values = [input.charCodeAt(0), input.charCodeAt(1)];
const result = values[0] + values[1];
console.log(result);
