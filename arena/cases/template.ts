// Compile-time template folding plus a single-character string index.
import { exit } from "process";

const who = "onde";
const msg = `hello ${who} from arena\n`;
const c = msg[0];

if (c == 104) exit(0);
exit(1);
