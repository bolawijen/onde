// Short-circuit conjunction and disjunction with runtime variable comparisons.
let left = 1;
let right = 2;
let score = 0;

if (left < right && right > left) score += 1;
if (left > right || right > left) score += 2;

if (score == 3) process.exit(0);
process.exit(1);
