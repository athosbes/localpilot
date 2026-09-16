#!/usr/bin/env node
// Stamps one version across package.json and manifest.json, so a release tag is the
// single source of truth. Run before `npm run build`.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const raw = process.argv[2];
if (!raw) {
  console.error('usage: node scripts/set-version.mjs <version>');
  process.exit(1);
}

// Accept both "1.2.3" and a "v1.2.3" git tag
const version = raw.replace(/^v/, '');
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`invalid version: ${raw} (expected x.y.z)`);
  process.exit(1);
}

for (const file of ['package.json', 'manifest.json']) {
  const path = join(root, file);
  const json = JSON.parse(await readFile(path, 'utf8'));
  json.version = version;
  await writeFile(path, `${JSON.stringify(json, null, 2)}\n`);
  console.log(`${file} -> ${version}`);
}
