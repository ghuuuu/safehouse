-- Signing in with a fingerprint or a face: passkeys, from better-auth's own
-- plugin (D47).
--
-- A passkey row holds a public key and a counter, never a secret: the private
-- half never leaves the phone. It is still a credential, like `two_factors`
-- (0014): the auth role reads and writes it, the vault role cannot see it
-- exists.

create table passkeys (
  id uuid primary key default gen_random_uuid(),
  name text,
  public_key text not null,
  user_id uuid not null references users (id) on delete cascade,
  credential_id text not null unique,
  counter integer not null,
  device_type text not null,
  backed_up boolean not null,
  transports text,
  created_at timestamp with time zone default now(),
  aaguid text
);
--> statement-breakpoint
create index passkeys_user_idx on passkeys (user_id);
--> statement-breakpoint
revoke all on passkeys from safehouse_app;
--> statement-breakpoint
grant select, insert, update, delete on passkeys to safehouse_auth;
--> statement-breakpoint
alter table passkeys enable row level security;
--> statement-breakpoint
create policy passkeys_auth on passkeys for all to safehouse_auth using (true) with check (true);
--> statement-breakpoint

do $$
begin
  if has_table_privilege('safehouse_app', 'passkeys', 'SELECT') then
    raise exception 'the vault role can read passkeys';
  end if;
end
$$;
