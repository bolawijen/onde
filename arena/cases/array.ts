// Array literal allocation and fixed-index loads.
const values = [3, 5, 7, 11, 13, 17, 19, 23];
const selected = values[3];
if (selected == 11) process.exit(0);
process.exit(1);
