-- Performance migration: indexes for RLS checks and foreign-key lookups.
-- Safe to run on an existing database; indexes are skipped if they already exist.
-- Note: these build a regular (write-locking) index. For very large tables, run each
-- statement with CONCURRENTLY outside a transaction during low traffic.
create index if not exists clips_team_id_idx on clips(team_id);
create index if not exists clips_editor_idx on clips(editor);
create index if not exists clips_campaign_id_idx on clips(campaign_id);
create index if not exists comments_clip_id_idx on comments(clip_id);
create index if not exists profiles_team_id_idx on profiles(team_id);
create index if not exists campaigns_team_id_idx on campaigns(team_id);
create index if not exists invites_team_id_idx on invites(team_id);

-- Rollback:
-- drop index if exists clips_team_id_idx;
-- drop index if exists clips_editor_idx;
-- drop index if exists clips_campaign_id_idx;
-- drop index if exists comments_clip_id_idx;
-- drop index if exists profiles_team_id_idx;
-- drop index if exists campaigns_team_id_idx;
-- drop index if exists invites_team_id_idx;
