create table if not exists public.jejak_perjadin (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  nama_pelaksana varchar not null,
  jadwal_pelaksanaan date not null,
  jenis_tugas varchar,
  jenis_kegiatan varchar,
  jumlah_sampel int8,
  kelurahan varchar,
  kecamatan varchar,
  jabatan_kelurahan varchar,
  nama_pejabat varchar,
  nip_pejabat varchar,
  hasil_kegiatan jsonb not null default '[]'::jsonb,
  permasalahan jsonb not null default '[]'::jsonb,
  rekomendasi jsonb not null default '[]'::jsonb,
  dokumentasi jsonb not null default '[]'::jsonb
);

alter table public.jejak_perjadin enable row level security;

-- Petugas (anon) hanya boleh menambah data. Admin nanti memakai login Supabase Auth.
drop policy if exists "petugas boleh insert" on public.jejak_perjadin;
create policy "petugas boleh insert" on public.jejak_perjadin
  for insert to anon with check (true);

-- Master kegiatan: petugas (anon) hanya boleh membaca daftar kegiatan.
alter table public.jejak_master_kegiatan
  add column if not exists aktif boolean not null default true;
alter table public.jejak_master_kegiatan enable row level security;
drop policy if exists "petugas boleh baca master kegiatan" on public.jejak_master_kegiatan;
create policy "petugas boleh baca master kegiatan" on public.jejak_master_kegiatan
  for select to anon using (true);

-- Master tugas: petugas (anon) hanya boleh membaca daftar jenis tugas.
create table if not exists public.jejak_master_tugas (
  tugas text primary key,
  aktif boolean not null default true
);
insert into public.jejak_master_tugas (tugas) values ('Pemutakhiran'), ('Pendataan'), ('Pengawasan')
  on conflict (tugas) do nothing;
alter table public.jejak_master_tugas enable row level security;
drop policy if exists "petugas boleh baca master tugas" on public.jejak_master_tugas;
create policy "petugas boleh baca master tugas" on public.jejak_master_tugas
  for select to anon using (true);

-- ===== Admin JEJAK =====
alter table public.jejak_perjadin
  add column if not exists sampel_selesai int8,
  add column if not exists persentase numeric,
  add column if not exists rt_rw varchar,
  add column if not exists kode_sub_sls text,
  add column if not exists kegiatan text,
  add column if not exists program text,
  add column if not exists komponen text,
  add column if not exists status varchar not null default 'Draft',
  add column if not exists generated_at timestamptz;

-- Login admin memakai tabel jejak_user (username, password).
create extension if not exists pgcrypto with schema extensions;

-- Tanpa policy = petugas/anon TIDAK bisa membaca username dan password.
alter table public.jejak_user enable row level security;

-- Jalankan SEKALI: ubah password teks biasa yang sudah ada menjadi hash bcrypt.
update public.jejak_user set password = extensions.crypt(password, extensions.gen_salt('bf')) where password not like '$2%';
-- Tambah admin baru:
-- insert into public.jejak_user (username, password) values ('admin', extensions.crypt('GANTI_PASSWORD', extensions.gen_salt('bf')));

create table if not exists public.jejak_sesi (
  token text primary key, username text not null, expires_at timestamptz not null
);
alter table public.jejak_sesi enable row level security;

create or replace function public.jejak_login(p_username text, p_password text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare u record; t text;
begin
  select * into u from public.jejak_user where username = p_username limit 1;
  if not found then return null; end if;
  if (u.password like '$2%' and u.password = crypt(p_password, u.password))
     or (u.password not like '$2%' and u.password = p_password) then
    delete from public.jejak_sesi where expires_at < now();
    t := encode(gen_random_bytes(32), 'hex');
    insert into public.jejak_sesi (token, username, expires_at) values (t, u.username, now() + interval '12 hours');
    return t;
  end if;
  return null;
end $$;

create or replace function public.jejak_is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.jejak_sesi
    where token = coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-jejak-token', '')
      and expires_at > now());
$$;
grant execute on function public.jejak_login(text, text), public.jejak_is_admin() to anon;

-- Bersihkan policy lama (versi Supabase Auth) bila ada
drop policy if exists "admin baca laporan" on public.jejak_perjadin;
drop policy if exists "admin ubah laporan" on public.jejak_perjadin;
drop policy if exists "admin kelola master kegiatan" on public.jejak_master_kegiatan;

create policy "admin baca laporan" on public.jejak_perjadin for select to anon using (public.jejak_is_admin());
create policy "admin ubah laporan" on public.jejak_perjadin for update to anon using (public.jejak_is_admin()) with check (public.jejak_is_admin());
drop policy if exists "admin hapus laporan" on public.jejak_perjadin;
create policy "admin hapus laporan" on public.jejak_perjadin for delete to anon using (public.jejak_is_admin());
drop policy if exists "admin tambah kegiatan" on public.jejak_master_kegiatan;
create policy "admin tambah kegiatan" on public.jejak_master_kegiatan for insert to anon with check (public.jejak_is_admin());
drop policy if exists "admin ubah kegiatan" on public.jejak_master_kegiatan;
create policy "admin ubah kegiatan" on public.jejak_master_kegiatan for update to anon using (public.jejak_is_admin()) with check (public.jejak_is_admin());
drop policy if exists "admin hapus kegiatan" on public.jejak_master_kegiatan;
create policy "admin hapus kegiatan" on public.jejak_master_kegiatan for delete to anon using (public.jejak_is_admin());
drop policy if exists "admin tambah tugas" on public.jejak_master_tugas;
create policy "admin tambah tugas" on public.jejak_master_tugas for insert to anon with check (public.jejak_is_admin());
drop policy if exists "admin ubah tugas" on public.jejak_master_tugas;
create policy "admin ubah tugas" on public.jejak_master_tugas for update to anon using (public.jejak_is_admin()) with check (public.jejak_is_admin());
drop policy if exists "admin hapus tugas" on public.jejak_master_tugas;
create policy "admin hapus tugas" on public.jejak_master_tugas for delete to anon using (public.jejak_is_admin());
