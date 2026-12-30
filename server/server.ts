// Server online: menjalankan logika src/local-api.ts di server, data di data/db.json.
import { createServer } from 'node:http';
import { webcrypto } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';

process.env.TZ ||= 'Asia/Jakarta'; // WITA: Asia/Makassar
const DIR = process.env.DATA_DIR || new URL('../data', import.meta.url).pathname;
const FILE = `${DIR}/db.json`;
mkdirSync(DIR, { recursive: true });
let writeFailed = false;
Object.assign(globalThis, {
  window: { crypto: webcrypto },
  localStorage: {
    getItem: () => (existsSync(FILE) ? readFileSync(FILE, 'utf8') : null),
    setItem: (_: string, v: string) => {
      try { writeFileSync(`${FILE}.tmp`, v, { mode: 0o600 }); renameSync(`${FILE}.tmp`, FILE); }
      catch (e) { writeFailed = true; throw e; }
    },
  },
});
const { handle } = await import('../src/local-api.ts');

const { setup } = { setup: !(await handle('GET', '/auth/setup-status')).needsAdminSetup };
if (!setup) {
  const password = process.env.ADMIN_PASSWORD;
  if (!password || password.length < 10) throw new Error('Set ADMIN_PASSWORD (min. 10 karakter) untuk menjalankan pertama kali.');
  await handle('POST', '/auth/setup-admin', { name: 'Administrator', username: 'admin', password });
}

const html = () => readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  .replace('<head>', '<head><script>window.SIP_SERVER=true</script>');
const hits = new Map<string, { n: number; until: number }>();
let antre: Promise<unknown> = Promise.resolve(); // satu permintaan per waktu agar data tidak saling timpa

createServer(async (req, res) => {
  const send = (code: number, data: unknown) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data, (k, v) => (['pass_hash', 'pin_hash', 'salt'].includes(k) ? undefined : v)));
  };
  try {
    const url = req.url || '/';
    if (!url.startsWith('/api/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return void res.end(html());
    }
    const path = url.slice(4);
    // PIN 4–6 digit dan daftar username tidak aman untuk server publik.
    if (path.startsWith('/auth/pin-login')) return send(403, { message: 'Masuk dengan PIN dinonaktifkan di server. Gunakan kata sandi.' });
    if (path.startsWith('/auth/profiles')) return send(200, { profiles: [] });
    if (path.startsWith('/public/akun/')) {
      const ip = req.socket.remoteAddress || '';
      let h = hits.get(ip);
      if (!h || h.until < Date.now()) hits.set(ip, (h = { n: 0, until: Date.now() + 600_000 }));
      if (++h.n > Number(process.env.AKUN_LIMIT || 100)) return send(429, { message: 'Terlalu banyak permintaan. Coba lagi nanti.' });
    }
    let raw = '';
    for await (const c of req) { raw += c; if (raw.length > 20_000) return send(413, { message: 'Data terlalu besar.' }); }
    const token = req.headers.authorization?.replace(/^Bearer /, '');
    const job = antre.then(async () => {
      writeFailed = false;
      const out = await handle(req.method as 'GET', path, raw ? JSON.parse(raw) : null, token);
      if (writeFailed) throw new Error('Gagal menyimpan data');
      return out;
    });
    antre = job.catch(() => {});
    send(200, await job);
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (!status) console.error(e);
    send(status || 500, { message: status ? (e as Error).message : 'Terjadi kesalahan di server.' });
  }
}).listen(Number(process.env.PORT || 3000), () => console.log('SIP berjalan di port ' + (process.env.PORT || 3000)));
