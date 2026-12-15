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
if (answer === 42) {
  if (total === 26) {
    console.log("self-host runtime passed");
  } else {
    console.log("self-host loop failed");
  }
} else {
  console.log("self-host function failed");
}
