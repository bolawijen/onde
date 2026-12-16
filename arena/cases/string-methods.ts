// Compile-time startsWith/includes/endsWith folding.
import { exit } from "process";

const value = "native compiler arena";
const starts = value.startsWith("native");
const contains = value.includes("compiler");
const ends = value.endsWith("arena");

if (starts && contains && ends) exit(0);
exit(1);
