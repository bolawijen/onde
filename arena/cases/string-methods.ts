// Compile-time startsWith/includes/endsWith folding, with distinct
// failure codes so the first incorrect result is obvious in Arena logs.
const value = "native compiler arena";
const starts = value.startsWith("native");
const contains = value.includes("compiler");
const ends = value.endsWith("arena");

if (starts == false) process.exit(11);
if (contains == false) process.exit(12);
if (ends == false) process.exit(13);
process.exit(0);
