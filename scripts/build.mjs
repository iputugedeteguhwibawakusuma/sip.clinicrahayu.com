// Mengompilasi src/local-api.ts (TypeScript) dan menyisipkannya ke index.html.
// Hasilnya tetap SATU file index.html yang bisa langsung diunggah ke GitHub Pages.
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';

const HTML = new URL('../index.html', import.meta.url);
const BEGIN = '/* BEGIN:LOCAL_API';
const END = '/* END:LOCAL_API */';

const result = await build({
  entryPoints: [new URL('../src/local-api.ts', import.meta.url).pathname],
  bundle: true,
  write: false,
  format: 'iife',
  globalName: 'LocalAPI',
  target: 'es2019',
  charset: 'utf8',
  legalComments: 'none',
});
const js = result.outputFiles[0].text.trimEnd().split('\n').map((l) => (l ? '      ' + l : l)).join('\n');

const html = readFileSync(HTML, 'utf8');
const a = html.indexOf(BEGIN);
const b = html.indexOf(END);
if (a === -1 || b === -1 || b < a) throw new Error('Penanda BEGIN/END:LOCAL_API tidak ditemukan di index.html');
const lineEnd = html.indexOf('\n', a) + 1;
writeFileSync(HTML, html.slice(0, lineEnd) + js + '\n      ' + html.slice(b));
console.log('index.html diperbarui dari src/local-api.ts (' + js.length + ' karakter)');
