// The app icons in public/icons, drawn from public/logo/SH-logo.svg.
// Run: node scripts/make-icons.mjs
//
// The logo is placed by its centre of mass, not its bounding box: the roof
// tapers and the dial sits low, so a box-centred house looks high in a round
// or squircle icon. Maskable icons keep the logo inside the 80% safe circle
// Android crops to; the others fill more of the square.
import sharp from "sharp";

const SVG = "public/logo/SH-logo.svg";
const BG = { r: 15, g: 16, b: 19, alpha: 1 }; // #0f1013, the manifest's background

/** Where the logo's weight sits, as fractions of its width and height. */
async function centreOfMass() {
  const { data, info } = await sharp(SVG, { density: 300 }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let sum = 0, sx = 0, sy = 0;
  for (let y = 0; y < info.height; y++)
    for (let x = 0; x < info.width; x++) {
      const a = data[(y * info.width + x) * 4 + 3];
      sum += a;
      sx += a * x;
      sy += a * y;
    }
  return { x: sx / sum / info.width, y: sy / sum / info.height, aspect: info.width / info.height };
}

const mass = await centreOfMass();

/** `size` px square; the logo `fill` of it tall, its centre of mass in the middle. */
async function icon(file, size, fill, background) {
  const h = Math.round(size * fill);
  const w = Math.round(h * mass.aspect);
  const logo = await sharp(SVG, { density: 1200 }).resize(w, h).png().toBuffer();
  const left = Math.round(size / 2 - mass.x * w);
  const top = Math.round(size / 2 - mass.y * h);
  await sharp({ create: { width: size, height: size, channels: 4, background } })
    .composite([{ input: logo, left, top }])
    .png()
    .toFile(`public/icons/${file}`);
}

const clear = { r: 0, g: 0, b: 0, alpha: 0 };
await icon("icon-192.png", 192, 0.84, clear);
await icon("icon-512.png", 512, 0.84, clear);
// Safe circle is 80% across: a house 0.56 tall (0.52 wide) stays inside it from its centre of mass.
await icon("maskable-192.png", 192, 0.56, BG);
await icon("maskable-512.png", 512, 0.56, BG);
await icon("apple-touch-icon.png", 180, 0.62, BG);
console.log(`centre of mass at ${(mass.x * 100).toFixed(1)}% across, ${(mass.y * 100).toFixed(1)}% down`);
