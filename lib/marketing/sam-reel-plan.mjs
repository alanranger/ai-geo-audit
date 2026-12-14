/**
 * Read SAM-REEL-MASTER-PLAN.xlsx (sheet Reels) into one object per reel. Excel serial dates → ISO days.
 */
import fs from 'node:fs';
import xlsx from 'xlsx';
import { toExcelDate } from '../excel-date.mjs';
import { xlsxPath } from './sam-reel-config.mjs';

const HEADS = [
  ['reel_id', /^reel id$/],
  ['priority', /^priority$/],
  ['status', /^status$/],
  ['phase', /^phase$/],
  ['source_video', /^source video$/],
  ['lessons', /^lessons$/],
  ['title', /^reel title/],
  ['start', /^start/],
  ['end', /^end/],
  ['length_s', /^length/],
  ['schedule_n', /^schedule #$/],
  ['suggested_date', /^suggested date$/],
  ['notes', /^notes$/],
  ['built_file', /^built file$/],
  ['source_video_file', /^source video file$/]
];

const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

function headerMap(header) {
  const names = header.map(norm);
  const out = {};
  for (const [key, re] of HEADS) out[key] = names.findIndex((h) => re.test(h));
  return out.reel_id >= 0 && out.title >= 0 ? out : null;
}

function cell(row, cols, key) {
  const i = cols[key];
  return i >= 0 ? row[i] : '';
}

export function planStatus(row) {
  const blob = `${row.status || ''} ${row.notes || ''}`.toLowerCase();
  if (/not in final/.test(blob)) return 'not_in_final_video';
  if (/\bpublished\b/.test(blob)) return 'published';
  if (/\bscheduled\b/.test(blob)) return 'scheduled';
  if (/\bapproved\b/.test(blob)) return 'approved';
  if (/\bbuilt\b/.test(blob) || String(row.built_file || '').trim()) return 'built';
  return 'planned';
}

/** Suggested London calendar day at 18:00 Europe/London. */
export function plannedAtLondon(isoDay, hm = '18:00') {
  if (!isoDay) return null;
  const guess = new Date(`${isoDay}T${hm}:00Z`);
  const shown = guess.toLocaleString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hour12: false });
  const [h, m] = shown.split(':').map(Number);
  const [wantH, wantM] = hm.split(':').map(Number);
  guess.setUTCMinutes(guess.getUTCMinutes() + (wantH * 60 + wantM) - (h * 60 + m));
  return guess.toISOString();
}

function parseRow(row, cols) {
  const reel_id = String(cell(row, cols, 'reel_id') ?? '').trim();
  const title = String(cell(row, cols, 'title') ?? '').trim();
  if (!reel_id || !title) return null;
  const suggested_date = toExcelDate(cell(row, cols, 'suggested_date'));
  const raw = {
    reel_id, title,
    priority: String(cell(row, cols, 'priority') ?? '').trim() || null,
    status: String(cell(row, cols, 'status') ?? '').trim() || null,
    phase: String(cell(row, cols, 'phase') ?? '').trim() || null,
    source_video: String(cell(row, cols, 'source_video') ?? '').trim() || null,
    lessons: String(cell(row, cols, 'lessons') ?? '').trim() || null,
    start: String(cell(row, cols, 'start') ?? '').trim() || null,
    end: String(cell(row, cols, 'end') ?? '').trim() || null,
    length_s: Number(cell(row, cols, 'length_s')) || null,
    schedule_n: Number(cell(row, cols, 'schedule_n')) || null,
    suggested_date,
    notes: String(cell(row, cols, 'notes') ?? '').trim() || null,
    built_file: String(cell(row, cols, 'built_file') ?? '').trim() || null,
    source_video_file: String(cell(row, cols, 'source_video_file') ?? '').trim() || null
  };
  raw.plan_status = planStatus(raw);
  raw.planned_at = plannedAtLondon(suggested_date);
  return raw;
}

export function parseSamReelSheet(wb) {
  const name = (wb.SheetNames || []).find((n) => String(n).trim() === 'Reels');
  if (!name) throw new Error('Sam reel plan: sheet "Reels" is missing');
  const grid = xlsx.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' });
  let cols = null;
  let header = 0;
  for (let i = 0; i < Math.min(10, grid.length); i++) {
    cols = headerMap(grid[i] || []);
    if (cols) { header = i; break; }
  }
  if (!cols) throw new Error('Sam reel plan: header row not found');
  const rows = [];
  for (let r = header + 1; r < grid.length; r++) {
    const out = parseRow(grid[r] || [], cols);
    if (out) rows.push(out);
  }
  return rows;
}

export function readSamReelPlan(file = xlsxPath()) {
  if (!fs.existsSync(file)) throw new Error(`Sam reel plan file not found: ${file}`);
  const wb = xlsx.read(fs.readFileSync(file), { type: 'buffer', cellDates: false, raw: true });
  return parseSamReelSheet(wb);
}
