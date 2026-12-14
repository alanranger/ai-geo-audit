/**
 * Sam reel series: paths and delivery map. No Drive path is hard-coded — SAM_REEL_PLAN_DIR, else data/sam-reels.
 */
import path from 'node:path';

export const PROP = 'https://www.alanranger.com';
export const SERIES = 'Sam reels';
export const FILE = 'SAM-REEL-MASTER-PLAN.xlsx';
export const SHEET = 'Reels';
export const PREFIX = 'sam-reel';
export const SET_BY = 'Cursor (Sam reel plan sync)';
export const assetKey = (id) => `video|${PREFIX}|${id}`;
export const stepKey = (id) => `${PREFIX}|${id}`;
export const isSamReelKey = (k) => String(k || '').startsWith(`${PREFIX}|`) || String(k || '').startsWith(`video|${PREFIX}|`);

export const PLACEMENTS = [
  'instagram_feed',
  'facebook_feed',
  'tiktok_video',
  'youtube_short',
  'pinterest_video_pin'
];

export function planDir() {
  return process.env.SAM_REEL_PLAN_DIR || path.join(process.cwd(), 'data', 'sam-reels');
}

export function xlsxPath() {
  return path.join(planDir(), FILE);
}
