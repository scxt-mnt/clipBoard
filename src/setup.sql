-- ONE-TIME SETUP: run this whole file in Supabase > SQL Editor. Replaces the older .sql files. Safe to run again.
create table if not exists teams(id uuid primary key default gen_random_uuid(), name text not null);
create table if not exists profiles(id uuid primary key references auth.users on delete cascade, name text not null, role text not null check(role in('owner','editor')));
create table if not exists campaigns(id uuid primary key default gen_random_uuid(), name text not null, platform text, goal int check(goal>0), max_seconds int check(max_seconds>0), ends date, rules text);
create table if not exists clips(id uuid primary key default gen_random_uuid(), title text not null, creator text, source text, final text, url text,
 deadline date, pub date, platform text default 'YouTube Shorts', duration text, priority text default 'Normal', notes text,
 status int not null default 0 check(status between 0 and 7), editor uuid references profiles on delete set null, version int not null default 1);
alter table clips add column if not exists campaign_id uuid references campaigns on delete set null;
create table if not exists comments(id uuid primary key default gen_random_uuid(), clip_id uuid not null references clips on delete cascade,
 author uuid not null default auth.uid() references profiles, text text not null, created_at timestamptz not null default now());
create table if not exists checks(clip_id uuid references clips on delete cascade, item text, done boolean not null, primary key(clip_id,item));
create table if not exists invites(code text primary key default upper(substr(replace(gen_random_uuid()::text,'-',''),1,12)),
 role text not null default 'editor' check(role in('owner','editor')), expires_at timestamptz not null default now()+interval '7 days', used_by uuid references auth.users on delete set null);
alter table profiles add column if not exists team_id uuid references teams on delete cascade;
alter table clips add column if not exists team_id uuid references teams on delete cascade;
alter table campaigns add column if not exists team_id uuid references teams on delete cascade;
alter table invites add column if not exists team_id uuid references teams on delete cascade;

-- Indexes for RLS and foreign-key lookups (safe to run again).
create index if not exists clips_team_id_idx on clips(team_id);
create index if not exists clips_editor_idx on clips(editor);
create index if not exists clips_campaign_id_idx on clips(campaign_id);
create index if not exists comments_clip_id_idx on comments(clip_id);
create index if not exists profiles_team_id_idx on profiles(team_id);
create index if not exists campaigns_team_id_idx on campaigns(team_id);
create index if not exists invites_team_id_idx on invites(team_id);

-- Keep any data made before teams existed
do $$ declare t uuid; begin
 if exists(select 1 from profiles where team_id is null) then
  insert into teams(name) values('My team') returning id into t;
  update profiles set team_id=t where team_id is null;
  update clips set team_id=t where team_id is null;
  update campaigns set team_id=t where team_id is null;
 end if;
 delete from invites where team_id is null;
end $$;

create or replace function my_team() returns uuid language sql stable security definer set search_path=public as $$select team_id from profiles where id=auth.uid()$$;
create or replace function is_owner() returns boolean language sql stable security definer set search_path=public as $$select exists(select 1 from profiles where id=auth.uid() and role='owner')$$;
alter table clips alter column team_id set default my_team();
alter table campaigns alter column team_id set default my_team();
alter table invites alter column team_id set default my_team();

create or replace function guard_clip() returns trigger language plpgsql as $$
declare free text[]:=array['status','final','notes','version'];
begin
 if auth.uid() is not null and not is_owner() then
  if (to_jsonb(new)-free)<>(to_jsonb(old)-free) then raise exception 'Only the owner can change that'; end if;
  if new.status<>old.status and not(old.status between 1 and 4 and new.status in(2,3)) then raise exception 'Only the owner can set that status'; end if;
 end if;
 new.version:=old.version+1; return new;
end$$;
drop trigger if exists guard on clips;
create trigger guard before update on clips for each row execute function guard_clip();

create or replace function request_revision(clip uuid, note text, v int) returns void language plpgsql as $$
begin
 if not is_owner() or trim(note)='' then raise exception 'Owner and a note required'; end if;
 update clips set status=4 where id=clip and version=v;
 if not found then raise exception 'CONFLICT'; end if;
 insert into comments(clip_id,text) values(clip,'Revision: '||note);
end$$;

drop function if exists enter(text);
drop function if exists choose_role(text);
drop function if exists decide(uuid,boolean);
drop function if exists join_team(text,text,text);

create or replace function my_name() returns text language sql stable as $$select left(coalesce(auth.jwt()->'user_metadata'->>'full_name',split_part(auth.jwt()->>'email','@',1),'Member'),60)$$;
create or replace function create_team(team_name text) returns void language plpgsql security definer set search_path=public as $$
declare t uuid;
begin
 if auth.uid() is null or exists(select 1 from profiles where id=auth.uid()) then raise exception 'You already have a team or need to sign in'; end if;
 insert into teams(name) values(left(trim(team_name),60)) returning id into t;
 insert into profiles(id,name,role,team_id) values(auth.uid(),my_name(),'owner',t);
end$$;
create or replace function join_team(c text) returns void language plpgsql security definer set search_path=public as $$
declare i invites;
begin
 if auth.uid() is null or exists(select 1 from profiles where id=auth.uid()) then raise exception 'You already have a team or need to sign in'; end if;
 update invites set used_by=auth.uid() where code=upper(trim(c)) and used_by is null and expires_at>now() returning * into i;
 if not found then raise exception 'Invite is invalid, used or expired'; end if;
 insert into profiles(id,name,role,team_id) values(auth.uid(),my_name(),i.role,i.team_id);
end$$;

-- Replace all old access rules so each team sees only its own data
do $$ declare p record; begin
 for p in select policyname,tablename from pg_policies where schemaname='public' and tablename in('teams','profiles','clips','campaigns','comments','checks','invites') loop
  execute format('drop policy %I on public.%I',p.policyname,p.tablename); end loop;
end $$;
alter table teams enable row level security; alter table profiles enable row level security; alter table clips enable row level security;
alter table campaigns enable row level security; alter table comments enable row level security; alter table checks enable row level security; alter table invites enable row level security;
create policy r on teams for select using(id=my_team());
create policy r on profiles for select using(team_id=my_team());
create policy r on clips for select using(team_id=my_team() and (is_owner() or editor=auth.uid()));
create policy i on clips for insert with check(team_id=my_team() and is_owner()
 and (editor is null or exists(select 1 from profiles p where p.id=editor)) and (campaign_id is null or exists(select 1 from campaigns k where k.id=campaign_id)));
create policy u on clips for update using(team_id=my_team() and (is_owner() or editor=auth.uid()))
 with check(team_id=my_team() and (editor is null or exists(select 1 from profiles p where p.id=editor)) and (campaign_id is null or exists(select 1 from campaigns k where k.id=campaign_id)));
create policy d on clips for delete using(team_id=my_team() and is_owner());
create policy r on campaigns for select using(team_id=my_team());
create policy w on campaigns for all using(team_id=my_team() and is_owner()) with check(team_id=my_team() and is_owner());
create policy o on invites for all using(team_id=my_team() and is_owner()) with check(team_id=my_team() and is_owner());
create policy r on comments for select using(exists(select 1 from clips where clips.id=clip_id));
create policy i on comments for insert with check(author=auth.uid() and exists(select 1 from clips where clips.id=clip_id));
create policy d on comments for delete using(exists(select 1 from clips where clips.id=clip_id) and (is_owner() or author=auth.uid()));
create policy r on checks for select using(exists(select 1 from clips where clips.id=clip_id));
create policy w on checks for all using(exists(select 1 from clips where clips.id=clip_id) and (is_owner() or item not in
 ('Fixed headline created','Captions/subtitles created','Caption sync checked','Text placement checked','Final video approved','Published URL added')));

grant usage on schema public to authenticated;
grant select on teams, profiles to authenticated;
grant select,insert,update,delete on clips,comments,checks,campaigns,invites to authenticated;

do $$ declare t text; begin
 foreach t in array array['clips','comments','checks','profiles','campaigns'] loop
  if exists(select 1 from pg_publication where pubname='supabase_realtime') and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename=t)
  then execute format('alter publication supabase_realtime add table public.%I',t); end if;
 end loop;
end $$;
notify pgrst,'reload schema';
