// Compile-time string indexing without a template literal.
const word = "native";
const first = word[0];
const last = word[5];

if (first == 110 && last == 101) console.log("string-index: ok");
