// Repeated conditional branches and switch dispatch.
let hits = 0;
for (let i = 0; i < 100000; i++) {
  if (i == 50000) hits += 1;
  else hits += 0;
}
if (hits == 1) console.log("branch: if ok");
let mode = 2;
switch (mode) {
  case 1: console.log("branch: wrong"); break;
  case 2: console.log("branch: switch ok"); break;
  default: console.log("branch: wrong");
}
