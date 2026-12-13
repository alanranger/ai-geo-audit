-- Q1140: record TikTok and YouTube Short as social placements (constraint only; rows inserted separately).
alter table public.marketing_social_placements
  drop constraint marketing_social_placements_placement_check;
alter table public.marketing_social_placements
  add constraint marketing_social_placements_placement_check
  check (placement = any (array[
    'facebook_feed'::text,
    'instagram_feed'::text,
    'instagram_story'::text,
    'linkedin_feed'::text,
    'tiktok_video'::text,
    'youtube_short'::text
  ]));
