import { openSync, writeSync, closeSync, readFileSync } from "fs";

const fd = openSync("/tmp/onde-read-bench.txt", "w");
writeSync(fd, "payload\\n");
closeSync(fd);
readFileSync("/tmp/onde-read-bench.txt", "utf8");
writeSync(1, "read ok\\n");
