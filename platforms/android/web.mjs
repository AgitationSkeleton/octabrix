// The game's files for the Android app (platforms/android/www/, which Capacitor puts in the app):
// the built client, client/dist (npm run build there first).
//
//   node web.mjs        (npm run web; npm run sync also copies them into android/)

import { cpSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', '..', 'client', 'dist');
const www = join(here, 'www');
if (!existsSync(join(dist, 'index.html'))) {
  console.error('client/dist is missing: run `npm run build` in client/ first');
  process.exit(1);
}
rmSync(www, { recursive: true, force: true });
mkdirSync(www, { recursive: true });
cpSync(dist, www, { recursive: true, filter: (src) => !src.endsWith('.map') });
console.log('platforms/android/www: client/dist');