// Makes the showcase's Civil 3D drawings again, on a Windows computer that has
// Civil 3D 2027:
//
//   node showcase/civil3d/make.mjs
//
// Building a book (showcase/build.ts) writes the list of what its drawing
// holds to civil3d/<name>.list.txt in the work folder. This compiles
// BaseDrawing.cs with the compiler that comes with Windows, has Civil 3D's
// console make each drawing from its list, and keeps the drawing here with
// the checksum of the list it was made from, which the book checks.
//
// Civil 3D runs in a profile of its own under the work folder (/isolate), so
// none of the settings of whoever uses this computer are read or changed; the
// one folder trusted there is the one the compiled command is in.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const WORK = resolve(process.env.SHOWCASE_DIR ?? 'C:/code/OpenFieldView-showcase', 'civil3d');
const CAD = 'C:/Program Files/Autodesk/AutoCAD 2027';
const NET = 'C:/Program Files/dotnet/shared/Microsoft.NETCore.App';
const TEMPLATE = resolve(process.env.LOCALAPPDATA, 'Autodesk/C3D 2027/enu/Template/_Autodesk Civil 3D (Imperial) NCS.dwt');

mkdirSync(WORK, { recursive: true });
const net = resolve(NET, readdirSync(NET).filter((v) => v.startsWith('10.')).sort().at(-1));
const dll = resolve(WORK, 'BaseDrawing.dll');
execFileSync(
  'C:/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe',
  [
    ...['-nologo', '-noconfig', '-nostdlib+', '-target:library', '-platform:x64', `-out:${dll}`],
    ...['System.Private.CoreLib', 'System.Runtime', 'System.Collections', 'System.Linq.Expressions'].map((n) => `-r:${resolve(net, `${n}.dll`)}`),
    ...['accoremgd', 'acdbmgd', 'ACA/AecBaseMgd', 'C3D/AeccDbMgd'].map((n) => `-r:${resolve(CAD, `${n}.dll`)}`),
    resolve(HERE, 'BaseDrawing.cs'),
  ],
  { stdio: 'inherit' },
);

for (const file of readdirSync(WORK).filter((f) => f.endsWith('.list.txt'))) {
  const name = file.replace('.list.txt', '');
  const list = resolve(WORK, file);
  const out = resolve(WORK, `${name}.dwg`);
  rmSync(out, { force: true });
  const slashes = (p) => p.replace(/\\/g, '/');
  const script = resolve(WORK, `${name}.scr`);
  writeFileSync(
    script,
    [
      `(setvar "TRUSTEDPATHS" "${slashes(WORK).replace(/\//g, '\\\\')}")`,
      `(command "_.NETLOAD" "${slashes(dll)}")`,
      // The pictures of its objects that Civil 3D keeps in the drawing are what other programs draw.
      '(setvar "PROXYGRAPHICS" 1)',
      'OFVBASE',
      slashes(list),
      '(command "_.REGENALL")',
      '(command "_.ZOOM" "_E")',
      `(command "_.SAVEAS" "2018" "${slashes(out)}")`,
      '',
    ].join('\r\n'),
  );
  const said = execFileSync(
    resolve(CAD, 'accoreconsole.exe'),
    ['/i', TEMPLATE, '/s', script, '/product', 'C3D', '/language', 'en-US', '/isolate', 'ofvshow', resolve(WORK, 'profile')],
    { timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 },
  )
    .toString('utf8')
    .replace(/\0/g, '');
  writeFileSync(resolve(WORK, `${name}.log`), said);
  if (!said.includes('OFVBASE done') || !existsSync(out)) throw new Error(`Civil 3D did not make ${name}.dwg: see ${resolve(WORK, `${name}.log`)}`);
  copyFileSync(out, resolve(HERE, `${name}.dwg`));
  writeFileSync(resolve(HERE, `${name}.sha1`), `${createHash('sha1').update(readFileSync(list)).digest('hex')}\n`);
  console.log(`${name}.dwg made`);
}
