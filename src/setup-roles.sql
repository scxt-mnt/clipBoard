-- Run in Supabase > SQL Editor after schema.sql, campaigns.sql and oauth-invites.sql. Safe to run again.
create table if not exists requests(user_id uuid primary key references auth.users on delete cascade, name text not null, email text, role text not null check(role in('owner','editor')));
alter table requests enable row level security;
drop policy if exists o on requests;
create policy o on requests for select using(is_owner());

drop function if exists choose_role(text);
create function choose_role(r text) returns text language plpgsql security definer set search_path=public as $$
declare em text:=lower(auth.jwt()->>'email'); nm text;
begin
 if auth.uid() is null or r not in('owner','editor') then raise exception 'Sign in again'; end if;
 if coalesce(auth.jwt()->'app_metadata'->>'provider','')<>'google' then raise exception 'Use Google sign-in'; end if;
 if exists(select 1 from profiles where id=auth.uid()) then return 'ok'; end if;
 nm:=left(coalesce(auth.jwt()->'user_metadata'->>'full_name',split_part(em,'@',1)),60);
 perform pg_advisory_xact_lock(1);
 if r='owner' and not exists(select 1 from profiles where role='owner') then
  insert into profiles values(auth.uid(),nm,'owner'); return 'ok';
 end if;
 insert into requests values(auth.uid(),nm,em,r) on conflict(user_id) do update set role=excluded.role;
 return 'pending';
end$$;

drop function if exists decide(uuid,boolean);
create function decide(u uuid, ok boolean) returns void language plpgsql security definer set search_path=public as $$
begin
 if not is_owner() then raise exception 'Owner only'; end if;
 if ok then insert into profiles select user_id,name,role from requests where user_id=u on conflict do nothing; end if;
 delete from requests where user_id=u;
end$$;
notify pgrst,'reload schema';
