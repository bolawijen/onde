// Array literals, dynamic push/pop, and fixed-index loads.
const values = [3, 5, 7];
const selected = values[1];
if (selected != 5) process.exit(1);

const pushedLength = values.push(11, 13);
if (pushedLength != 5) process.exit(1);
if (values.length != 5) process.exit(1);

const last = values.pop();
if (last != 13) process.exit(1);
if (values.length != 4) process.exit(1);

const next = values.pop();
if (next != 11) process.exit(1);
if (values.length != 3) process.exit(1);

process.exit(0);
