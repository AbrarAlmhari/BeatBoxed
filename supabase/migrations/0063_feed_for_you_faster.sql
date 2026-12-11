-- feed_for_you_mixed (0056): same order, about 13x faster.
--
-- Measured on the live data (913 reviews): one For You page took ~1.9 s in the
-- database, every page. Two parts were most of it:
--   * the music-tag match ran artist_genre_buckets() once per review (~1.1 s);
--     now each distinct raw genre is mapped once, in one set-based step;
--   * counting likes went through the review_likes RLS policy, which runs
--     can_view_review() for every like row (~0.5 s); the function now runs as
--     its owner, so the counts are plain index lookups.
-- With both, a page takes ~150 ms. The top 50 came out identical to 0056's for
-- six real accounts (one without tags, five with 5-8 tag groups).
--
-- Privacy is unchanged: the explicit can_view_profile() and mute filters below
-- were already the rule, it returns review ids only, and the app reads the
-- cards back through the reviews RLS policy (feed.ts hydrate()).
-- Undo with supabase/rollbacks/0063_feed_for_you_faster_rollback.sql.
begin;

set local lock_timeout = '5s';

create or replace function public.feed_for_you_mixed(
  min_chars   int,
  as_of       timestamptz,
  seed        int,
  seen_ids    uuid[] default '{}',
  after_score double precision default null,
  after_id    uuid default null,
  page_size   int default 20
)
returns table (review_id uuid, created_at timestamptz, score double precision)
language sql
security definer
set search_path = ''
stable
as $$
  with me as (
    select (select auth.uid()) as id,
      coalesce((select p.favorite_genres from public.profiles p where p.id = (select auth.uid())), '{}'::text[]) as genres,
      public.tag_buckets((select p.favorite_genres from public.profiles p where p.id = (select auth.uid()))) as tag_buckets
  ),
  eligible as materialized (
    select r.id, r.user_id, r.song_id, r.created_at, r.body, s.artist_id, s.genre
      from public.reviews r
      join public.songs s on s.id = r.song_id
      cross join me
     where me.id is not null
       and r.user_id <> me.id
       and public.can_view_profile(me.id, r.user_id)
       and not exists (select 1 from public.user_mutes um where um.muter_id = me.id and um.muted_id = r.user_id)
       and char_length(btrim(coalesce(r.body, ''))) >= min_chars
       and r.created_at <= as_of
  ),
  artist_genres as (
    select a.id, lower(trim(g)) as raw
      from public.artists a, unnest(coalesce(a.genres_raw, '{}'::text[])) as g
     where a.id in (select distinct e.artist_id from eligible e)
  ),
  raw_bucket as materialized (
    select d.raw, coalesce(
             (select m.bucket from public.genre_map m where m.raw = d.raw),
             (select p.bucket from public.genre_patterns p where d.raw like p.pattern order by p.priority limit 1),
             'Other') as bucket
      from (select distinct raw from artist_genres) d
  ),
  artist_top as (
    select x.id, x.bucket
      from (
        select ag.id, rb.bucket,
               row_number() over (partition by ag.id order by count(*) desc, b.priority) as rn
          from artist_genres ag
          join raw_bucket rb on rb.raw = ag.raw
          join public.genre_buckets b on b.name = rb.bucket
         where rb.bucket <> 'Other'
         group by ag.id, rb.bucket, b.priority
      ) x
     where x.rn <= 2
  ),
  tag_artists as materialized (
    select distinct t.id from artist_top t cross join me where t.bucket = any (me.tag_buckets)
  ),
  candidates as materialized (
    select e.id, e.user_id, e.created_at,
      ( 1
        + ln(1 + (select count(*) from public.review_likes l where l.review_id = e.id)
               + 2 * (select count(*) from public.review_comments c where c.review_id = e.id))
        + 1.5 * (exists (select 1 from public.follows f where f.user_id = me.id and f.artist_id = e.artist_id))::int
        + 1.0 * (exists (select 1 from public.song_likes sl where sl.user_id = me.id and sl.song_id = e.song_id))::int
        + 1.0 * (exists (select 1 from public.reviews mine where mine.user_id = me.id and mine.song_id = e.song_id))::int
        + 0.5 * (e.genre is not null and e.genre = any (me.genres))::int
        + 0.5 * (public.viewer_follows(e.user_id))::int
        + 0.5 * ln(1 + least(char_length(btrim(coalesce(e.body, ''))), 400) / 50.0)
        + 0.75 * (exists (select 1 from tag_artists ta where ta.id = e.artist_id))::int
        + 0.5 * (exists (select 1 from public.song_likes sl2 join public.songs s2 on s2.id = sl2.song_id
                          where sl2.user_id = me.id and s2.artist_id = e.artist_id and s2.id <> e.song_id))::int
      ) as base
      from eligible e cross join me
  ),
  timed as (
    select c.id, c.user_id, c.created_at,
      c.base / power(greatest(extract(epoch from (as_of - c.created_at)) / 3600.0, 0) + 12, 0.8)
      * (0.9 + 0.2 * ((('x' || substr(md5(seed::text || c.id::text), 1, 8))::bit(32)::int::double precision + 2147483648) / 4294967296.0))
      * case when c.id = any (coalesce(seen_ids, '{}'::uuid[])) then 0.35 else 1 end as s1
      from candidates c
  ),
  spread as (
    select t.id, t.created_at,
      t.s1 * power(0.45, (row_number() over (partition by t.user_id order by t.s1 desc, t.id desc)) - 1) as score
      from timed t
  ),
  keyed as (select sp.id, sp.created_at, round(sp.score::numeric, 12) as score from spread sp)
  select k.id, k.created_at, k.score::double precision
    from keyed k
   where after_score is null
      or k.score < after_score::numeric
      or (k.score = after_score::numeric and k.id < after_id)
   order by k.score desc, k.id desc
   limit least(greatest(page_size, 1), 50);
$$;

revoke all on function public.feed_for_you_mixed(int, timestamptz, int, uuid[], double precision, uuid, int) from public;
revoke execute on function public.feed_for_you_mixed(int, timestamptz, int, uuid[], double precision, uuid, int) from anon;
grant execute on function public.feed_for_you_mixed(int, timestamptz, int, uuid[], double precision, uuid, int) to authenticated;

commit;
