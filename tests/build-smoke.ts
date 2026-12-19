function add(left, right) {
  return left + right;
}

let total = 0;
for (let i = 0; i < 3; i++) {
  total += add(i, 1);
}

const values = [10, 20, 30];
total += values[1];

const answer = add(20, 22);
let order = 0;
function nextIndex() {
  order = order * 10 + 1;
  return 0;
}
function nextValue() {
  order = order * 10 + 2;
  return 99;
}
const assigned = [0];
assigned[nextIndex()] = nextValue();

if (answer === 42) {
  if (total === 26) {
    if (order === 12) {
      if (assigned[0] === 99) {
        console.log("native compiler smoke passed");
      } else {
        console.log("native compiler indexed value failed");
      }
    } else {
      console.log("native compiler assignment order failed");
    }
  } else {
    console.log("native compiler loop failed");
  }
} else {
  console.log("native compiler function failed");
}
