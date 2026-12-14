/**
 * Sam reel series: paths and delivery map. The live plan is the Drive xlsx on Alan's PC.
 * Vercel cannot read Drive — Sync queues for the PC collector. No repo-copy fallback.
 */
import fs from 'node:fs';
import os from 'node:os';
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

export function planDirs() {
  const home = os.homedir();
  return [
    process.env.SAM_REEL_PLAN_DIR,
    path.join(home, 'Google Drive', 'Academy', 'Academy Short reels social media'),
    path.join(home, 'Google Drive', 'My Drive', 'Academy', 'Academy Short reels social media')
  ].filter(Boolean);
}

export function xlsxPath() {
  const explicit = process.env.SAM_REEL_PLAN_FILE;
  if (explicit) {
    if (!fs.existsSync(explicit)) throw new Error(`Sam reel plan file not found: ${explicit}`);
    return explicit;
  }
  for (const dir of planDirs()) {
    const p = path.join(dir, FILE);
    if (fs.existsSync(p)) return p;
  }
  throw new Error('Sam reel plan: live Drive file not found. Set SAM_REEL_PLAN_DIR to the Google Drive folder "Academy Short reels social media". This job runs on Alan\'s PC — Vercel cannot read Drive and must not use a repo copy.');
}
