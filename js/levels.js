// Driver level from experience points. Every Neon Highway run earns XP (a tenth of its score); each level needs a
// little more than the last.
export const xpFor = L => Math.round(150 * Math.pow(Math.max(0, L - 1), 1.6));
export function levelOf(xp) { let L = 1; while (L < 99 && (xp || 0) >= xpFor(L + 1)) L++; return L; }
export function levelInfo(xp) {
  xp = Math.max(0, Math.floor(xp || 0)); const L = levelOf(xp), a = xpFor(L), b = xpFor(L + 1);
  return { level: L, xp, frac: L >= 99 ? 1 : (xp - a) / (b - a), toNext: L >= 99 ? 0 : b - xp };
}
