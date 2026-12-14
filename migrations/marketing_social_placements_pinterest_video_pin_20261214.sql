-- Q2115: record Pinterest video Pin as a social placement (constraint only; rows inserted by Sam reel sync).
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
    'youtube_short'::text,
    'pinterest_video_pin'::text
  ]));
