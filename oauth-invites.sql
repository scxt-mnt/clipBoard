-- Run once in Supabase > SQL Editor, after schema.sql and campaigns.sql.
-- Then add the owner's real Google email (lowercase):
--   insert into owner_emails values('owner@gmail.com');
drop function if exists join_team(text,text,text);
drop table if exists invite_codes;
create table owner_emails(email text primary key);
alter table owner_emails enable row level security;
create table invites(code text primary key default upper(substr(replace(gen_random_uuid()::text,'-',''),1,12)),
 role text not null default 'editor' check(role in('owner','editor')),
 expires_at timestamptz not null default now()+interval '7 days', used_by uuid references auth.users on delete set null);
alter table invites enable row level security;
create policy o on invites for all using(is_owner()) with check(is_owner());
create function enter(c text default null) returns void language plpgsql security definer set search_path=public as $$
declare r text; em text:=lower(auth.jwt()->>'email');
 nm text:=left(coalesce(auth.jwt()->'user_metadata'->>'full_name',split_part(auth.jwt()->>'email','@',1)),60);
begin
 if auth.uid() is null or exists(select 1 from profiles where id=auth.uid()) then return; end if;
 if coalesce(auth.jwt()->'app_metadata'->>'provider','')<>'google' then raise exception 'Use Google sign-in'; end if;
 if exists(select 1 from owner_emails where email=em) then r:='owner';
 elsif c is null then return;
 else
  update invites set used_by=auth.uid() where code=upper(trim(c)) and used_by is null and expires_at>now() returning role into r;
  if r is null then raise exception 'Invite is invalid, used or expired'; end if;
 end if;
 insert into profiles values(auth.uid(),nm,r);
end$$;
