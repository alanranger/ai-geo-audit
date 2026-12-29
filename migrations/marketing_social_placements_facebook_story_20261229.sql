-- Q1229: allow Facebook Story as a social placement (parity with instagram_story).
alter table public.marketing_social_placements
  drop constraint marketing_social_placements_placement_check;
alter table public.marketing_social_placements
  add constraint marketing_social_placements_placement_check
  check (placement = any (array[
    'facebook_feed'::text,
    'facebook_story'::text,
    'instagram_feed'::text,
    'instagram_story'::text,
    'linkedin_feed'::text,
    'tiktok_video'::text,
    'youtube_short'::text,
    'pinterest_video_pin'::text
  ]));