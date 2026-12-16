// Parenthesized compile-time concatenation stored before the call site.
import { exit } from "process";

const left = "hello ";
const middle = "from ";
const right = "onde arena!\n";
const message = (left + middle) + right;
const first = message[0];

if (first == 104) exit(0);
exit(1);
