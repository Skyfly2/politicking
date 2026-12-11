-- politicking: public, read-only scoreboard mirrored from data/index.json.
-- Written only by the sync job (secret key); read by the browser (publishable key).
create table if not exists public.member_scores (
  id               text primary key,          -- bioguide id
  name             text not null,
  party            text not null check (party in ('D','R','I')),
  chamber          text not null check (chamber in ('house','senate')),
  state            text not null,
  district_key     text,
  promise_keeping  smallint check (promise_keeping between 0 and 100),
  donor_alignment  smallint check (donor_alignment between 0 and 100),
  party_alignment  smallint check (party_alignment between 0 and 100),
  -- donor-influence signal: high donor alignment + low promise-keeping
  influence        smallint generated always as
                     ((coalesce(donor_alignment,0) + 100 - coalesce(promise_keeping,0)) / 2) stored,
  tags             text[] not null default '{}',
  updated_at       timestamptz not null default now()
);

create index if not exists member_scores_influence_idx on public.member_scores (influence desc);
create index if not exists member_scores_party_alignment_idx on public.member_scores (party_alignment);

alter table public.member_scores enable row level security;

drop policy if exists "member_scores are public" on public.member_scores;
create policy "member_scores are public" on public.member_scores
  for select to anon, authenticated using (true);

grant select on public.member_scores to anon, authenticated;
revoke insert, update, delete on public.member_scores from anon, authenticated;
