-- Supabase security alert rls_disabled_in_public (2026-12-10): nine tables from the old Prisma schema
-- (prisma/schema.prisma) sat in public with Row-Level Security off, so anyone with the project URL and the anon key
-- could read, add, change or delete rows through the API. They're empty and the app never uses them (it uses the
-- Supabase tables and RPCs). Lock them: RLS on with no policies, and no API access for anon or signed-in players.
-- The service role and the postgres owner still bypass RLS, so nothing is lost; nothing is dropped.
do $$
declare t text;
begin
  foreach t in array array['Business','DCoinLedger','Event','EventClaim','Job','Profile','Property','User','Venue'] loop
    if to_regclass(format('public.%I', t)) is not null then
      execute format('alter table public.%I enable row level security', t);
      execute format('revoke all on table public.%I from anon, authenticated', t);
    end if;
  end loop;
end $$;
