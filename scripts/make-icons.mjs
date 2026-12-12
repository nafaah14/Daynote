// App icon: a cream notebook with a spine and a red ribbon bookmark on the
// leather tile. Writes public/icons/icon-master.svg, every PNG and favicon.ico.
// Run: node scripts/make-icons.mjs
import { writeFileSync } from 'node:fs';
import sharp from 'sharp';

const TILE = ['#5a4230', '#332212']; // leather, top-left → bottom-right
const PAGE = '#f3deba';
const SPINE = '#d9ae78';
const RIBBON = '#c8553d';
const RULE = '#b08a5e';

// The drawing on a 120 × 120 grid, without the tile.
const ART = `<rect x="32" y="20" width="58" height="80" rx="8" fill="${PAGE}"/>
<path d="M40 20 L44 20 L44 100 L40 100 Q32 100 32 92 L32 28 Q32 20 40 20 Z" fill="${SPINE}"/>
<path d="M70 20 L70 52 L76 46 L82 52 L82 20 Z" fill="${RIBBON}"/>
<path d="M54 66 L80 66 M54 77 L72 77" stroke="${RULE}" stroke-width="4.5" stroke-linecap="round"/>`;

const GRAD = `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${TILE[0]}"/><stop offset="1" stop-color="${TILE[1]}"/></linearGradient></defs>`;

/** rx: tile corner (0 = square, for platforms that round it themselves); scale: drawing size inside the tile. */
function svg(rx, scale) {
  const shift = (60 * (1 - scale)).toFixed(2);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">${GRAD}<rect width="120" height="120" rx="${rx}" fill="url(#g)"/><g transform="translate(${shift} ${shift}) scale(${scale})">${ART}</g></svg>`;
}

const any = svg(28, 1);
const maskable = svg(0, 0.78); // inside the maskable safe circle (80 % of the width)
const apple = svg(0, 0.92); // iOS rounds the corners itself

writeFileSync('public/icons/icon-master.svg', any.replace(/\n/g, '') + '\n');

const png = (src, size) => sharp(Buffer.from(src), { density: (72 * size) / 120 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();

const files = {
  'icon-16': [any, 16],
  'icon-32': [any, 32],
  'icon-180': [apple, 180],
  'icon-192': [any, 192],
  'icon-512': [any, 512],
  'icon-maskable-512': [maskable, 512],
};
const out = {};
for (const [name, [src, size]] of Object.entries(files)) {
  out[name] = await png(src, size);
  writeFileSync(`public/icons/${name}.png`, out[name]);
}

// favicon.ico: the 16 and 32 px PNGs inside one ICO.
const imgs = [[16, out['icon-16']], [32, out['icon-32']]];
const head = Buffer.alloc(6 + 16 * imgs.length);
head.writeUInt16LE(0, 0);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(imgs.length, 4);
let offset = head.length;
imgs.forEach(([size, buf], i) => {
  const e = 6 + 16 * i;
  head.writeUInt8(size, e);
  head.writeUInt8(size, e + 1);
  head.writeUInt16LE(1, e + 4); // colour planes
  head.writeUInt16LE(32, e + 6); // bits per pixel
  head.writeUInt32LE(buf.length, e + 8);
  head.writeUInt32LE(offset, e + 12);
  offset += buf.length;
});
writeFileSync('public/icons/favicon.ico', Buffer.concat([head, ...imgs.map(([, b]) => b)]));
console.log('Icons written: public/icons/icon-master.svg, *.png, favicon.ico');
