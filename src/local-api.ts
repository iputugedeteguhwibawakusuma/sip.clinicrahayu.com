/**
 * Backend lokal SIP Klinik Pratama Rahayu (pengganti Express + SQLite).
 * Seluruh logika server berjalan di browser dan disimpan di localStorage.
 */
import type {
  ApiResult, Body, Database, Dokter, HttpMethod, Jadwal, JenisPasien, Kunjungan, KunjunganDetail,
  Pasien, Poliklinik, PublicUser, Query, SeqKey, Stats, User,
} from './types';

const MAX_HARI_DAFTAR = 14;
const DB_KEY = 'sip_klinik_rahayu_db_v1';
const SESI = [['08:00', '14:00'], ['14:00', '21:30']] as const; // pagi, siang–malam

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

let memDb: string | null = null;
const loginFails: Record<string, { n: number; until: number }> = {};
const MAX_FAILS = 5;
const LOCK_MS = 30_000;

/* ---------- utilitas ---------- */
const fail = (status: number, msg: string): never => { throw new ApiError(msg, status); };
const pad = (n: number | string, w = 2): string => String(n).padStart(w, '0');
const isoDate = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = (): string => isoDate(new Date());
const nowStamp = (): string => {
  const d = new Date();
  return `${isoDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
const isoWeekday = (s: string): number => new Date(`${s}T00:00:00`).getDay() || 7;
const validDate = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(`${s}T00:00:00`).getTime());
const str = (v: unknown): string => String(v == null ? '' : v).trim();
const flag = (v: unknown): 0 | 1 => (v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0);
const validPin = (p: unknown): boolean => /^\d{4,6}$/.test(String(p ?? ''));
const USERNAME_RE = /^[A-Za-z0-9._-]{3,30}$/;
const USERNAME_MSG = 'Nama wajib diisi dan username 3–30 karakter (huruf, angka, titik, garis).';

function find<T extends { id: number }>(arr: T[], id: unknown): T | null {
  const n = Number(id);
  return arr.find((x) => x.id === n) ?? null;
}
function nextId(db: Database, k: SeqKey): number {
  db.seq[k] = (db.seq[k] || 0) + 1;
  return db.seq[k];
}

/* ---------- penyimpanan ---------- */
function seed(): Database {
  const db: Database = {
    v: 1, jam_versi: 2, seq: { user: 0, poli: 0, dokter: 0, jadwal: 0, pasien: 0, kunjungan: 0 },
    users: [], sessions: {}, poliklinik: [], dokter: [], jadwal: [], pasien: [], kunjungan: [],
  };
  ([['UM', 'Poli Umum'], ['GG', 'Poli Gigi'], ['KIA', 'Poli KIA']] as const).forEach(([kode, nama]) => {
    db.poliklinik.push({ id: nextId(db, 'poli'), kode, nama, aktif: 1 });
  });
  ([[1, 'dr. Ayu Lestari'], [1, 'dr. Bagus Pratama'], [2, 'drg. Citra Dewi'], [3, 'dr. Dian Kusuma, Sp.OG']] as const)
    .forEach(([poli, nama]) => {
      const d: Dokter = { id: nextId(db, 'dokter'), poliklinik_id: poli, nama, no_telepon: '', aktif: 1 };
      db.dokter.push(d);
      for (let hari = 1; hari <= 7; hari++) { // setiap hari, dua sesi
        SESI.forEach(([jam_mulai, jam_selesai]) => db.jadwal.push({ id: nextId(db, 'jadwal'), dokter_id: d.id, hari, jam_mulai, jam_selesai }));
      }
    });
  return db;
}
function save(db: Database): void {
  const s = JSON.stringify(db);
  memDb = s;
  try { localStorage.setItem(DB_KEY, s); } catch { /* penyimpanan penuh / diblokir: tetap pakai memori */ }
}
function load(): Database {
  let raw: string | null = null;
  try { raw = localStorage.getItem(DB_KEY); } catch { raw = null; }
  raw = raw ?? memDb;
  if (raw) {
    try {
      const db = JSON.parse(raw) as Database;
      if (db && db.v === 1 && Array.isArray(db.users) && Array.isArray(db.kunjungan)) {
        if (db.jam_versi !== 2) { // sekali saja: setiap hari praktik dokter menjadi dua sesi
          const hariDokter = new Map(db.jadwal.map((j) => [`${j.dokter_id}-${j.hari}`, j]));
          db.jadwal = [];
          hariDokter.forEach(({ dokter_id, hari }) => SESI.forEach(([jam_mulai, jam_selesai]) =>
            db.jadwal.push({ id: nextId(db, 'jadwal'), dokter_id, hari, jam_mulai, jam_selesai })));
          db.jam_versi = 2;
          save(db);
        }
        return db;
      }
    } catch { /* jatuh ke error di bawah */ }
    // Jangan menimpa data yang rusak secara diam-diam: biarkan pengguna memutuskan (coba lagi / reset).
    return fail(500, 'Data lokal aplikasi di browser ini rusak atau tidak dapat dibaca.');
  }
  const db = seed();
  save(db);
  return db;
}

/* ---------- keamanan ---------- */
function rand(n: number): string {
  const a = new Uint8Array(n);
  window.crypto.getRandomValues(a);
  return Array.from(a, (b) => pad(b.toString(16))).join('');
}
async function hash(secret: string, salt: string): Promise<string> {
  const text = `${salt}:${secret}`;
  if (window.crypto?.subtle) {
    const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf), (b) => pad(b.toString(16))).join('');
  }
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return `x${(h >>> 0).toString(16)}`;
}
async function setSecret(u: User, field: 'pass_hash' | 'pin_hash', secret: string): Promise<void> {
  u.salt = u.salt || rand(8);
  u[field] = await hash(secret, u.salt);
}
const publicUser = (u: User): PublicUser => ({
  id: u.id, name: u.name, username: u.username, role: u.role, aktif: u.aktif, has_pin: !!u.pin_hash,
});
function newSession(db: Database, user: User, remember: boolean): string {
  const now = Date.now();
  Object.keys(db.sessions).forEach((t) => { if (db.sessions[t].exp < now) delete db.sessions[t]; });
  const token = rand(24);
  db.sessions[token] = { uid: user.id, exp: now + (remember ? 30 * 864e5 : 12 * 36e5) };
  return token;
}
function sessionUser(db: Database, token?: string | null): User | null {
  const s = token ? db.sessions[token] : undefined;
  if (!s || s.exp < Date.now()) return null;
  const u = find(db.users, s.uid);
  return u && u.aktif === 1 ? u : null;
}

/* ---------- helper data ---------- */
function enrich(db: Database, v: Kunjungan): KunjunganDetail {
  const p = find(db.pasien, v.pasien_id), po = find(db.poliklinik, v.poliklinik_id), d = find(db.dokter, v.dokter_id);
  return {
    ...v, no_rm: p?.no_rm, nama_pasien: p?.nama, nik: p?.nik, jenis_kelamin: p?.jenis_kelamin,
    poliklinik_kode: po?.kode, poliklinik_nama: po?.nama, dokter_nama: (d?.nama) + (v.sesi ? ` · sesi ${v.sesi}` : ''),
  };
}
function counters(db: Database, tgl: string, poliId: number): { urut: number; urutPoli: number } {
  let urut = 0, urutPoli = 0;
  db.kunjungan.forEach((v) => {
    if (v.tanggal_kunjungan !== tgl) return;
    urut = Math.max(urut, v.urutan_harian);
    if (v.poliklinik_id === Number(poliId)) urutPoli = Math.max(urutPoli, v.urutan_poli);
  });
  return { urut: urut + 1, urutPoli: urutPoli + 1 };
}
const noKunjungan = (tgl: string, urut: number): string => `${tgl.replace(/-/g, '')}-${pad(urut, 3)}`;
const noRm = (n: number): string => `RM-${pad(n, 6)}`;
function makeStats(rows: Kunjungan[]): Stats {
  const s: Stats = { total: 0, baru: 0, lama: 0, umum: 0, bpjs: 0, selesai: 0 };
  rows.forEach((v) => {
    s.total++;
    s[v.jenis_pasien === 'baru' ? 'baru' : 'lama']++;
    s[v.jenis_penjamin === 'bpjs' ? 'bpjs' : 'umum']++;
    if (v.status === 'selesai') s.selesai++;
  });
  return s;
}
function filterVisits(db: Database, f: Query, tgl1: string, tgl2: string): KunjunganDetail[] {
  const q = str(f.q).toLowerCase();
  return db.kunjungan
    .filter((v) => {
      if (v.tanggal_kunjungan < tgl1 || v.tanggal_kunjungan > tgl2) return false;
      if (f.poliklinik_id && v.poliklinik_id !== Number(f.poliklinik_id)) return false;
      if (f.jenis_pasien && v.jenis_pasien !== f.jenis_pasien) return false;
      if (f.jenis_penjamin && v.jenis_penjamin !== f.jenis_penjamin) return false;
      if (f.status && v.status !== f.status) return false;
      return true;
    })
    .map((v) => enrich(db, v))
    .filter((v) => !q || [v.nama_pasien, v.no_rm, v.nik, v.no_bpjs, v.nomor_antrean, v.no_kunjungan]
      .some((x) => String(x ?? '').toLowerCase().includes(q)))
    .sort((a, b) => (a.tanggal_kunjungan === b.tanggal_kunjungan
      ? a.urutan_harian - b.urutan_harian
      : a.tanggal_kunjungan < b.tanggal_kunjungan ? -1 : 1));
}
function weekLabel(s: string): string {
  const d = new Date(`${s}T00:00:00`);
  d.setDate(d.getDate() + 4 - (d.getDay() || 7));
  const y0 = new Date(d.getFullYear(), 0, 1);
  return `${d.getFullYear()}-W${pad(Math.ceil(((d.getTime() - y0.getTime()) / 864e5 + 1) / 7))}`;
}

/* ---------- pendaftaran kunjungan ---------- */
function createVisit(db: Database, pasien: Pasien, b: Body, jenis: JenisPasien): KunjunganDetail {
  const poli = find(db.poliklinik, b.poliklinik_id), dok = find(db.dokter, b.dokter_id), tgl = str(b.tanggal_kunjungan);
  if (!poli || poli.aktif !== 1) fail(400, 'Poliklinik tidak valid atau tidak aktif.');
  if (!dok || dok.aktif !== 1 || dok.poliklinik_id !== poli!.id) fail(400, 'Dokter tidak valid untuk poliklinik yang dipilih.');
  if (!validDate(tgl)) fail(400, 'Tanggal kunjungan tidak valid.');
  if (tgl < today()) fail(400, 'Tanggal kunjungan tidak boleh sebelum hari ini.');
  const hari = isoWeekday(tgl);
  const jadwal = db.jadwal.filter((j) => j.dokter_id === dok!.id && j.hari === hari);
  if (!jadwal.length) fail(400, 'Dokter tidak memiliki jadwal praktik pada tanggal tersebut.');
  // Berlaku untuk loket dan portal, pasien umum maupun BPJS.
  const jam = tgl === today() ? nowStamp().slice(11, 16) : '00:00';
  const buka = jadwal.filter((j) => j.jam_selesai > jam).sort((a, c) => (a.jam_mulai < c.jam_mulai ? -1 : 1));
  if (!buka.length) fail(400, 'Jam praktik dokter hari ini sudah berakhir. Pilih tanggal lain.');
  const sesi = b.jam_mulai ? buka.find((j) => j.jam_mulai === b.jam_mulai) : buka[0];
  if (!sesi) fail(400, 'Sesi praktik yang dipilih sudah berakhir atau tidak tersedia.');
  const pen = b.jenis_penjamin === 'bpjs' ? 'bpjs' : 'umum';
  const bpjs = str(b.no_bpjs), ruj = str(b.no_rujukan);
  if (pen === 'bpjs') {
    if (!/^\d{13}$/.test(bpjs)) fail(400, 'Nomor Kartu BPJS harus terdiri dari tepat 13 digit angka.');
    if (!ruj) fail(400, 'Nomor rujukan wajib diisi untuk pasien BPJS.');
    pasien.no_bpjs = bpjs;
  }
  if (db.kunjungan.some((v) => v.pasien_id === pasien.id && v.tanggal_kunjungan === tgl && v.poliklinik_id === poli!.id)) {
    fail(409, 'Pasien sudah terdaftar pada poliklinik dan tanggal yang sama.');
  }
  const c = counters(db, tgl, poli!.id);
  const v: Kunjungan = {
    id: nextId(db, 'kunjungan'), pasien_id: pasien.id, poliklinik_id: poli!.id, dokter_id: dok!.id, tanggal_kunjungan: tgl,
    urutan_harian: c.urut, urutan_poli: c.urutPoli, no_kunjungan: noKunjungan(tgl, c.urut),
    nomor_antrean: `${poli!.kode}-${pad(c.urutPoli, 3)}`, jenis_pasien: jenis, jenis_penjamin: pen,
    no_bpjs: pen === 'bpjs' ? bpjs : null, no_rujukan: pen === 'bpjs' ? ruj : null,
    sumber: 'loket', sesi: `${sesi!.jam_mulai}–${sesi!.jam_selesai}`, status: 'menunggu', waktu_checkin: nowStamp(), waktu_dipanggil: null, waktu_selesai: null, created_at: nowStamp(),
  };
  db.kunjungan.push(v);
  return enrich(db, v);
}
type IdentitasPasien = Pick<Pasien, 'nik' | 'nama' | 'tempat_lahir' | 'tanggal_lahir' | 'jenis_kelamin' | 'no_telepon' | 'alamat'>;
function checkPasien(db: Database, b: Body, selfId: number): IdentitasPasien {
  const nik = str(b.nik), nama = str(b.nama);
  if (!nama) fail(400, 'Nama pasien wajib diisi.');
  if (!/^\d{16}$/.test(nik)) fail(400, 'NIK harus terdiri dari tepat 16 digit angka.');
  if (!validDate(b.tanggal_lahir) || b.tanggal_lahir > today()) fail(400, 'Tanggal lahir tidak valid.');
  if (b.jenis_kelamin !== 'L' && b.jenis_kelamin !== 'P') fail(400, 'Jenis kelamin tidak valid.');
  if (db.pasien.some((p) => p.nik === nik && p.id !== selfId)) fail(409, 'NIK sudah terdaftar atas nama pasien lain.');
  return {
    nik, nama, tempat_lahir: str(b.tempat_lahir), tanggal_lahir: b.tanggal_lahir, jenis_kelamin: b.jenis_kelamin,
    no_telepon: str(b.no_telepon), alamat: str(b.alamat),
  };
}

/* ---------- antrean ---------- */
type AksiAntrean = 'panggil' | 'panggil-ulang' | 'selesai' | 'kembalikan';
function queueAction(db: Database, id: unknown, action: AksiAntrean): ApiResult {
  if (action === 'panggil' && find(db.kunjungan, id)?.waktu_checkin === null) fail(409, 'Pasien belum check-in.');
  const v = find(db.kunjungan, id);
  if (!v) return fail(404, 'Data antrean tidak ditemukan.');
  if (action === 'panggil') {
    if (v.status !== 'menunggu') fail(409, 'Hanya antrean berstatus menunggu yang dapat dipanggil.');
    v.status = 'dipanggil'; v.waktu_dipanggil = nowStamp();
  } else if (action === 'panggil-ulang') {
    if (v.status !== 'dipanggil') fail(409, 'Antrean ini tidak sedang dalam status dipanggil.');
    v.waktu_dipanggil = nowStamp();
  } else if (action === 'selesai') {
    if (v.status !== 'dipanggil') fail(409, 'Hanya antrean yang sedang dipanggil yang dapat diselesaikan.');
    v.status = 'selesai'; v.waktu_selesai = nowStamp();
  } else {
    if (v.status !== 'dipanggil') fail(409, 'Hanya antrean yang sedang dipanggil yang dapat dikembalikan.');
    v.status = 'menunggu'; v.waktu_dipanggil = null;
  }
  return { antrean: enrich(db, v) };
}

const byPoli = (a: Kunjungan, b: Kunjungan): number => a.urutan_poli - b.urutan_poli;
const count = (rows: Kunjungan[], s: Kunjungan['status']): number => rows.filter((v) => v.status === s).length;
const emptyIfNone = (poli: string | undefined): string => poli || '';

/* ---------- router utama ---------- */
export async function handle(method: HttpMethod, rawPath: string, body?: Body | null, token?: string | null): Promise<ApiResult> {
  const u = new URL(rawPath, 'http://local');
  const path = u.pathname.replace(/\/+$/, '');
  const q: Query = {};
  u.searchParams.forEach((v, k) => { q[k] = v; });
  const b: Body = body || {};
  const db = load();
  let m: RegExpMatchArray | null;

  /* -- publik -- */
  if (path === '/auth/setup-status') return { needsAdminSetup: !db.users.some((x) => x.role === 'admin') };
  if (path === '/auth/profiles') {
    return { profiles: db.users.filter((x) => x.aktif === 1).map((x) => ({ username: x.username, name: x.name, role: x.role, has_pin: !!x.pin_hash })) };
  }
  if (path === '/auth/setup-admin' && method === 'POST') {
    if (db.users.some((x) => x.role === 'admin')) fail(403, 'Akun Administrator sudah pernah dibuat.');
    const name = str(b.name), username = str(b.username);
    if (!name || !USERNAME_RE.test(username)) fail(400, USERNAME_MSG);
    if (str(b.password).length < 6) fail(400, 'Kata sandi minimal 6 karakter.');
    if (b.pin && !validPin(b.pin)) fail(400, 'PIN cepat harus 4 sampai 6 digit angka.');
    const admin: User = { id: nextId(db, 'user'), name, username, role: 'admin', aktif: 1 };
    await setSecret(admin, 'pass_hash', b.password);
    if (b.pin) await setSecret(admin, 'pin_hash', b.pin);
    db.users.push(admin);
    const tk = newSession(db, admin, true);
    save(db);
    return { token: tk, user: publicUser(admin) };
  }
  if ((path === '/auth/login' || path === '/auth/pin-login') && method === 'POST') {
    const isPin = path === '/auth/pin-login';
    const lu = db.users.find((x) => x.username.toLowerCase() === str(b.username).toLowerCase());
    const field = isPin ? 'pin_hash' : 'pass_hash';
    const lockKey = `${isPin ? 'pin' : 'pw'}:${str(b.username).toLowerCase()}`;
    const lock = loginFails[lockKey];
    if (lock && lock.until > Date.now()) {
      fail(429, `Terlalu banyak percobaan gagal. Coba lagi dalam ${Math.ceil((lock.until - Date.now()) / 1000)} detik.`);
    }
    const ok = !!lu && lu.aktif === 1 && !!lu[field] && (await hash(isPin ? str(b.pin) : String(b.password ?? ''), lu.salt ?? '')) === lu[field];
    if (!ok || !lu) {
      const f = (loginFails[lockKey] ||= { n: 0, until: 0 });
      if (++f.n >= MAX_FAILS) { f.n = 0; f.until = Date.now() + LOCK_MS; }
      return fail(401, isPin ? 'Username atau PIN salah.' : 'Username atau kata sandi salah.');
    }
    delete loginFails[lockKey];
    const tk = newSession(db, lu, !!b.rememberMe);
    save(db);
    return { token: tk, user: publicUser(lu) };
  }
  if (path === '/auth/logout') {
    if (token && db.sessions[token]) { delete db.sessions[token]; save(db); }
    return { ok: true };
  }
  if (path === '/public/antrean') {
    const t0 = today();
    return {
      tanggal: t0,
      poliklinik: db.poliklinik.filter((p) => p.aktif === 1).map((p) => {
        const rows = db.kunjungan.filter((v) => v.poliklinik_id === p.id && v.tanggal_kunjungan === t0);
        const called = rows.filter((v) => v.status === 'dipanggil')
          .sort((a, c) => ((a.waktu_dipanggil ?? '') < (c.waktu_dipanggil ?? '') ? 1 : -1))[0];
        return {
          id: p.id, kode: p.kode, nama: p.nama, sedang_dipanggil: called ? called.nomor_antrean : null,
          antrean_berikutnya: rows.filter((v) => v.status === 'menunggu').sort(byPoli).slice(0, 5).map((v) => v.nomor_antrean),
        };
      }),
    };
  }

  /* -- portal pasien (publik, diverifikasi NIK + tanggal lahir) -- */
  if (path === '/public/jadwal') {
    return {
      poliklinik: db.poliklinik.filter((p) => p.aktif === 1).map((p) => ({
        id: p.id, nama: p.nama,
        dokter: db.dokter.filter((d) => d.aktif === 1 && d.poliklinik_id === p.id).map((d) => ({
          id: d.id, nama: d.nama,
          jadwal: db.jadwal.filter((j) => j.dokter_id === d.id).sort((a, c) => a.hari - c.hari)
            .map((j) => ({ hari: j.hari, jam_mulai: j.jam_mulai, jam_selesai: j.jam_selesai })),
        })),
      })),
    };
  }
  if (path.startsWith('/public/akun/') && method === 'POST') {
    const sessions = (db.psessions ||= {});
    if (path === '/public/akun/keluar') { delete sessions[token ?? '']; save(db); return { ok: true }; }
    const nik = str(b.nik), sandi = String(b.password ?? '');
    let p = db.pasien.find((x) => x.nik === nik);
    const key = `portal:${nik}`, lock = loginFails[key];
    if (lock && lock.until > Date.now()) fail(429, 'Terlalu banyak percobaan gagal. Coba lagi sebentar.');
    const tolak = (msg: string): never => {
      const g = (loginFails[key] ||= { n: 0, until: 0 });
      if (++g.n >= MAX_FAILS) { g.n = 0; g.until = Date.now() + LOCK_MS; }
      return fail(401, msg);
    };
    if (path === '/public/akun/daftar') {
      if (sandi.length < 8) fail(400, 'Kata sandi minimal 8 karakter.');
      if (p?.pass_hash) fail(409, 'NIK ini sudah punya akun. Silakan masuk.');
      if (p && p.tanggal_lahir !== str(b.tanggal_lahir)) tolak('Data tidak cocok dengan rekam medis. Hubungi petugas klinik.');
      if (!p) {
        const data = checkPasien(db, b, 0);
        const id = nextId(db, 'pasien');
        p = { id, no_rm: noRm(id), no_bpjs: null, created_at: nowStamp(), ...data };
        db.pasien.push(p);
      }
      p.salt = rand(16);
      p.pass_hash = await hash(sandi, p.salt);
    } else if (path === '/public/akun/masuk') {
      if (!p?.pass_hash || (await hash(sandi, p.salt ?? '')) !== p.pass_hash) tolak('NIK atau kata sandi salah.');
    } else return fail(404, 'Endpoint tidak ditemukan.');
    delete loginFails[key];
    Object.keys(sessions).forEach((t) => { if (sessions[t].exp < Date.now()) delete sessions[t]; });
    const tk = rand(24);
    sessions[tk] = { uid: p!.id, exp: Date.now() + 12 * 36e5 };
    save(db);
    return { token: tk };
  }
  if (path.startsWith('/public/pasien/') && method === 'POST') {
    const s = db.psessions?.[token ?? ''];
    const pasien = s && s.exp > Date.now() ? find(db.pasien, s.uid) : null;
    if (!pasien) return fail(401, 'Silakan masuk terlebih dahulu.');
    if (path === '/public/pasien/daftar') {
      const tgl = str(b.tanggal_kunjungan);
      const max = new Date(); max.setDate(max.getDate() + MAX_HARI_DAFTAR);
      if (tgl > isoDate(max)) fail(400, `Pendaftaran online paling jauh ${MAX_HARI_DAFTAR} hari ke depan.`);
      const v = createVisit(db, pasien, b, db.kunjungan.some((x) => x.pasien_id === pasien.id) ? 'lama' : 'baru');
      find(db.kunjungan, v.id)!.sumber = v.sumber = 'online';
      find(db.kunjungan, v.id)!.waktu_checkin = v.waktu_checkin = null;
      save(db);
      return { pendaftaran: v };
    }
    if (path === '/public/pasien/batal') {
      const v = find(db.kunjungan, b.id);
      if (!v || v.pasien_id !== pasien.id) return fail(404, 'Pendaftaran tidak ditemukan.');
      if (v.status !== 'menunggu' || v.tanggal_kunjungan < today()) fail(409, 'Pendaftaran ini tidak dapat dibatalkan.');
      db.kunjungan = db.kunjungan.filter((x) => x.id !== v.id);
      save(db);
      return { nomor_antrean: v.nomor_antrean };
    }
    if (path === '/public/pasien/saya') {
      const kunjungan = db.kunjungan.filter((v) => v.pasien_id === pasien.id)
        .sort((a, c) => c.tanggal_kunjungan.localeCompare(a.tanggal_kunjungan) || c.id - a.id)
        .map((v) => {
          const e = enrich(db, v);
          return {
            id: v.id, tanggal: v.tanggal_kunjungan, nomor_antrean: v.nomor_antrean, status: v.status,
            poliklinik: e.poliklinik_nama, dokter: e.dokter_nama,
            di_depan: db.kunjungan.filter((x) => x.tanggal_kunjungan === v.tanggal_kunjungan &&
              x.poliklinik_id === v.poliklinik_id && x.status === 'menunggu' && x.urutan_poli < v.urutan_poli).length,
          };
        });
      return { nama: pasien.nama, no_rm: pasien.no_rm, hari_ini: today(), kunjungan };
    }
    return fail(404, 'Endpoint tidak ditemukan.');
  }
  if (path === '/public/dokter-praktik' || path === '/master/dokter-praktik') {
    const hr = validDate(q.tanggal) ? isoWeekday(q.tanggal) : null;
    const jam = q.tanggal === today() ? nowStamp().slice(11, 16) : '00:00';
    const dokter = !hr ? [] : db.dokter
      .filter((d) => d.aktif === 1 && d.poliklinik_id === Number(q.poliklinik_id))
      .flatMap((d) => db.jadwal.filter((x) => x.dokter_id === d.id && x.hari === hr && x.jam_selesai > jam)
        .sort((a, c) => (a.jam_mulai < c.jam_mulai ? -1 : 1))
        .map((j) => ({ id: d.id, nama: d.nama, jam_mulai: j.jam_mulai, jam_selesai: j.jam_selesai })));
    return { dokter, hari: hr };
  }

  /* -- wajib login -- */
  const user = sessionUser(db, token);
  if (!user) return fail(401, 'Sesi telah berakhir atau tidak valid. Silakan login kembali.');
  if (path === '/auth/me') return { user: publicUser(user), token };
  if (path === '/auth/me/pin' && method === 'PUT') {
    if (b.pin === null) delete user.pin_hash;
    else {
      if (!validPin(b.pin)) fail(400, 'PIN cepat harus 4 sampai 6 digit angka.');
      await setSecret(user, 'pin_hash', String(b.pin));
    }
    save(db);
    return { user: publicUser(user) };
  }
  if (/^\/(users|poliklinik|dokter|jadwal|laporan)(\/|$)/.test(path) && user.role !== 'admin') {
    fail(403, 'Akses ditolak. Menu ini hanya untuk Administrator.');
  }

  if (path === '/dashboard') {
    const t1 = today();
    const rows = db.kunjungan.filter((v) => v.tanggal_kunjungan === t1);
    const st = makeStats(rows);
    return {
      tanggal: t1,
      kpi: {
        total_hari_ini: st.total, baru_hari_ini: st.baru, lama_hari_ini: st.lama, umum_hari_ini: st.umum, bpjs_hari_ini: st.bpjs,
        antrean_menunggu: count(rows, 'menunggu'), antrean_dipanggil: count(rows, 'dipanggil'), antrean_selesai: count(rows, 'selesai'),
        total_pasien: db.pasien.length, total_dokter: db.dokter.filter((d) => d.aktif === 1).length,
        total_petugas: db.users.filter((x) => x.role === 'petugas' && x.aktif === 1).length,
      },
      per_poliklinik: db.poliklinik.filter((p) => p.aktif === 1).map((p) => {
        const r = rows.filter((v) => v.poliklinik_id === p.id);
        return { id: p.id, kode: p.kode, nama: p.nama, menunggu: count(r, 'menunggu'), dipanggil: count(r, 'dipanggil'), selesai: count(r, 'selesai'), total: r.length };
      }),
      recent_registrations: rows.slice().sort((a, c) => c.id - a.id).slice(0, 8).map((v) => enrich(db, v)),
    };
  }
  if (path === '/master/poliklinik') return { poliklinik: db.poliklinik.filter((p) => p.aktif === 1) };
  if (path === '/pendaftaran/online') {
    // Data lama belum punya `sumber`: anggap online bila pasiennya punya akun portal.
    const rows = db.kunjungan
      .filter((v) => v.tanggal_kunjungan >= today() && (v.sumber === 'online' || (!v.sumber && !!find(db.pasien, v.pasien_id)?.pass_hash)))
      .sort((x, y) => x.tanggal_kunjungan.localeCompare(y.tanggal_kunjungan) || x.urutan_harian - y.urutan_harian)
      .map((v) => ({ ...enrich(db, v), no_telepon: find(db.pasien, v.pasien_id)?.no_telepon ?? '' }));
    return { pendaftaran: rows };
  }
  if (path === '/pendaftaran/hari-ini') {
    const tg = validDate(q.tanggal) ? q.tanggal : today();
    const cc = counters(db, tg, 0);
    return {
      pendaftaran: db.kunjungan.filter((v) => v.tanggal_kunjungan === tg).sort((a, c) => a.urutan_harian - c.urutan_harian).map((v) => enrich(db, v)),
      next_urutan_harian: cc.urut, next_no_kunjungan: noKunjungan(tg, cc.urut), next_no_rm: noRm(db.seq.pasien + 1),
    };
  }
  if (path === '/pendaftaran/pasien-baru' && method === 'POST') {
    const data = checkPasien(db, b, 0);
    const id = nextId(db, 'pasien');
    const pb: Pasien = { id, no_rm: noRm(id), no_bpjs: null, created_at: nowStamp(), ...data };
    db.pasien.push(pb);
    const pendaftaran = createVisit(db, pb, b, 'baru'); // jika gagal, db tidak disimpan
    save(db);
    return { pendaftaran };
  }
  if (path === '/pendaftaran/pasien-lama' && method === 'POST') {
    const pl = find(db.pasien, b.pasien_id);
    if (!pl) fail(404, 'Data pasien tidak ditemukan.');
    const pendaftaran = createVisit(db, pl!, b, 'lama');
    save(db);
    return { pendaftaran };
  }
  if ((m = path.match(/^\/pendaftaran\/(\d+)$/)) && method === 'DELETE') {
    const dv = find(db.kunjungan, m[1]);
    if (!dv) return fail(404, 'Data pendaftaran tidak ditemukan.');
    if (dv.status !== 'menunggu') fail(409, 'Hanya pendaftaran berstatus menunggu yang dapat dibatalkan.');
    db.kunjungan = db.kunjungan.filter((v) => v.id !== dv.id);
    save(db);
    return { nomor_antrean: dv.nomor_antrean };
  }

  /* -- pasien -- */
  if (path === '/pasien' && method === 'GET') {
    const qq = str(q.q).toLowerCase();
    return {
      pasien: db.pasien
        .filter((p) => !qq || [p.nama, p.no_rm, p.nik, p.no_bpjs].some((x) => String(x ?? '').toLowerCase().includes(qq)))
        .sort((a, c) => c.id - a.id).slice(0, 200),
    };
  }
  if ((m = path.match(/^\/pasien\/(\d+)$/)) && method === 'PUT') {
    const ep = find(db.pasien, m[1]);
    if (!ep) return fail(404, 'Data pasien tidak ditemukan.');
    const nd = checkPasien(db, b, ep.id), nb = str(b.no_bpjs);
    if (nb && !/^\d{13}$/.test(nb)) fail(400, 'Nomor Kartu BPJS harus terdiri dari tepat 13 digit angka.');
    Object.assign(ep, nd, { no_bpjs: nb || null });
    save(db);
    return { pasien: ep };
  }
  if ((m = path.match(/^\/pasien\/(\d+)\/riwayat$/))) {
    const rp = find(db.pasien, m[1]);
    if (!rp) return fail(404, 'Data pasien tidak ditemukan.');
    const kunjungan = db.kunjungan.filter((v) => v.pasien_id === rp.id)
      .sort((a, c) => (a.tanggal_kunjungan === c.tanggal_kunjungan ? c.id - a.id : a.tanggal_kunjungan < c.tanggal_kunjungan ? 1 : -1))
      .map((v) => enrich(db, v));
    return { pasien: rp, total_kunjungan: kunjungan.length, kunjungan };
  }

  /* -- antrean -- */
  if (path === '/antrean' && method === 'GET') {
    const apo = find(db.poliklinik, q.poliklinik_id);
    if (!apo) return fail(404, 'Poliklinik tidak ditemukan.');
    const at = validDate(q.tanggal) ? q.tanggal : today();
    const items = db.kunjungan.filter((v) => v.poliklinik_id === apo.id && v.tanggal_kunjungan === at).sort(byPoli).map((v) => enrich(db, v));
    const act = items.filter((v) => v.status === 'dipanggil')
      .sort((a, c) => ((a.waktu_dipanggil ?? '') < (c.waktu_dipanggil ?? '') ? 1 : -1))[0] ?? null;
    return {
      poliklinik: { id: apo.id, kode: apo.kode, nama: apo.nama }, tanggal: at, daftar_antrean: items,
      jumlah_menunggu: count(items, 'menunggu'), jumlah_selesai: count(items, 'selesai'), sedang_dipanggil: act,
    };
  }
  if ((path === '/antrean/rekam' || path === '/antrean/bayar') && method === 'POST') {
    const cv = find(db.kunjungan, b.id);
    if (!cv) return fail(404, 'Data pendaftaran tidak ditemukan.');
    if (cv.waktu_checkin === null) fail(409, 'Pasien belum check-in.');
    if (path === '/antrean/rekam') {
      const [keluhan, diagnosis, resep] = [b.keluhan, b.diagnosis, b.resep].map((x) => str(x).slice(0, 1000));
      if (!keluhan || !diagnosis) fail(400, 'Keluhan dan diagnosis wajib diisi.');
      Object.assign(cv, { keluhan, diagnosis, resep });
    } else {
      const biaya = Number(b.biaya);
      if (str(b.biaya) === '' || !Number.isInteger(biaya) || biaya < 0) fail(400, 'Biaya harus berupa angka 0 atau lebih.');
      if (cv.waktu_bayar) fail(409, 'Kunjungan ini sudah dibayar.');
      Object.assign(cv, { biaya, waktu_bayar: nowStamp() });
    }
    save(db);
    return { pendaftaran: enrich(db, cv) };
  }
  if (path === '/antrean/checkin' && method === 'POST') {
    const cv = find(db.kunjungan, b.id);
    if (!cv) return fail(404, 'Data pendaftaran tidak ditemukan.');
    if (cv.tanggal_kunjungan !== today() || cv.status !== 'menunggu' || cv.waktu_checkin !== null) {
      fail(409, 'Pendaftaran ini tidak memerlukan atau tidak dapat check-in.');
    }
    cv.waktu_checkin = nowStamp();
    save(db);
    return { pendaftaran: enrich(db, cv) };
  }
  if (path === '/antrean/panggil' && method === 'POST') {
    const nx = db.kunjungan
      .filter((v) => v.poliklinik_id === Number(b.poliklinik_id) && v.tanggal_kunjungan === (b.tanggal || today()) && v.status === 'menunggu' && v.waktu_checkin !== null)
      .sort(byPoli)[0];
    if (!nx) return fail(404, 'Tidak ada antrean yang sedang menunggu.');
    const r = queueAction(db, nx.id, 'panggil');
    save(db);
    return r;
  }
  if ((m = path.match(/^\/antrean\/(\d+)\/(panggil|panggil-ulang|selesai|kembalikan)$/)) && method === 'POST') {
    const r = queueAction(db, m[1], m[2] as AksiAntrean);
    save(db);
    return r;
  }

  /* -- riwayat & laporan -- */
  if (path === '/kunjungan/harian') {
    let range = q.mode === 'rentang';
    let ta = range ? q.tanggal_awal : q.tanggal, tb = range ? q.tanggal_akhir : q.tanggal;
    if (!validDate(ta) || !validDate(tb)) { ta = tb = today(); range = false; }
    if (tb < ta) fail(400, 'Tanggal akhir tidak boleh lebih awal dari tanggal awal.');
    const rows = filterVisits(db, q, ta, tb), s = makeStats(rows);
    const byDay: Record<string, KunjunganDetail[]> = {};
    rows.forEach((v) => { (byDay[v.tanggal_kunjungan] ||= []).push(v); });
    const dates = new Set(db.kunjungan.map((v) => v.tanggal_kunjungan));
    return {
      filter: {
        mode: range ? 'rentang' : 'harian', tanggal: ta, tanggal_awal: ta, tanggal_akhir: tb,
        poliklinik_id: emptyIfNone(q.poliklinik_id), jenis_pasien: emptyIfNone(q.jenis_pasien),
        jenis_penjamin: emptyIfNone(q.jenis_penjamin), status: emptyIfNone(q.status), q: emptyIfNone(q.q),
      },
      summary: {
        total_kunjungan: s.total, pasien_baru: s.baru, pasien_lama: s.lama, penjamin_umum: s.umum, penjamin_bpjs: s.bpjs,
        selesai: s.selesai, menunggu: count(rows, 'menunggu'), dipanggil: count(rows, 'dipanggil'),
        pasien_unik: new Set(rows.map((v) => v.pasien_id)).size,
      },
      rekap_harian: Object.keys(byDay).sort().map((d) => ({ tanggal: d, ...makeStats(byDay[d]) })),
      kunjungan: rows, tanggal_tersedia: Array.from(dates).sort().reverse(),
    };
  }
  if (path === '/laporan') {
    const la = q.tanggal_awal, lb = q.tanggal_akhir;
    if (!validDate(la) || !validDate(lb)) fail(400, 'Rentang tanggal tidak valid.');
    if (lb < la) fail(400, 'Tanggal akhir tidak boleh lebih awal dari tanggal awal.');
    const rows = filterVisits(db, q, la, lb), ls = makeStats(rows), per = q.periode || 'harian';
    const grp: Record<string, KunjunganDetail[]> = {};
    rows.forEach((v) => {
      const d = v.tanggal_kunjungan;
      const k = per === 'bulanan' ? d.slice(0, 7) : per === 'tahunan' ? d.slice(0, 4) : per === 'mingguan' ? weekLabel(d) : d;
      (grp[k] ||= []).push(v);
    });
    return {
      filter: {
        tanggal_awal: la, tanggal_akhir: lb, periode: per, poliklinik_id: emptyIfNone(q.poliklinik_id),
        jenis_pasien: emptyIfNone(q.jenis_pasien), jenis_penjamin: emptyIfNone(q.jenis_penjamin),
      },
      summary: { total_kunjungan: ls.total, pasien_baru: ls.baru, pasien_lama: ls.lama, penjamin_umum: ls.umum, penjamin_bpjs: ls.bpjs, selesai: ls.selesai },
      rekap_poliklinik: db.poliklinik.filter((p) => !q.poliklinik_id || p.id === Number(q.poliklinik_id)).map((p) => ({
        id: p.id, kode: p.kode, nama: p.nama, ...makeStats(rows.filter((v) => v.poliklinik_id === p.id)),
      })),
      rekap_periode: Object.keys(grp).sort().map((k) => ({ label: k, ...makeStats(grp[k]) })),
      riwayat: rows,
    };
  }

  /* -- master data (admin) -- */
  if (path === '/users' && method === 'GET') return { users: db.users.map(publicUser) };
  if (path === '/users' && method === 'POST') {
    const name = str(b.name), username = str(b.username);
    if (!name || !USERNAME_RE.test(username)) fail(400, USERNAME_MSG);
    if (str(b.password).length < 6) fail(400, 'Kata sandi minimal 6 karakter.');
    if (b.pin && !validPin(b.pin)) fail(400, 'PIN cepat harus 4 sampai 6 digit angka.');
    if (db.users.some((x) => x.username.toLowerCase() === username.toLowerCase())) fail(409, 'Username sudah dipakai.');
    const nu: User = { id: nextId(db, 'user'), name, username, role: b.role === 'admin' ? 'admin' : 'petugas', aktif: 1 };
    await setSecret(nu, 'pass_hash', b.password);
    if (b.pin) await setSecret(nu, 'pin_hash', b.pin);
    db.users.push(nu);
    save(db);
    return { user: publicUser(nu) };
  }
  if ((m = path.match(/^\/users\/(\d+)$/)) && method === 'PUT') {
    const eu = find(db.users, m[1]);
    if (!eu) return fail(404, 'Pengguna tidak ditemukan.');
    const un = str(b.username), role = b.role === 'admin' ? 'admin' : 'petugas', akt = flag(b.aktif);
    if (!str(b.name) || !USERNAME_RE.test(un)) fail(400, USERNAME_MSG);
    if (db.users.some((x) => x.id !== eu.id && x.username.toLowerCase() === un.toLowerCase())) fail(409, 'Username sudah dipakai.');
    if (b.password && String(b.password).length < 6) fail(400, 'Kata sandi minimal 6 karakter.');
    if (b.pin && !validPin(b.pin)) fail(400, 'PIN cepat harus 4 sampai 6 digit angka.');
    const otherAdmins = db.users.filter((x) => x.id !== eu.id && x.role === 'admin' && x.aktif === 1).length;
    if (eu.role === 'admin' && (role !== 'admin' || !akt) && otherAdmins === 0) fail(400, 'Minimal harus ada satu Administrator aktif.');
    Object.assign(eu, { name: str(b.name), username: un, role, aktif: akt });
    if (b.password) await setSecret(eu, 'pass_hash', b.password);
    if (b.clear_pin) delete eu.pin_hash; else if (b.pin) await setSecret(eu, 'pin_hash', b.pin);
    if (!akt) Object.keys(db.sessions).forEach((t) => { if (db.sessions[t].uid === eu.id) delete db.sessions[t]; });
    save(db);
    return { user: publicUser(eu) };
  }
  if (path === '/poliklinik' && method === 'GET') return { poliklinik: db.poliklinik };
  if ((m = path.match(/^\/poliklinik(?:\/(\d+))?$/)) && ((!m[1] && method === 'POST') || (m[1] && method === 'PUT'))) {
    let ek: Poliklinik | null = m[1] ? find(db.poliklinik, m[1]) : null;
    if (m[1] && !ek) fail(404, 'Poliklinik tidak ditemukan.');
    const kode = str(b.kode).toUpperCase(), nama = str(b.nama);
    if (!/^[A-Z0-9]{1,5}$/.test(kode) || !nama) fail(400, 'Kode (maks. 5 huruf/angka) dan nama poliklinik wajib diisi.');
    if (db.poliklinik.some((p) => p.kode === kode && (!ek || p.id !== ek.id))) fail(409, 'Kode antrean sudah dipakai poliklinik lain.');
    if (ek) Object.assign(ek, { kode, nama, aktif: flag(b.aktif) });
    else { ek = { id: nextId(db, 'poli'), kode, nama, aktif: flag(b.aktif) }; db.poliklinik.push(ek); }
    save(db);
    return { poliklinik: ek };
  }
  if (path === '/dokter' && method === 'GET') {
    return { dokter: db.dokter.map((d) => { const p = find(db.poliklinik, d.poliklinik_id); return { ...d, poliklinik_kode: p?.kode, poliklinik_nama: p?.nama }; }) };
  }
  if ((m = path.match(/^\/dokter(?:\/(\d+))?$/)) && ((!m[1] && method === 'POST') || (m[1] && method === 'PUT'))) {
    let ed: Dokter | null = m[1] ? find(db.dokter, m[1]) : null;
    if (m[1] && !ed) fail(404, 'Dokter tidak ditemukan.');
    if (!str(b.nama) || !find(db.poliklinik, b.poliklinik_id)) fail(400, 'Nama dokter dan poliklinik wajib diisi.');
    const dd = { poliklinik_id: Number(b.poliklinik_id), nama: str(b.nama), no_telepon: str(b.no_telepon), aktif: flag(b.aktif) };
    if (ed) Object.assign(ed, dd); else { ed = { id: nextId(db, 'dokter'), ...dd }; db.dokter.push(ed); }
    save(db);
    return { dokter: ed };
  }
  if (path === '/jadwal' && method === 'GET') {
    return {
      jadwal: db.jadwal.map((j) => {
        const d = find(db.dokter, j.dokter_id), p = d ? find(db.poliklinik, d.poliklinik_id) : null;
        return { ...j, dokter_nama: d?.nama, poliklinik_kode: p?.kode, poliklinik_nama: p?.nama };
      }).sort((a, c) => a.hari - c.hari || (a.jam_mulai < c.jam_mulai ? -1 : 1)),
    };
  }
  if ((m = path.match(/^\/jadwal(?:\/(\d+))?$/)) && ((!m[1] && method === 'POST') || (m[1] && (method === 'PUT' || method === 'DELETE')))) {
    let ej: Jadwal | null = m[1] ? find(db.jadwal, m[1]) : null;
    if (m[1] && !ej) fail(404, 'Jadwal tidak ditemukan.');
    if (method === 'DELETE') { db.jadwal = db.jadwal.filter((j) => j.id !== ej!.id); save(db); return { ok: true }; }
    const hari = Number(b.hari);
    if (!find(db.dokter, b.dokter_id) || !(hari >= 1 && hari <= 7)) fail(400, 'Dokter dan hari praktik wajib dipilih.');
    const jamValid = /^([01]\d|2[0-3]):[0-5]\d$/;
    const mulai = str(b.jam_mulai), akhir = str(b.jam_selesai) === '00:00' ? '23:59' : str(b.jam_selesai);
    if (!jamValid.test(mulai) || !jamValid.test(akhir) || mulai === akhir) {
      fail(400, 'Isi jam mulai dan jam selesai yang berbeda. Untuk 24 jam, pakai 00:00 sampai 23:59.');
    }
    // Sif lewat tengah malam disimpan sebagai dua jadwal: hari ini dan hari berikutnya.
    const lewat = akhir < mulai;
    const jd = { dokter_id: Number(b.dokter_id), hari, jam_mulai: mulai, jam_selesai: lewat ? '23:59' : akhir };
    if (ej) Object.assign(ej, jd); else { ej = { id: nextId(db, 'jadwal'), ...jd }; db.jadwal.push(ej); }
    if (lewat) {
      db.jadwal.push({ id: nextId(db, 'jadwal'), dokter_id: jd.dokter_id, hari: (hari % 7) + 1, jam_mulai: '00:00', jam_selesai: akhir });
    }
    save(db);
    return { jadwal: ej };
  }
  return fail(404, `Endpoint tidak ditemukan: ${method} ${path}`);
}
