-- Bloco de notas: tabelas do Supabase.
-- Rode este arquivo uma vez em: Supabase > SQL Editor > New query > Run.
-- O servidor só guarda blocos cifrados. Sem a sua senha mestra, ninguém lê o conteúdo.

-- Cabeçalho do cofre: a chave de dados embrulhada pela senha mestra e pela chave de recuperação.
create table if not exists public.vaults (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  header jsonb not null,
  updated_at timestamptz not null default now()
);

-- Contador que cresce a cada gravação; o app usa para baixar só o que mudou.
create sequence if not exists public.items_rev_seq;

create table if not exists public.items (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  id uuid not null,
  iv text,
  ct text,
  deleted boolean not null default false,
  rev bigint not null default nextval('public.items_rev_seq'),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create index if not exists items_user_rev_idx on public.items (user_id, rev);

create or replace function public.items_bump_rev()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.rev := nextval('public.items_rev_seq');
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists items_bump_rev on public.items;
create trigger items_bump_rev
  before insert or update on public.items
  for each row execute function public.items_bump_rev();

-- Cada conta só enxerga e altera os próprios dados.
alter table public.vaults enable row level security;
alter table public.items enable row level security;

drop policy if exists "vault do dono" on public.vaults;
create policy "vault do dono" on public.vaults
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "itens do dono" on public.items;
create policy "itens do dono" on public.items
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.vaults to authenticated;
grant select, insert, update, delete on public.items to authenticated;
grant usage, select on sequence public.items_rev_seq to authenticated;
