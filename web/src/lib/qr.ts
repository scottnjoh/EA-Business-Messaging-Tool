/**
 * A small QR code maker (ISO 18004: byte mode, error correction M, versions 1 to 10, so up
 * to 213 characters). Used to hand the two-step sign-in key to an authenticator app without
 * sending it anywhere to be drawn.
 */

// Per version: all codewords, error-correction codewords in a block, blocks, alignment marks.
const VERSIONS: [number, number, number, number[]][] = [
  [26, 10, 1, []], [44, 16, 1, [6, 18]], [70, 26, 1, [6, 22]], [100, 18, 2, [6, 26]], [134, 24, 2, [6, 30]],
  [172, 16, 4, [6, 34]], [196, 18, 4, [6, 22, 38]], [242, 22, 4, [6, 24, 42]], [292, 22, 5, [6, 26, 46]], [346, 26, 5, [6, 28, 50]],
];

const mul = (a: number, b: number) => {
  let z = 0;
  for (let i = 7; i >= 0; i -= 1) z = ((z << 1) ^ ((z >>> 7) * 0x11d)) ^ (((b >>> i) & 1) * a);
  return z;
};

/** Reed-Solomon error correction for one block. */
export function errorCodes(data: number[], count: number): number[] {
  const gen = [...Array<number>(count - 1).fill(0), 1];
  let root = 1;
  for (let i = 0; i < count; i += 1) {
    for (let j = 0; j < count; j += 1) gen[j] = mul(gen[j], root) ^ (gen[j + 1] ?? 0);
    root = mul(root, 2);
  }
  const rest = Array<number>(count).fill(0);
  for (const b of data) {
    const f = b ^ rest.shift()!;
    rest.push(0);
    gen.forEach((g, i) => { rest[i] ^= mul(g, f); });
  }
  return rest;
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0, (_, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** How hard a pattern is to scan (the standard's four rules); the mask with the least wins. */
function penalty(m: boolean[][]): number {
  const n = m.length;
  let p = 0;
  let dark = 0;
  for (const turned of [false, true]) {
    for (let y = 0; y < n; y += 1) {
      let line = '';
      for (let x = 0; x < n; x += 1) line += (turned ? m[x][y] : m[y][x]) ? '1' : '0';
      for (const run of line.match(/0{5,}|1{5,}/g) ?? []) p += run.length - 2;
      for (let x = 0; x + 11 <= n; x += 1) if (/^(10111010000|00001011101)$/.test(line.slice(x, x + 11))) p += 40;
    }
  }
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      if (m[y][x]) dark += 1;
      if (x && y && m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) p += 3;
    }
  }
  return p + Math.floor(Math.abs((dark * 20) / (n * n) - 10)) * 10;
}

/** The black (true) and white squares, row by row. Throws when the text is too long. */
export function qrSquares(text: string, forceMask?: number): boolean[][] {
  const bytes = [...new TextEncoder().encode(text)];
  const at = VERSIONS.findIndex(([all, ec, blocks], i) => 4 + (i < 9 ? 8 : 16) + bytes.length * 8 <= (all - ec * blocks) * 8);
  if (at < 0) throw new Error('Too long for a QR code');
  const version = at + 1;
  const [all, ec, blocks, marks] = VERSIONS[at];
  const room = all - ec * blocks;

  // The text, then filler, as codewords.
  let bits = `0100${bytes.length.toString(2).padStart(version < 10 ? 8 : 16, '0')}${bytes.map((b) => b.toString(2).padStart(8, '0')).join('')}`;
  bits += '0'.repeat(Math.min(4, room * 8 - bits.length));
  bits += '0'.repeat((8 - (bits.length % 8)) % 8);
  const data = bits.match(/.{8}/g)!.map((b) => parseInt(b, 2));
  for (let pad = 0xec; data.length < room; pad ^= 0xec ^ 0x11) data.push(pad);

  // Split into blocks (the later ones hold one more), add error correction, and weave together.
  const short = Math.floor(room / blocks);
  const shorts = blocks - (room % blocks);
  const parts: number[][] = [];
  for (let i = 0, from = 0; i < blocks; i += 1) {
    const len = short + (i < shorts ? 0 : 1);
    parts.push(data.slice(from, from + len));
    from += len;
  }
  const checks = parts.map((d) => errorCodes(d, ec));
  const words: number[] = [];
  for (let i = 0; i <= short; i += 1) for (const d of parts) if (i < d.length) words.push(d[i]);
  for (let i = 0; i < ec; i += 1) for (const c of checks) words.push(c[i]);

  // The fixed parts of the picture.
  const n = version * 4 + 17;
  const grid = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
  const fixed = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
  const set = (x: number, y: number, on: boolean) => {
    if (x < 0 || y < 0 || x >= n || y >= n) return;
    grid[y][x] = on;
    fixed[y][x] = true;
  };
  for (let i = 0; i < n; i += 1) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) {
    for (let dy = -4; dy <= 4; dy += 1) for (let dx = -4; dx <= 4; dx += 1) {
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      set(cx + dx, cy + dy, d !== 2 && d !== 4);
    }
  }
  const last = marks.length - 1;
  marks.forEach((cx, i) => marks.forEach((cy, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  const format = (mask: number) => {
    let rem = mask; // error correction M is 00
    for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const f = ((mask << 10) | rem) ^ 0x5412;
    const bit = (i: number) => ((f >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i += 1) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i += 1) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i += 1) set(n - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i += 1) set(8, n - 15 + i, bit(i));
    set(8, n - 8, true);
  };
  format(0);
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const v = (version << 12) | rem;
    for (let i = 0; i < 18; i += 1) {
      const on = ((v >>> i) & 1) === 1;
      set(n - 11 + (i % 3), Math.floor(i / 3), on);
      set(Math.floor(i / 3), n - 11 + (i % 3), on);
    }
  }

  // The codewords, zigzag from the bottom right.
  let i = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < n; v += 1) for (let j = 0; j < 2; j += 1) {
      const x = right - j;
      const y = ((right + 1) & 2) === 0 ? n - 1 - v : v;
      if (fixed[y][x] || i >= words.length * 8) continue;
      grid[y][x] = ((words[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
      i += 1;
    }
  }

  const masked = (mask: number) => {
    format(mask);
    return grid.map((row, y) => row.map((on, x) => (fixed[y][x] ? on : on !== MASKS[mask](x, y))));
  };
  if (forceMask !== undefined) return masked(forceMask);
  return MASKS.map((_, m) => masked(m)).reduce((best, m) => (penalty(m) < penalty(best) ? m : best));
}

/** The black squares as one SVG path, with the quiet border of 4 squares the standard asks for. */
export function qrPath(text: string): { size: number; d: string } {
  const m = qrSquares(text);
  return { size: m.length + 8, d: m.flatMap((row, y) => row.map((on, x) => (on ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join('') };
}
