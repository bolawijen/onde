// Array literal allocation and fixed-index loads.
import { exit } from "process";

const values = [3, 5, 7, 11, 13, 17, 19, 23];
const selected = values[3];
if (selected == 11) exit(0);
exit(1);
