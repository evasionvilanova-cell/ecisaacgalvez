-- Equip Cadet per temporades. Executa-ho un cop a Supabase → SQL Editor → Run
alter table public.corredors add column if not exists temporada text;
-- Els cadets que ja hi ha passen a ser de la temporada 2026
update public.corredors set temporada = '2026' where cat = 'cadet' and temporada is null;
