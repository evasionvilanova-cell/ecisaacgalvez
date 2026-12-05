-- =============================================================
--  REFORÇ DE SEGURETAT (auditoria 5/12/2026)
--  Supabase → SQL Editor → New query → enganxa-ho → Run (es pot repetir)
-- =============================================================

-- 1) CORREDORS: el públic només pot llegir les columnes que surten a la web.
--    DNI, correu de la família, llicència i carnet NOMÉS els veu l'admin i el servidor.
revoke select on public.corredors from anon;
grant select (id, created_at, name, cat, img, num, notes, temporada) on public.corredors to anon;

-- 2) Defensa extra: els visitants (anon) no poden modificar res del contingut,
--    encara que algun dia una regla quedés mal posada.
revoke insert, update, delete, truncate on
  public.corredors, public.patrocinadors, public.competicions, public.carreres,
  public.config, public.noticies, public.productes
from anon;
-- Formularis públics: només poden AFEGIR (mai llegir, canviar ni esborrar)
revoke select, update, delete, truncate on public.inscripcions, public.missatges, public.comandes, public.socis from anon;

-- 3) Taules internes: ni visitants ni sessions normals (només el servidor amb la clau secreta)
revoke all on public.admins, public.perfils, public.perfil_sessions, public.perfil_codis from anon, authenticated;

-- 4) Comprovació: totes les taules han de tenir RLS = true
select tablename as taula, rowsecurity as rls_activat
from pg_tables where schemaname = 'public' order by tablename;
