import { exit } from "process";

const a = "hello ";
const b = "from ";
const c = "onde ";
const d = "arena showdown!\n";
const message = a + b + c + d;
const first = message[0];

if (first) exit(0);
exit(1);
