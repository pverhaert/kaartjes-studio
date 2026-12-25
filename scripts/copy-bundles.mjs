import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const rootDir = process.cwd();
const bundleDir = resolve(rootDir, 'src-tauri', 'target', 'release', 'bundle');
const outputDir = resolve(rootDir, 'releases');

const targets = [
  { dir: join(bundleDir, 'nsis'), ext: '.exe' },
  { dir: join(bundleDir, 'msi'), ext: '.msi' },
];

mkdirSync(outputDir, { recursive: true });

let copiedCount = 0;

for (const { dir, ext } of targets) {
  if (!existsSync(dir)) continue;

  for (const file of readdirSync(dir)) {
    if (!file.toLowerCase().endsWith(ext)) continue;

    const src = join(dir, file);
    const dest = join(outputDir, file);
    copyFileSync(src, dest);
    console.log(`Gekopieerd: ${file} -> releases/${file}`);
    copiedCount += 1;
  }
}

if (copiedCount === 0) {
  console.error(`Geen .exe of .msi installers gevonden in ${bundleDir}.`);
  process.exit(1);
}

console.log(`Klaar: ${copiedCount} bestand(en) gekopieerd naar releases/.`);
