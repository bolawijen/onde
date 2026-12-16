// SSE2 floating-point arithmetic and compound assignment.
import { exit } from "process";

let value = 1.5;
value += 2.25;
value *= 2;
value -= 0.5;
value /= 2;

if (value) exit(0);
exit(1);
