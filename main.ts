// Sprout Keeper — make.fun entry program (Node 22, standard library only).
//
// The game lives in game/ beside this file: plain static files a desktop
// browser loads offline (game/index.html and its scripts, no library and no
// network request). This program hands it in: it copies game/ and
// screenshots/ into $MAKEFUN_OUTPUT_DIR (default /output) and writes
// /output/dossier.json, the summary the judge reads, with the vendored
// make.fun library (vendor/makefun-game.ts, copied from the kit unchanged).
//
// Serve the game locally with `node serve.ts`, then open http://localhost:8080.
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { closeSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDossier,
  DOSSIER_MAX_BYTES,
  DOSSIER_MAX_IMAGES,
  DossierError,
  GAME_PATH_MAX_BYTES,
  INDEX_HTML_MAX_BYTES,
  type DossierCaps,
} from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// The scorer's own caps: only text_max_bytes shapes the dossier bytes; the
// others refuse an entry the scorer would refuse (more than 4 screenshots or
// one over 256 KiB; more than 993 files in game/ or 48 MiB of game files, or
// a path under game/ over 1000 bytes).
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  // buildDossier stops at its first refusal; print every one we can find
  // ourselves, each with the path and the cap it is over, and exit 1.
  console.error(refusalReport(out, err));
  process.exitCode = 1;
}

// ---- refusal reporting (my own walk of the entry, mirroring buildDossier)
//
// Every refusal buildDossier would make of the entry directory, one line
// each: a cap with the path over it and what was measured, or another rule a
// file breaks. Reads only directory listings and each screenshot's first
// 8 bytes.

function refusalReport(dir: string, err: Error): string {
  const found: string[] = [];
  const n = (v: number): string => v.toLocaleString('en-US');
  const isDir = (path: string): boolean => {
    try { return lstatSync(path).isDirectory(); } catch { return false; }
  };
  const list = (path: string, shown: string) => {
    try { return readdirSync(path, { withFileTypes: true }); }
    catch { found.push(`dossier: ${shown} cannot be read`); return []; }
  };

  // game/: every entry, files summed, paths measured in bytes.
  const gameDir = join(dir, 'game');
  if (!isDir(gameDir)) {
    found.push('dossier: game/ is missing or not a directory (it holds the static game, index.html at its root)');
  } else {
    let entries = 0;
    let totalBytes = 0;
    const stack: string[] = [''];
    let indexBytes: number | undefined;
    while (stack.length > 0) {
      const rel = stack.pop()!;
      for (const e of list(rel === '' ? gameDir : join(gameDir, rel), rel === '' ? 'game/' : `game/${rel}/`)) {
        const path = rel === '' ? e.name : `${rel}/${e.name}`;
        if (Buffer.byteLength(path) > GAME_PATH_MAX_BYTES) {
          found.push(`dossier cap: game/${path} is a path of ${n(Buffer.byteLength(path))} bytes (max ${n(GAME_PATH_MAX_BYTES)})`);
        }
        entries++;
        const st = lstatSync(join(gameDir, path));
        if (st.isDirectory()) stack.push(path);
        else if (st.isFile()) {
          totalBytes += st.size;
          if (path === 'index.html') indexBytes = st.size;
        } else {
          found.push(`dossier: game/${path} is a symbolic link or special file (game/ holds plain files and directories only)`);
        }
      }
    }
    if (entries > caps.game_max_files!) {
      found.push(`dossier cap: game/ has ${n(entries)} files and directories (max ${n(caps.game_max_files!)})`);
    }
    if (totalBytes > caps.game_max_bytes!) {
      found.push(`dossier cap: game/'s files come to ${n(totalBytes)} bytes (max ${n(caps.game_max_bytes!)})`);
    }
    if (indexBytes === undefined) found.push('dossier: game/index.html is missing (the page a browser opens, at game/\'s root)');
    else if (indexBytes > INDEX_HTML_MAX_BYTES) {
      found.push(`dossier cap: game/index.html is ${n(indexBytes)} bytes (max ${n(INDEX_HTML_MAX_BYTES)})`);
    }
  }

  // screenshots/: plain files, name order, first by name is the cover.
  const shotsDir = join(dir, 'screenshots');
  const maxShots = Math.min(caps.screenshots?.max ?? DOSSIER_MAX_IMAGES, DOSSIER_MAX_IMAGES);
  const maxShotBytes = Math.min(caps.screenshots?.max_bytes ?? DOSSIER_MAX_BYTES, DOSSIER_MAX_BYTES);
  if (!isDir(shotsDir)) {
    found.push('dossier: screenshots/ is missing or not a directory (it holds your PNG or JPEG screenshots, the first by name the cover)');
  } else {
    const shots = list(shotsDir, 'screenshots/')
      .filter((e) => e.isFile() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort();
    if (shots.length === 0) found.push('dossier: screenshots/ holds no image (the first by name is the cover)');
    if (shots.length > maxShots) {
      found.push(`dossier cap: screenshots/ has ${n(shots.length)} files (max ${n(maxShots)}): ${shots.join(', ')}`);
    }
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const name of shots) {
      const path = join(shotsDir, name);
      if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(name)) {
        found.push(`dossier: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters, not starting with . or -`);
      }
      const bytes = lstatSync(path).size;
      if (bytes > maxShotBytes) {
        found.push(`dossier cap: screenshots/${name} is ${n(bytes)} bytes (max ${n(maxShotBytes)})`);
      }
      const head = Buffer.alloc(8);
      const fd = openSync(path, 'r');
      try { readSync(fd, head, 0, 8, 0); } finally { closeSync(fd); }
      if (!head.equals(png) && !(head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff)) {
        found.push(`dossier: screenshots/${name} is neither a PNG nor a JPEG (screenshots/ holds only the images)`);
      }
    }
  }

  if (found.length === 0) return `main.ts: no dossier.json written: ${err.message}`;
  return [
    `main.ts: no dossier.json written: buildDossier refuses this entry (${found.length === 1 ? '1 reason' : `${found.length} reasons`}):`,
    ...found.map((line) => `  ${line}`),
    `(buildDossier stopped at the first it met: ${err.message})`,
  ].join('\n');
}
