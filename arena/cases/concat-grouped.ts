// Parenthesized compile-time concatenation stored before the call site.
const left = "hello ";
const middle = "from ";
const right = "onde arena!\n";
const message = (left + middle) + right;
console.log(message);
