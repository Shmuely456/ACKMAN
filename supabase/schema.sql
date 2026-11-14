-- ACKMAN private storage.
-- The app only ever calls public.api(k, op, payload). The tables are closed to the public key (RLS on, no policies);
-- api() checks the private access key, and only the 'owner' role can write.

create table if not exists public.docs (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  deleted boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.access_keys (
  key text primary key,
  role text not null check (role in ('owner', 'viewer')),
  label text,
  created_at timestamptz not null default now()
);

alter table public.docs enable row level security;
alter table public.access_keys enable row level security;
revoke all on public.docs, public.access_keys from anon, authenticated;

create or replace function public.api(k text, op text, payload jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  who text;
  i text := payload->>'id';
  d jsonb := coalesce(payload->'data', '{}'::jsonb);
  rows jsonb;
begin
  select role into who from access_keys where key = k;
  if who is null then raise exception 'not allowed' using errcode = '42501'; end if;
  if op = 'check' then
    return jsonb_build_object('role', who);
  end if;
  if op = 'pull' then
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'data', data) order by id), '[]'::jsonb)
      into rows from docs where not deleted;
    return jsonb_build_object('role', who, 'now', now(), 'docs', rows);
  end if;
  if who <> 'owner' then raise exception 'not allowed' using errcode = '42501'; end if;
  if i is null or i !~ '^[a-z][a-z0-9_]{0,40}$' then raise exception 'bad id' using errcode = '22023'; end if;
  if op = 'put' then
    if pg_column_size(d) > 1000000 then raise exception 'too large' using errcode = '54000'; end if;
    insert into docs (id, data, deleted, updated_at) values (i, d, false, now())
      on conflict (id) do update set data = excluded.data, deleted = false, updated_at = now();
  elsif op = 'delete' then
    update docs set deleted = true, data = '{}'::jsonb, updated_at = now() where id = i;
  else
    raise exception 'unknown op' using errcode = '22023';
  end if;
  return jsonb_build_object('ok', true, 'now', now());
end
$$;

revoke all on function public.api(text, text, jsonb) from public;
grant execute on function public.api(text, text, jsonb) to anon, authenticated;
