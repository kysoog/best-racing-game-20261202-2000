// Hands Vulture Mesa in: the static game/ tree and the four renders are copied to the output
// directory and summarised in dossier.json, the file the judge reads. Node 22, standard library
// only, erasable TypeScript, so it runs as `node main.ts` with no flags and no install.
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
//
// Outside the grader's container MAKEFUN_OUTPUT_DIR stands in for /output. The entry is checked
// here first, against the scorer's own caps, so a broken entry fails in this session with a
// readable reason instead of failing inside the scorer with a dossier nobody wrote.

import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError } from './vendor/makefun-game.ts';
import type { DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The scorer's caps, from the gate's gate.json. text_max_bytes shapes the dossier's text; the
// others only refuse an entry the scorer would refuse.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

// The caps the entry is held to, each with the number the scorer would use.
const maxScreenshots = caps.screenshots?.max ?? 4;
const maxShotBytes = caps.screenshots?.max_bytes ?? 262144;
const maxGameFiles = caps.game_max_files ?? 993;
const maxGameBytes = caps.game_max_bytes ?? 50331648;
const maxGamePathBytes = caps.game_path_max_bytes ?? 1000;

/** One file under game/, by path relative to game/ and its size in bytes. */
interface GameFile {
  path: string;
  bytes: number;
}

/** Print why the entry is not good enough and stop with a non-zero status. */
function refuse(reason: string): never {
  console.error(`main.ts: ${reason}`);
  process.exit(1);
}

/** Every plain file under a directory, by path relative to it, with its size in bytes. */
function walkFiles(root: string): { files: GameFile[]; directories: number } {
  const found: GameFile[] = [];
  let directories = 0;
  const stack: string[] = [''];
  while (stack.length > 0) {
    const rel = stack.pop() ?? '';
    const dir = rel === '' ? root : join(root, rel);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = rel === '' ? entry.name : `${rel}/${entry.name}`;
      const stat = lstatSync(join(root, path));
      if (stat.isDirectory()) {
        directories += 1;
        stack.push(path);
      } else if (stat.isFile()) {
        found.push({ path, bytes: stat.size });
      } else {
        refuse(`game/${path} is a link or a special file: game/ holds plain files and directories only`);
      }
    }
  }
  return { files: found, directories };
}

/** Whether a file's first bytes are a PNG or a JPEG header. */
function isImage(bytes: Uint8Array): boolean {
  const png = bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const jpeg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return png || jpeg;
}

// ---- the entry, checked before anything is copied -----------------------------------------------

const gameDir = join(here, 'game');
if (!existsSync(gameDir) || !lstatSync(gameDir).isDirectory()) {
  refuse('game/ is missing: the game is the directory of static files beside this file');
}
const indexPath = join(gameDir, 'index.html');
if (!existsSync(indexPath) || !lstatSync(indexPath).isFile()) {
  refuse("game/index.html is missing: it is the page a browser opens, at game/'s root");
}

const game = walkFiles(gameDir);
const gameFiles = game.files;
const gameBytes = gameFiles.reduce((sum, file) => sum + file.bytes, 0);
// The scorer counts every entry under game/, files and directories alike.
const gameEntries = gameFiles.length + game.directories;
if (gameEntries > maxGameFiles) {
  refuse(`game/ holds ${gameEntries} files and directories, over the ${maxGameFiles} the scorer allows`);
}
if (gameBytes > maxGameBytes) {
  refuse(`game/ comes to ${gameBytes} bytes, over the ${maxGameBytes} the scorer allows`);
}
for (const file of gameFiles) {
  const pathBytes = Buffer.byteLength(file.path);
  if (pathBytes > maxGamePathBytes) {
    refuse(`game/${file.path} is a path of ${pathBytes} bytes, over the ${maxGamePathBytes} allowed`);
  }
}

const shotsDir = join(here, 'screenshots');
if (!existsSync(shotsDir) || !lstatSync(shotsDir).isDirectory()) {
  refuse('screenshots/ is missing: an entry hands in 3 or 4 renders of the game, the first by name the cover');
}
const shots = readdirSync(shotsDir, { withFileTypes: true })
  .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
  .map((entry) => entry.name)
  .sort();
if (shots.length === 0) {
  refuse('screenshots/ holds no image: an entry hands in 3 or 4 renders of the game, the first by name the cover');
}
if (shots.length > maxScreenshots) {
  refuse(`screenshots/ holds ${shots.length} files, over the ${maxScreenshots} the scorer allows`);
}
let shotBytes = 0;
for (const name of shots) {
  const bytes = readFileSync(join(shotsDir, name));
  shotBytes += bytes.length;
  if (bytes.length > maxShotBytes) {
    refuse(`screenshots/${name} is ${bytes.length} bytes, over the ${maxShotBytes} the scorer allows`);
  }
  if (!isImage(bytes)) {
    refuse(`screenshots/${name} is neither a PNG nor a JPEG: screenshots/ holds only the renders`);
  }
}

// ---- the copy -------------------------------------------------------------------------------------

rmSync(join(out, 'game'), { recursive: true, force: true });
rmSync(join(out, 'screenshots'), { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(gameDir, join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
for (const name of shots) {
  cpSync(join(shotsDir, name), join(out, 'screenshots', name));
}

// ---- the dossier ----------------------------------------------------------------------------------

let dossier: Uint8Array;
try {
  dossier = buildDossier(out, caps);
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`main.ts: buildDossier refuses this entry: ${err.message}`);
    process.exit(1);
  }
  throw err;
}
writeFileSync(join(out, 'dossier.json'), dossier);

console.log(`game/: ${gameEntries} entries (${gameFiles.length} files, ${game.directories} directories), ${gameBytes} bytes`);
console.log(`screenshots/: ${shots.length} images, ${shotBytes} bytes (${shots.join(', ')})`);
console.log(`dossier.json: ${dossier.length} bytes in ${out}`);
