-- Run once in Supabase > SQL Editor, AFTER setup.sql and upgrade.sql. Safe to run again.
-- Lets owners delete any feedback on their team's clips, and lets members delete feedback they wrote.
-- (setup.sql now includes this policy for fresh installs.)
drop policy if exists d on public.comments;
create policy d on comments for delete to authenticated using(
 exists(select 1 from clips where clips.id=clip_id) and (is_owner() or author=auth.uid())
);
notify pgrst,'reload schema';
