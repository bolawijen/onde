import { readFileSync } from "fs";

const input = readFileSync("/tmp/onde-arena-arithmetic.txt", "utf8");
const result = input + " onde";
console.log(result);
