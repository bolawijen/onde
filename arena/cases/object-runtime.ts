import { readFileSync } from "fs";

const input = readFileSync("/tmp/onde-arena-arithmetic.txt", "utf8");
const point = {
  left: input.charCodeAt(0),
  right: input.charCodeAt(1),
};
point.right = point.left + point.right;
const result = point.right;
console.log(result);
