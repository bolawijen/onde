// Compile-time template folding plus a single-character string index.
import { exit } from "process";

const who = "onde";
const msg = `hello ${who} from arena\n`;
const first = msg[0];

if (first) exit(0);
exit(1);
