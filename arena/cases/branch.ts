// Repeated conditional branches and switch dispatch.
let hits = 0;
for (let i = 0; i < 100000; i++) {
  if (i == 50000) hits += 1;
  else hits += 0;
}
if (hits != 1) process.exit(1);
let mode = 2;
switch (mode) {
  case 1: process.exit(1); break;
  case 2: process.exit(0); break;
  default: process.exit(1);
}
