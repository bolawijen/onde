// Multiple compile-time template spans plus string indexing.
const greeting = "hello";
const target = "onde";
const suffix = "arena";
const message = `${greeting}, ${target} ${suffix}!\n`;
const first = message[0];

if (first == 104) console.log(message);
