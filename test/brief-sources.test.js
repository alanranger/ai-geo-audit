import test from "node:test";
import assert from "node:assert/strict";
import {
  applyStepCompleteness,
  formatFootLine
} from "../lib/ceo-weekly/step-completeness.js";
import {
  assessAdsSync,
  assessGa4Week,
  collectBriefFailures,
  missingYmd
} from "../lib/ceo-weekly/brief-sources.js";

test("truncated ga4_sync yields ok:false", () => {
  const out = applyStepCompleteness("ga4_sync", {
    done: true, ok: true,
    body: { missing_days: ["2026-12-19", "2026-12-20"] }
  });
  assert.equal(out.ok, false);
  assert.match(out.error, /Google Analytics/);
});

test("formatFootLine lists named sources", () => {
  const line = formatFootLine([{ key: "ga4_sync", name: "Google Analytics", reason: "no data for 19–20 Dec" }], "2026-12-16T10:00:00Z");
  assert.equal(line.ok, false);
  assert.match(line.text, /Not complete/);
  assert.match(line.text, /Google Analytics/);
});

test("assessAdsSync flags stale sync", () => {
  const week = { from: "2026-12-21", to: "2026-12-27" };
  const fail = assessAdsSync(null, week, Date.now(), null);
  assert.equal(fail.key, "chatgpt_ads");
});

test("assessGa4Week finds missing days", () => {
  const f = assessGa4Week(["2026-12-21"], { from: "2026-12-21", to: "2026-12-23" });
  assert.equal(f.key, "ga4_sync");
});

test("collectBriefFailures merges stale step keys", () => {
  const f = collectBriefFailures({
    stale_refresh_steps: ["schema_qa"],
    marketing_week: { week: { from: "2026-12-21", to: "2026-12-27" }, ga4Dates: ["2026-12-21","2026-12-22","2026-12-23","2026-12-24","2026-12-25","2026-12-26","2026-12-27"], daily: [], yt: [{ captured_date: "2026-12-21" }, { captured_date: "2026-12-27" }], emails: [] },
    slim: { asOfYmd: "2026-12-28" }
  }, Date.parse("2026-12-28T09:00:00Z"));
  assert.ok(f.some((x) => x.key === "schema_qa"));
});
