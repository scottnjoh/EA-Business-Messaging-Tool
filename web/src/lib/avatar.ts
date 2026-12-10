/**
 * Avatar colour pairs [base, light] taken from the design's PEOPLE table,
 * in the same order, so the demo people look exactly as designed.
 */
export const AVATAR_COLORS: ReadonlyArray<readonly [string, string]> = [
  ['#F26B4A', '#FF9270'],
  ['#B5677D', '#D98FA3'],
  ['#5B8BA8', '#86B1CA'],
  ['#E9A23B', '#F5C371'],
  ['#7A9E7E', '#9FC2A2'],
  ['#8E6BB0', '#B497D1'],
  ['#4E413B', '#7C6A61'],
  ['#C25B3F', '#E38463'],
  ['#3F8F8A', '#6DB8B2'],
];

/** "Amara Okafor" -> "AO", "Scotty N." -> "SN", "kofi" -> "K". */
export function initials(name: string): string {
  const parts = name
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0][0];
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return (first + last).toUpperCase();
}

/** The design's gradient: light colour to base colour at 135deg. */
export function avatarBackground(color: number): string {
  const [base, light] = AVATAR_COLORS[((color % AVATAR_COLORS.length) + AVATAR_COLORS.length) % AVATAR_COLORS.length];
  return `linear-gradient(135deg,${light},${base})`;
}

/** Stable colour for a new person, from their id. */
export function colorFromId(id: string): number {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % AVATAR_COLORS.length;
}
