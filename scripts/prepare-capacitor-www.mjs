import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, 'www');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

for (const file of ['index.html', 'shopkeeper.html', 'manifest.webmanifest', 'sw.js']) {
  const src = path.join(root, file);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing required web asset: ${file}`);
  }
  fs.copyFileSync(src, path.join(outDir, file));
}

for (const dir of ['assets', 'data', 'models']) {
  const srcDir = path.join(root, dir);
  if (!fs.existsSync(srcDir)) {
    throw new Error(`Missing required web directory: ${dir}`);
  }
  fs.cpSync(srcDir, path.join(outDir, dir), { recursive: true });
}
console.log('Prepared Capacitor web assets in www/ (assets, data, models)');
