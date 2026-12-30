-- Run once in Supabase > SQL Editor, AFTER setup.sql. Safe to run again (re-run this after any re-run of setup.sql).
insert into storage.buckets(id,name,public) values('files','files',false) on conflict do nothing;
drop policy if exists f_read on storage.objects; drop policy if exists f_add on storage.objects; drop policy if exists f_del on storage.objects;
-- path: team/clips/clip_id/file or team/campaigns/campaign_id/file
create policy f_read on storage.objects for select to authenticated using(bucket_id='files' and (storage.foldername(name))[1]=my_team()::text
 and ((storage.foldername(name))[2]='campaigns' or exists(select 1 from public.clips c where c.id::text=(storage.foldername(name))[3])));
create policy f_add on storage.objects for insert to authenticated with check(bucket_id='files' and (storage.foldername(name))[1]=my_team()::text
 and (((storage.foldername(name))[2]='campaigns' and is_owner()) or exists(select 1 from public.clips c where c.id::text=(storage.foldername(name))[3])));
create policy f_del on storage.objects for delete to authenticated using(bucket_id='files' and (storage.foldername(name))[1]=my_team()::text and is_owner());

create table if not exists ai_usage(team_id uuid, day date default current_date, n int not null default 0, primary key(team_id,day));
alter table ai_usage enable row level security;
create or replace function use_ai() returns boolean language plpgsql security definer set search_path=public as $$
declare used int;
begin
 if my_team() is null then return false; end if;
 insert into ai_usage(team_id,n) values(my_team(),1) on conflict(team_id,day) do update set n=ai_usage.n+1 returning n into used;
 return used<=60;
end$$;

create or replace function remove_member(u uuid) returns void language plpgsql security definer set search_path=public as $$
declare t uuid:=my_team();
begin
 if t is null or (u=auth.uid() and is_owner()) or (u<>auth.uid() and not is_owner()) then raise exception 'Not allowed'; end if;
 if not exists(select 1 from profiles where id=u and team_id=t) then raise exception 'Not in your team'; end if;
 update clips set editor=null where editor=u and team_id=t;
 update profiles set team_id=null, role='editor' where id=u;
end$$;
create or replace function create_team(team_name text) returns void language plpgsql security definer set search_path=public as $$
declare t uuid;
begin
 if auth.uid() is null or my_team() is not null then raise exception 'You already have a team or need to sign in'; end if;
 insert into teams(name) values(left(trim(team_name),60)) returning id into t;
 insert into profiles(id,name,role,team_id) values(auth.uid(),my_name(),'owner',t) on conflict(id) do update set role='owner',team_id=t;
end$$;
create or replace function join_team(c text) returns void language plpgsql security definer set search_path=public as $$
declare i invites;
begin
 if auth.uid() is null or my_team() is not null then raise exception 'You already have a team or need to sign in'; end if;
 update invites set used_by=auth.uid() where code=upper(trim(c)) and used_by is null and expires_at>now() returning * into i;
 if not found then raise exception 'Invite is invalid, used or expired'; end if;
 insert into profiles(id,name,role,team_id) values(auth.uid(),my_name(),i.role,i.team_id) on conflict(id) do update set role=i.role,team_id=i.team_id;
end$$;
notify pgrst,'reload schema';
