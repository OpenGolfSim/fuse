/** The value of a CSS token from root.css, for canvas and 3D code. */
export function cssToken(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
