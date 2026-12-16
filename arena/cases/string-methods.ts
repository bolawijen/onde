// Compile-time startsWith/includes/endsWith folding.
const value = "native compiler arena";
const starts = value.startsWith("native");
const contains = value.includes("compiler");
const ends = value.endsWith("arena");

if (starts && contains && ends) console.log("string-methods: ok");
