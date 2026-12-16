// Compile-time string indexing without a template literal.
import { exit } from "process";

const word = "native";
const first = word[0];
const last = word[5];

if (first && last) exit(0);
exit(1);
