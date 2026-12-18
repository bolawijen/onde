// Compile-time template folding plus a single-character string index.
const who = "onde";
const msg = `hello ${who} from arena\n`;
const first = msg[0];

if (first) process.exit(0);
process.exit(1);
