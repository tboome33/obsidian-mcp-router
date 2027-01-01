/**
 * JSON given on a command line, refused where a key is there twice: `JSON.parse` keeps the last one and says nothing of the
 * other, so a part of what was asked would be lost unseen.
 *
 * @param {unknown} text
 * @returns {unknown} what it holds; `null` where it is no JSON, or holds a key twice
 */
export function jsonOnce(text) {
  try {
    const said = JSON.parse(String(text));
    // The same text without its spaces, each string written one way: shorter once read means that something was dropped.
    const asGiven = String(text).replace(/("(?:\\.|[^"\\])*")|\s+/g, (_, string) => (string ? JSON.stringify(JSON.parse(string)) : ''));
    return JSON.stringify(said).length === asGiven.length ? said : null;
  } catch {
    return null;
  }
}
