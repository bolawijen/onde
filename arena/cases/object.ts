// Object literal property reads and writes.
import { exit } from "process";

const point = { x: 3, y: 4 };
point.x = 9;
if (point.x == 9) exit(0);
exit(1);
