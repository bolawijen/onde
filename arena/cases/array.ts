// Native Array instance push/pop plus fixed-index loads.
const array = [3, 5, 7];
const selected = array[1];
if (selected != 5) process.exit(1);

const pushedLength = array.push(11, 13);
if (pushedLength != 5) process.exit(1);
if (array.length != 5) process.exit(1);
if (array[3] != 11 || array[4] != 13) process.exit(1);

const last = array.pop();
if (last != 13) process.exit(1);
if (array.length != 4) process.exit(1);

const next = array.pop();
if (next != 11) process.exit(1);
if (array.length != 3) process.exit(1);
if (array[0] != 3 || array[1] != 5 || array[2] != 7) process.exit(1);

process.exit(0);
