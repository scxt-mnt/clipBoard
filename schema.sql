-- SETUP
-- 1. Run this whole file in Supabase > SQL Editor.
-- 2. Authentication: turn OFF new user sign-ups, then add both users (email + password).
-- 3. Run, with your real emails:
--    insert into profiles select id,'Owner name','owner' from auth.users where email='you@example.com';
--    insert into profiles select id,'Editor name','editor' from auth.users where email='editor@example.com';
create table profiles(id uuid primary key references auth.users on delete cascade, name text not null, role text not null check(role in('owner','editor')));
create table clips(id uuid primary key default gen_random_uuid(), title text not null, creator text, source text, final text, url text,
 deadline date, pub date, platform text default 'YouTube Shorts', duration text, priority text default 'Normal', notes text,
 status int not null default 0 check(status between 0 and 7), editor uuid references profiles on delete set null, version int not null default 1);
create table comments(id uuid primary key default gen_random_uuid(), clip_id uuid not null references clips on delete cascade,
 author uuid not null default auth.uid() references profiles, text text not null, created_at timestamptz not null default now());
create table checks(clip_id uuid references clips on delete cascade, item text, done boolean not null, primary key(clip_id,item));

create function is_owner() returns boolean language sql stable security definer set search_path=public as
$$select exists(select 1 from profiles where id=auth.uid() and role='owner')$$;
create function is_member() returns boolean language sql stable security definer set search_path=public as
$$select exists(select 1 from profiles where id=auth.uid())$$;

create function guard_clip() returns trigger language plpgsql as $$
declare free text[]:=array['status','final','notes','version'];
begin
 if auth.uid() is not null and not is_owner() then
  if (to_jsonb(new)-free)<>(to_jsonb(old)-free) then raise exception 'Only the owner can change that'; end if;
  if new.status<>old.status and not(old.status between 1 and 4 and new.status in(2,3)) then raise exception 'Only the owner can set that status'; end if;
 end if;
 new.version:=old.version+1; return new;
end$$;
create trigger guard before update on clips for each row execute function guard_clip();

create function request_revision(clip uuid, note text, v int) returns void language plpgsql as $$
begin
 if not is_owner() or trim(note)='' then raise exception 'Owner and a note required'; end if;
 update clips set status=4 where id=clip and version=v;
 if not found then raise exception 'CONFLICT'; end if;
 insert into comments(clip_id,text) values(clip,'Revision: '||note);
end$$;

alter table profiles enable row level security; alter table clips enable row level security;
alter table comments enable row level security; alter table checks enable row level security;
create policy a on profiles for select using(is_member());
create policy r on clips for select using(is_owner() or (is_member() and editor=auth.uid()));
create policy i on clips for insert with check(is_owner());
create policy u on clips for update using(is_owner() or (is_member() and editor=auth.uid()));
create policy d on clips for delete using(is_owner());
create policy r on comments for select using(exists(select 1 from clips where clips.id=clip_id));
create policy i on comments for insert with check(author=auth.uid() and exists(select 1 from clips where clips.id=clip_id));
create policy r on checks for select using(exists(select 1 from clips where clips.id=clip_id));
create policy w on checks for all using(exists(select 1 from clips where clips.id=clip_id) and (is_owner() or item not in
 ('Fixed headline created','Captions/subtitles created','Caption sync checked','Text placement checked','Final video approved','Published URL added')));
alter publication supabase_realtime add table clips,comments,checks,profiles;
