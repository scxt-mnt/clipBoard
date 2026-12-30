-- Run once after schema.sql and campaigns.sql. Then set your own codes (12+ characters), e.g.:
--   insert into invite_codes values('owner','LONG-SECRET-OWNER-CODE'),('editor','LONG-SECRET-EDITOR-CODE');
create table invite_codes(role text primary key check(role in('owner','editor')), code text not null check(length(code)>=12));
alter table invite_codes enable row level security;
create function join_team(n text, r text, c text) returns void language plpgsql security definer set search_path=public as $$
begin
 if auth.uid() is null or not exists(select 1 from invite_codes where role=r and code=c) then raise exception 'Wrong invite code'; end if;
 insert into profiles values(auth.uid(),left(trim(n),60),r) on conflict do nothing;
end$$;
