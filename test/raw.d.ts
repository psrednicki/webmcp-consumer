// Vite `?raw` imports (file contents as a string) used by unit tests.
declare module '*?raw' {
  const content: string;
  export default content;
}
