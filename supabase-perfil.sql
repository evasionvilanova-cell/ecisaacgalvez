-- =============================================================
--  ÀREA PRIVADA «EL MEU PERFIL» (corredors i socis)
--  Supabase → SQL Editor → New query → enganxa-ho → Run (es pot repetir)
-- =============================================================

-- Dades noves dels corredors
alter table public.corredors add column if not exists dni text;            -- DNI = número de llicència
alter table public.corredors add column if not exists email text;          -- correu de la família
alter table public.corredors add column if not exists llicencia_img text;  -- foto de la llicència (privada)
alter table public.corredors add column if not exists soci_id uuid;        -- carnet de soci assignat

-- Comptes d'accés (DNI + contrasenya). Només el servidor hi pot accedir.
create table if not exists public.perfils (
  dni text primary key,
  email text,
  pass_hash text,
  intents int default 0,
  bloquejat_fins timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create table if not exists public.perfil_sessions (
  token_hash text primary key,
  dni text not null,
  expira timestamptz not null,
  created_at timestamptz default now()
);
create table if not exists public.perfil_codis (
  dni text primary key,
  codi_hash text not null,
  expira timestamptz not null,
  intents int default 0
);
alter table public.perfils enable row level security;
alter table public.perfil_sessions enable row level security;
alter table public.perfil_codis enable row level security;
-- (sense polítiques: ningú des del navegador, només el servidor amb la clau secreta)

-- Fotos privades (llicències): només l'admin les puja; la família les veu amb un enllaç temporal
insert into storage.buckets (id, name, public) values ('privat', 'privat', false) on conflict (id) do nothing;
drop policy if exists "privat admin select" on storage.objects;
drop policy if exists "privat admin insert" on storage.objects;
drop policy if exists "privat admin delete" on storage.objects;
create policy "privat admin select" on storage.objects for select to authenticated using (bucket_id = 'privat' and public.is_admin());
create policy "privat admin insert" on storage.objects for insert to authenticated with check (bucket_id = 'privat' and public.is_admin());
create policy "privat admin delete" on storage.objects for delete to authenticated using (bucket_id = 'privat' and public.is_admin());
