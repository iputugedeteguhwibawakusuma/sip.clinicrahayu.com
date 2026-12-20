# SIP Klinik Pratama Rahayu

Sistem Informasi Pendaftaran Pasien dan Antrean Poliklinik — **satu file `index.html`**
(HTML + CSS + JavaScript + backend lokal), tanpa server dan tanpa `npm install`.

## Cara memasang di GitHub Pages
1. Buat repository baru, unggah `index.html` dan `README.md`.
2. Buka **Settings → Pages**, pilih *Deploy from a branch*, branch `main`, folder `/ (root)`.
3. Tunggu satu–dua menit, lalu buka alamat `https://<username>.github.io/<nama-repo>/`.

Aplikasi juga bisa langsung dibuka dengan klik dua kali `index.html` di komputer.

## Penggunaan pertama
- Saat pertama dibuka, aplikasi meminta Anda membuat akun **Administrator**.
- Data awal contoh (Poli Umum/Gigi/KIA, 4 dokter fiktif, jadwal Senin–Sabtu 08:00–14:00)
  bisa diubah lewat menu **Kelola Poliklinik / Dokter / Jadwal Praktik**.

## Yang perlu diketahui
- Data disimpan di **localStorage browser** yang dipakai. Data tidak ikut berpindah antar
  komputer/HP, dan **Layar Antrean Publik** hanya menampilkan data dari browser yang sama
  (misalnya buka layar antrean di tab lain pada komputer loket).
- Menghapus data situs/riwayat browser akan menghapus semua data. Lakukan backup berkala
  (cetak laporan PDF dari menu Laporan).
- Kata sandi di-hash (SHA-256 + salt) di sisi browser. Ini cukup untuk demo/uji coba, tetapi
  **bukan pengganti keamanan server**. Untuk data pasien sungguhan, gunakan backend server.
- Font memakai Google Fonts; tanpa internet, tampilan memakai font bawaan sistem.

## Yang dihapus dari proyek asli
`server.ts`, `vite_config.ts`, `package.json`, `package-lock.json`, `bun.lock`, `tsconfig.json`,
`metadata.json`, `_env.example`, `_gitignore` — semuanya hanya dibutuhkan untuk server
Express/SQLite, Vite, dan Gemini yang kini tidak dipakai.
