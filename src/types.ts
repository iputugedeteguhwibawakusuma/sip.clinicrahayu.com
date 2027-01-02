/** Tipe data inti SIP Klinik Pratama Rahayu (skema database lokal). */
export type Role = 'admin' | 'petugas';
export type Flag = 0 | 1;
export type JenisPasien = 'baru' | 'lama';
export type Penjamin = 'umum' | 'bpjs';
export type StatusAntrean = 'menunggu' | 'dipanggil' | 'selesai';
export type SeqKey = 'user' | 'poli' | 'dokter' | 'jadwal' | 'pasien' | 'kunjungan';
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

export interface User {
  id: number; name: string; username: string; role: Role; aktif: Flag;
  salt?: string; pass_hash?: string; pin_hash?: string;
}
export interface PublicUser {
  id: number; name: string; username: string; role: Role; aktif: Flag; has_pin: boolean;
}
export interface Poliklinik { id: number; kode: string; nama: string; aktif: Flag }
export interface Dokter { id: number; poliklinik_id: number; nama: string; no_telepon: string; aktif: Flag }
export interface Jadwal { id: number; dokter_id: number; hari: number; jam_mulai: string; jam_selesai: string }
export interface Pasien {
  id: number; no_rm: string; nik: string; nama: string; tempat_lahir: string; tanggal_lahir: string;
  jenis_kelamin: 'L' | 'P'; no_telepon: string; alamat: string; no_bpjs: string | null; created_at: string;
  salt?: string; pass_hash?: string;
}
export interface Kunjungan {
  id: number; pasien_id: number; poliklinik_id: number; dokter_id: number; tanggal_kunjungan: string;
  urutan_harian: number; urutan_poli: number; no_kunjungan: string; nomor_antrean: string;
  keluhan?: string; diagnosis?: string; resep?: string; biaya?: number; waktu_bayar?: string; sesi?: string; waktu_checkin?: string | null; jenis_pasien: JenisPasien; jenis_penjamin: Penjamin; no_bpjs: string | null; no_rujukan: string | null;
  sumber?: 'online' | 'loket'; status: StatusAntrean; waktu_dipanggil: string | null; waktu_selesai: string | null; created_at: string;
}
export interface KunjunganDetail extends Kunjungan {
  no_rm?: string; nama_pasien?: string; nik?: string; jenis_kelamin?: 'L' | 'P';
  poliklinik_kode?: string; poliklinik_nama?: string; dokter_nama?: string;
}
export interface Session { uid: number; exp: number }
export interface Database {
  v: 1;
  seq: Record<SeqKey, number>;
  users: User[]; sessions: Record<string, Session>; psessions?: Record<string, Session>;
  jam_versi?: number;
  poliklinik: Poliklinik[]; dokter: Dokter[]; jadwal: Jadwal[]; pasien: Pasien[]; kunjungan: Kunjungan[];
}
export interface Stats { total: number; baru: number; lama: number; umum: number; bpjs: number; selesai: number }
export type Query = Record<string, string>;
/** Isi permintaan dari klien (tidak tepercaya, divalidasi di setiap endpoint). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Body = Record<string, any>;
/** Respons endpoint: objek JSON apa pun. */
export type ApiResult = Record<string, unknown>;
