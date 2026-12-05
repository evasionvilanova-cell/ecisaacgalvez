-- =============================================================
--  SOCIS DEL CLUB + CARNET DIGITAL
--  Supabase → SQL Editor → enganxa-ho → Run (un sol cop)
-- =============================================================
create table if not exists public.socis (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz default now(),
  temporada text not null,
  nom text not null, cognoms text, email text not null, telefon text,
  dni text, data_naixement date, poblacio text, notes text,
  quota numeric(8,2),
  pagament text,
  estat text default 'Sol·licitud',        -- Sol·licitud · Pendent de pagament · Actiu · Pagament fallit · Baixa
  num_soci int,
  codi text unique,                         -- clau secreta del carnet (enllaç personal)
  redsys_order text unique, redsys_code int, pagat_at timestamptz,
  notes_admin text,
  unique (temporada, num_soci)
);
alter table public.socis enable row level security;

drop policy if exists "admin all" on public.socis;
create policy "admin all" on public.socis for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Qualsevol pot enviar una sol·licitud, però no llegir-ne cap ni activar-se sol
drop policy if exists "public insert" on public.socis;
create policy "public insert" on public.socis for insert to anon, authenticated
  with check (estat = 'Sol·licitud' and num_soci is null and codi is null and pagat_at is null and notes_admin is null);

-- El carnet es consulta amb el seu codi secret (no dona accés a cap altra dada)
create or replace function public.carnet(p_codi text)
returns table (nom text, cognoms text, num_soci int, temporada text, estat text, pagat_at timestamptz)
language sql stable security definer set search_path = public as $$
  select s.nom, s.cognoms, s.num_soci, s.temporada, s.estat, s.pagat_at
  from public.socis s where length(p_codi) >= 16 and s.codi = p_codi limit 1;
$$;
grant execute on function public.carnet(text) to anon, authenticated;
