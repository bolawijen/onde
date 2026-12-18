// Compile-time string indexing without a template literal.
const word = "native";
const first = word[0];
const last = word[5];

if (first && last) process.exit(0);
process.exit(1);
