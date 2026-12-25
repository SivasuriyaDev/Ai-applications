import fs from 'fs';
import path from 'path';

const rootDir = path.resolve(import.meta.dirname, '..');
const seedDir = path.join(rootDir, 'android', 'app', 'src', 'main', 'assets', 'seed');

fs.mkdirSync(seedDir, { recursive: true });

const filesToCopy = [
  {
    src: path.join(rootDir, 'src', 'movies', 'data', 'tamilMasterCatalog.json'),
    dest: path.join(seedDir, 'tamilMasterCatalog.json'),
  },
  {
    src: path.join(rootDir, 'data', 'tamil-master-db-updates.json'),
    dest: path.join(seedDir, 'tamil-master-db-updates.json'),
  },
  {
    src: path.join(rootDir, 'data', 'movies-home.json'),
    dest: path.join(seedDir, 'movies-home.json'),
  },
  {
    src: path.join(rootDir, 'data', 'live-tv-channels.json'),
    dest: path.join(seedDir, 'live-tv-channels.json'),
  },
  {
    src: path.join(rootDir, 'data', 'movie-link-index.json'),
    dest: path.join(seedDir, 'movie-link-index.json'),
  },
  {
    src: path.join(rootDir, 'data', 'active-mirrors.json'),
    dest: path.join(seedDir, 'active-mirrors.json'),
  },
];

let copied = 0;
for (const entry of filesToCopy) {
  if (fs.existsSync(entry.src)) {
    fs.copyFileSync(entry.src, entry.dest);
    copied++;
    const sizeKb = Math.round(fs.statSync(entry.dest).size / 1024);
    console.log(`[android-seed] Synced ${path.basename(entry.dest)} (${sizeKb} KB)`);
  }
}

console.log(`[android-seed] Ready (${copied} seed bundles checked).`);
