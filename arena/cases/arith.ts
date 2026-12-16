// Hot integer loop mixing * % + - so every iteration runs a native idiv.
import { exit } from "process";

let acc = 0;
for (let i = 1; i < 10000; i++) {
  acc += i * 2 - i % 1000;
}

if (acc == 94995000) exit(0);
exit(1);
