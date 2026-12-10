/**
 * Reporter contact check for Open and Confidential reports: either an e-mail address, or a phone
 * number / extension (at least 3 digits; spaces, +, -, ( ), / and "ext" / "x" allowed).
 */
export function isValidContact(value: string): boolean {
  const v = value.trim();
  if (!v || v.length > 300) return false;
  if (v.includes('@')) return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
  if (!/^[0-9+\-()\s/.]*(?:(?:ext\.?|x)\s*[0-9]+)?$/i.test(v)) return false;
  return (v.match(/[0-9]/g) || []).length >= 3;
}
