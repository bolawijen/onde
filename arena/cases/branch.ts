// Repeated conditional branches and switch dispatch.
import { exit } from "process";

let hits = 0;
for (let i = 0; i < 100000; i++) {
  if (i == 50000) hits += 1;
  else hits += 0;
}
if (hits != 1) exit(1);
let mode = 2;
switch (mode) {
  case 1: exit(1); break;
  case 2: exit(0); break;
  default: exit(1);
}
