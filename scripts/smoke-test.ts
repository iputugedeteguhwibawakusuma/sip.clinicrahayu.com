// Uji alur backend: `npm test` (Node 22.6+). Tidak butuh browser.
import { webcrypto } from 'node:crypto';
import assert from 'node:assert/strict';

const store: Record<string, string> = {};
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } },
  window: { crypto: webcrypto },
});
const { handle } = await import('../src/local-api.ts');

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const senin = new Date();
while (senin.getDay() !== 1 || senin <= new Date()) senin.setDate(senin.getDate() + 1);
const tg = iso(senin);

const call = (m: 'GET' | 'POST' | 'PUT' | 'DELETE', p: string, b?: object, t?: string) => handle(m, p, b, t);
const status = async (p: Promise<unknown>) => { try { await p; return 200; } catch (e) { return (e as { status: number }).status; } };

const setup = await call('POST', '/auth/setup-admin', { name: 'Admin', username: 'admin', password: 'rahasia1', pin: '1234' });
const t = setup.token as string;
assert.equal(await status(call('POST', '/auth/login', { username: 'admin', password: 'salah' })), 401);
assert.ok((await call('POST', '/auth/pin-login', { username: 'admin', pin: '1234' })).token);

const prak = (await call('GET', `/master/dokter-praktik?poliklinik_id=1&tanggal=${tg}`, undefined, t)).dokter as { id: number }[];
assert.ok(prak.length > 0);
const body = { nik: '3201010101010001', nama: 'Budi', tanggal_lahir: '1990-01-01', jenis_kelamin: 'L', poliklinik_id: 1,
  dokter_id: prak[0].id, tanggal_kunjungan: tg, jenis_penjamin: 'bpjs', no_bpjs: '1234567890123', no_rujukan: 'R1' };
const reg = (await call('POST', '/pendaftaran/pasien-baru', body, t)).pendaftaran as { nomor_antrean: string; no_rm: string };
assert.equal(reg.nomor_antrean, 'UM-001');
assert.equal(reg.no_rm, 'RM-000001');
assert.equal(await status(call('POST', '/pendaftaran/pasien-baru', body, t)), 409);

const panggil = await call('POST', '/antrean/panggil', { poliklinik_id: 1, tanggal: tg }, t);
assert.equal((panggil.antrean as { status: string }).status, 'dipanggil');
const selesai = await call('POST', '/antrean/1/selesai', undefined, t);
assert.equal((selesai.antrean as { status: string }).status, 'selesai');

const lap = await call('GET', `/laporan?tanggal_awal=${tg}&tanggal_akhir=${tg}&periode=mingguan`, undefined, t);
assert.equal((lap.summary as { total_kunjungan: number }).total_kunjungan, 1);

await call('POST', '/users', { name: 'P', username: 'petugas', password: 'abcdef', role: 'petugas' }, t);
const pt = (await call('POST', '/auth/login', { username: 'petugas', password: 'abcdef' })).token as string;
assert.equal(await status(call('GET', '/users', undefined, pt)), 403);
assert.equal(await status(call('GET', '/users', undefined, 'token-palsu')), 401);
// jadwal contoh tersedia setiap hari (termasuk Minggu)
const minggu = new Date(); while (minggu.getDay() !== 0 || minggu <= new Date()) minggu.setDate(minggu.getDate() + 1);
const prakMinggu = (await call('GET', `/master/dokter-praktik?poliklinik_id=2&tanggal=${iso(minggu)}`, undefined, t)).dokter as unknown[];
assert.equal(prakMinggu.length, 2);

// pembatas percobaan login: 5 kali gagal -> 429
for (let i = 0; i < 5; i++) await status(call('POST', '/auth/login', { username: 'petugas', password: 'salah' }));
assert.equal(await status(call('POST', '/auth/login', { username: 'petugas', password: 'abcdef' })), 429);

// portal pasien: cek antrean, verifikasi, batal
const akun = { nik: body.nik, tanggal_lahir: body.tanggal_lahir, password: 'sandipasien' };
const pk = (await call('POST', '/public/akun/daftar', akun)).token as string;
assert.equal(await status(call('POST', '/public/akun/daftar', akun)), 409);
assert.equal(await status(call('POST', '/public/akun/masuk', { ...akun, password: 'salah' })), 401);
assert.equal(await status(call('POST', '/public/pasien/saya', {})), 401);
assert.equal(await status(call('GET', '/users', undefined, pk)), 401);
const reg2 = (await call('POST', '/public/pasien/daftar', { ...body, poliklinik_id: 2, dokter_id: 3, jenis_penjamin: 'umum' }, pk)).pendaftaran as { id: number };
assert.equal((await call('POST', '/public/pasien/saya', {}, pk)).no_rm, 'RM-000001');
assert.equal(((await call('GET', '/pendaftaran/online', undefined, t)).pendaftaran as { sumber?: string }[]).filter((x) => x.sumber === 'online').length, 1);
assert.equal(await status(call('GET', '/pendaftaran/online', undefined, pk)), 401);
assert.equal(await status(call('POST', '/public/pasien/batal', { id: 1 }, pk)), 409);
assert.equal(await status(call('POST', '/public/pasien/batal', { id: reg2.id }, pk)), 200);

// jam praktik 14.00–21.30, berlaku untuk umum dan BPJS
const Asli = Date;
const setJam = (h: number, m: number) => {
  const tetap = new Asli(senin); tetap.setHours(h, m, 0, 0);
  globalThis.Date = class extends Asli {
    constructor(...a: unknown[]) { super(...((a.length ? a : [tetap.getTime()]) as [number])); }
    static now() { return tetap.getTime(); }
  } as DateConstructor;
};
let n = 0;
for (const pen of ['umum', 'bpjs']) {
  for (const [h, m, harap] of [[13, 0, 200], [21, 29, 200], [21, 30, 400]]) {
    setJam(h, m);
    const masuk = (await call('POST', '/auth/login', { username: 'admin', password: 'rahasia1' })).token as string;
    const pasienUji = { ...body, nik: `32010101010100${10 + n++}`, jenis_penjamin: pen };
    assert.equal(await status(call('POST', '/pendaftaran/pasien-baru', pasienUji, masuk)), harap, `${pen} ${h}:${m}`);
  }
}
// check-in: pasien online tidak bisa dipanggil sebelum check-in
setJam(13, 0);
const ci = (await call('POST', '/auth/login', { username: 'admin', password: 'rahasia1' })).token as string;
const dbx = JSON.parse(store['sip_klinik_rahayu_db_v1']);
const tunggu = dbx.kunjungan.find((v: { status: string; tanggal_kunjungan: string }) => v.status === 'menunggu' && v.tanggal_kunjungan === tg);
tunggu.waktu_checkin = null;
store['sip_klinik_rahayu_db_v1'] = JSON.stringify(dbx);
assert.equal(await status(call('POST', `/antrean/${tunggu.id}/panggil`, undefined, ci)), 409);
assert.equal(await status(call('POST', '/antrean/checkin', { id: tunggu.id }, ci)), 200);
assert.equal(await status(call('POST', `/antrean/${tunggu.id}/panggil`, undefined, ci)), 200);
// sesi pagi tertutup setelah 14.00; sesi sore masih bisa dipilih
for (const [i, pen] of ['umum', 'bpjs'].entries()) {
  setJam(15, 0);
  const s = (await call('POST', '/auth/login', { username: 'admin', password: 'rahasia1' })).token as string;
  const p = { ...body, nik: `320101010101002${i}`, jenis_penjamin: pen };
  assert.equal(await status(call('POST', '/pendaftaran/pasien-baru', { ...p, jam_mulai: '08:00' }, s)), 400);
  const ok = (await call('POST', '/pendaftaran/pasien-baru', { ...p, jam_mulai: '14:00' }, s)).pendaftaran as { dokter_nama: string };
  assert.match(ok.dokter_nama, /14:00–21:30/);
}
globalThis.Date = Asli;

// data lama dimigrasikan ke jam baru
const lama = JSON.parse(store['sip_klinik_rahayu_db_v1']);
lama.jam_versi = 1; lama.jadwal = [{ id: 1, dokter_id: 1, hari: 1, jam_mulai: '14:00', jam_selesai: '21:30' }];
store['sip_klinik_rahayu_db_v1'] = JSON.stringify(lama);
await call('GET', '/auth/setup-status');
const baru = JSON.parse(store['sip_klinik_rahayu_db_v1']).jadwal as { jam_mulai: string }[];
assert.deepEqual(baru.map((j) => j.jam_mulai), ['08:00', '14:00']);

// jadwal 24 jam, termasuk sif lewat tengah malam (Minggu -> Senin)
const adm = (await call('POST', '/auth/login', { username: 'admin', password: 'rahasia1' })).token as string;
await call('POST', '/jadwal', { dokter_id: 2, hari: 7, jam_mulai: '21:30', jam_selesai: '08:00' }, adm);
await call('POST', '/jadwal', { dokter_id: 3, hari: 2, jam_mulai: '00:00', jam_selesai: '00:00' }, adm);
const semua = JSON.parse(store['sip_klinik_rahayu_db_v1']).jadwal as { dokter_id: number; hari: number; jam_mulai: string; jam_selesai: string }[];
const ada = (d: number, h: number, m: string, n: string) => semua.some((j) => j.dokter_id === d && j.hari === h && j.jam_mulai === m && j.jam_selesai === n);
assert.ok(ada(2, 7, '21:30', '23:59') && ada(2, 1, '00:00', '08:00') && ada(3, 2, '00:00', '23:59'));
assert.equal(await status(call('POST', '/jadwal', { dokter_id: 1, hari: 1, jam_mulai: '09:00', jam_selesai: '09:00' }, adm)), 400);

// rekam medis dan kasir
const kid = (await call('POST', '/pendaftaran/pasien-baru', { ...body, nik: '3201010101010099', jenis_penjamin: 'umum' }, adm)).pendaftaran as { id: number };
assert.equal(await status(call('POST', '/antrean/rekam', { id: kid.id, keluhan: 'Demam' }, adm)), 400);
assert.equal(await status(call('POST', '/antrean/rekam', { id: kid.id, keluhan: 'Demam', diagnosis: 'ISPA' }, adm)), 200);
assert.equal(await status(call('POST', '/antrean/bayar', { id: kid.id, biaya: 50000 }, adm)), 200);
assert.equal(await status(call('POST', '/antrean/bayar', { id: kid.id, biaya: 50000 }, adm)), 409);

// data rusak tidak ditimpa diam-diam
store['sip_klinik_rahayu_db_v1'] = '{rusak';
assert.equal(await status(call('GET', '/auth/setup-status')), 500);

console.log('Semua uji backend lulus.');
