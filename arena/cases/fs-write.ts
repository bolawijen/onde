import { openSync, writeSync, closeSync } from "fs";

const fd = openSync("/tmp/onde-arena-write.txt", "w");
const result = writeSync(fd, "hello from onde\n");
closeSync(fd);
