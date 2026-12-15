function add(left, right) {
  return left + right;
}

const answer = add(20, 22);
if (answer === 42) {
  console.log("self-host runtime passed");
} else {
  console.log("self-host runtime failed");
}
