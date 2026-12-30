-- Run once in Supabase > SQL Editor (after schema.sql).
create table campaigns(id uuid primary key default gen_random_uuid(), name text not null, platform text, goal int check(goal>0), max_seconds int check(max_seconds>0), ends date, rules text);
alter table clips add column campaign_id uuid references campaigns on delete set null;
alter table campaigns enable row level security;
create policy r on campaigns for select using(is_member());
create policy w on campaigns for all using(is_owner()) with check(is_owner());
alter publication supabase_realtime add table campaigns;
