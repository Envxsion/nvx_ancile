// A theme's token file, imported as its own text (looks.ts). Vite serves `?raw` as a string.
declare module '*.css?raw' {
  const css: string;
  export default css;
}
