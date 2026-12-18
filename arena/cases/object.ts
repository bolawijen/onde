// Object literal property reads and writes.
const point = { x: 3, y: 4 };
point.x = 9;
if (point.x == 9) process.exit(0);
process.exit(1);
