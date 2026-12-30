# SIP Klinik Pratama Rahayu

Sistem Informasi Pendaftaran Pasien dan Antrean Poliklinik. Tampilan berupa **satu file `index.html`**;
backend-nya ditulis dalam **TypeScript** (`src/`) dan dikompilasi ke dalam `index.html`. Tanpa server.

## Struktur (10 file)
| File | Fungsi |
|---|---|
| `index.html` | Aplikasi lengkap (HTML + CSS + JS). Hasil build, **siap dipakai langsung** |
| `src/types.ts` | Tipe data: User, Pasien, Kunjungan, Database, dst. |
| `src/local-api.ts` | Seluruh logika backend (auth, pendaftaran, antrean, laporan), bertipe `strict` |
| `scripts/build.mjs` | Mengompilasi `src/local-api.ts` lalu menyisipkannya ke `index.html` |
| `scripts/smoke-test.ts` | Uji otomatis alur backend |
| `.github/workflows/deploy.yml` | Build + cek tipe + deploy otomatis ke GitHub Pages |
| `package.json`, `tsconfig.json`, `.gitignore` | Konfigurasi proyek |

## Cara A — Unggah langsung (tanpa build)
Unggah semua file ke GitHub, lalu **Settings → Pages → Deploy from a branch → `main` / root**.
`index.html` sudah berisi hasil kompilasi TypeScript.

## Cara B — Build otomatis lewat GitHub Actions
**Settings → Pages → Source: GitHub Actions.** Setiap push ke `main` akan menjalankan
`npm run typecheck` dan `npm run build`, lalu menerbitkan situs.

## Pengembangan lokal
```bash
npm install
npm run typecheck   # cek tipe TypeScript (strict)
npm test            # uji backend (Node 22.6+)
npm run build       # kompilasi src/*.ts -> index.html
```
Ubah logika backend hanya di `src/local-api.ts`, jangan di dalam blok `BEGIN/END:LOCAL_API` pada `index.html`.

## Portal Pasien
Buka `index.html#/portal-pasien` atau tombol **Portal Pasien** di halaman login. Pasien dapat mendaftar (maks. 14 hari ke depan),
memantau antrean, membatalkan pendaftaran, dan melihat jadwal dokter. Pasien membuat akun dengan NIK dan kata sandi.

## Menjalankan online (wajib agar pasien bisa daftar dari HP)
Butuh hosting **Node.js 22.6+** dengan disk permanen dan HTTPS (VPS, Railway, dsb.). GitHub Pages tidak bisa.
```bash
ADMIN_PASSWORD='ganti-kata-sandi-kuat' TZ=Asia/Makassar npm start
```
Login petugas: `admin` + kata sandi di atas. Data ada di `data/db.json` (atur `DATA_DIR`); backup rutin.

## Penggunaan pertama
Saat pertama dibuka, aplikasi meminta pembuatan akun **Administrator**. Data contoh (3 poli, 4 dokter
fiktif, jadwal setiap hari: Senin–Sabtu 08:00–14:00, Minggu 08:00–12:00) dapat diubah lewat menu admin.

## Ketahanan
- Login dibatasi: 5 kali salah berturut-turut mengunci percobaan berikutnya selama 30 detik.
- Jika data lokal rusak, aplikasi tidak menimpanya diam-diam; muncul layar **Coba Lagi / Reset Data Lokal**.
- Pendaftaran gagal tidak meninggalkan data setengah jadi (penyimpanan hanya terjadi setelah semua validasi lolos).

## Batasan
- Data disimpan di **localStorage** browser: tidak sinkron antar perangkat, dan Layar Antrean Publik hanya
  menampilkan data dari browser yang sama. Backup berkala lewat Laporan PDF.
- Kata sandi di-hash (SHA-256 + salt) di sisi browser: cukup untuk demo, **bukan** pengganti keamanan server.
- Bagian tampilan (UI) di `index.html` masih JavaScript; yang berbasis TypeScript adalah lapisan backend.
