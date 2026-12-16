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

fs.cpSync(path.join(root, 'assets'), path.join(outDir, 'assets'), { recursive: true });
console.log('Prepared Capacitor web assets in www/');
