// Compile-time startsWith/includes/endsWith folding, with distinct
// failure codes so the first incorrect result is obvious in Arena logs.
import { exit } from "process";

const value = "native compiler arena";
const starts = value.startsWith("native");
const contains = value.includes("compiler");
const ends = value.endsWith("arena");

if (starts == false) exit(11);
if (contains == false) exit(12);
if (ends == false) exit(13);
exit(0);
