// Parenthesized compile-time concatenation stored before the call site.
import { exit } from "process";

const left = "hello ";
const middle = "from ";
const right = "onde arena!\n";
const message = (left + middle) + right;
const first = message[0];

// JavaScript runtimes return a one-character string; Onde currently folds to
// the character code. Truthiness is equivalent for both representations.
if (first) exit(0);
exit(1);
