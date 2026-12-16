// Typed-array mmap allocation and indexed word load/store.
import { exit } from "process";

const values = new Uint32Array(4);
values[0] = 3;
values[1] = 5;
values[2] = 7;
values[3] = 11;
const selected = values[3];
if (selected == 11) exit(0);
exit(1);
