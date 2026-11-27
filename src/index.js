// Entry point. Keep logic in small exported functions so it can be tested.
export function greet(name) {
  return `Hello, ${name}!`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(greet("world"));
}
