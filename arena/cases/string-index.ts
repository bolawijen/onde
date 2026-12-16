// Compile-time string indexing without a template literal.
import { exit } from "process";

const word = "native";
const first = word[0];
const last = word[5];

if (first == 110 && last == 101) exit(0);
exit(1);
