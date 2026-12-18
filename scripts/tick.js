'use strict';

/**
 * Cron entrypoint for the GitHub Actions + GitHub Pages model.
 *
 * Each run (every ~10-15 min, or on manual dispatch):
 *   1. Reconcile the live bug set from OpenProject and (re)render the live draft doc.
 *   2. Check the "CADP - QA Release" Outlook thread; if a newer version was announced,
 *      roll over (freeze vN, move its bugs Developed→Ready-for-Testing, reply in thread, open v(N+1)).
 *   3. Write the site root release-history page (all builds, opens on the latest).
 *
 * Runs to completion and exits; the workflow then commits `site/` and deploys it to Pages.
 * No long-running server — GitHub Actions is the scheduler, GitHub Pages is the host.
 */

const { createStore } = require('../src/store');
const svc = require('../src/service');
const mailwatch = require('../src/mailwatch');
const { performRollover } = require('../src/rollover');
const { fetchAccountTimeZone } = require('../src/openproject');
const { htmlToPdf } = require('../src/pdf');

/**
 * Generate PDFs alongside each version: always refresh the live version (its content changes),
 * and backfill any frozen version missing a PDF. The live PDF is also copied to /latest.pdf for a
 * stable download link. No-ops cleanly if puppeteer/Chromium isn't available (e.g. local dev).
 */
async function ensurePdfs(store, liveVersion) {
  if (!store.writePdf) return { skipped: 'store has no pdf support' };
  const versions = await store.listVersions();
  const generated = [];
  for (const v of versions) {
    const needed = v === liveVersion || !(await store.pdfExists(v));
    if (!needed) continue;
    const html = await store.readBuild(v);
    if (!html) continue;
    try {
      const pdf = await htmlToPdf(html);
      await store.writePdf(v, pdf);
      if (v === liveVersion && store.writeLatestPdf) await store.writeLatestPdf(pdf);
      generated.push(v);
    } catch (e) {
      if (e.code === 'PDF_UNAVAILABLE') return { skipped: 'puppeteer unavailable' };
      console.warn(`pdf gen failed v${v}:`, e.message);
    }
  }
  return { generated };
}

async function main() {
  const store = createStore();

  // Manual version bump (Actions → Run workflow → rollover: true) — the stand-in for the mail
  // trigger when Microsoft Graph isn't configured. Freezes the current version, moves its bugs to
  // Ready for Testing, and opens the next version. ROLLOVER_DRYRUN=true previews with no changes.
  if (/^(1|true|yes)$/i.test(process.env.ROLLOVER || '')) {
    const dryRun = /^(1|true|yes)$/i.test(process.env.ROLLOVER_DRYRUN || '');
     const versionOnly = /^(1|true|yes)$/i.test(process.env.ROLLOVER_VERSION_ONLY || '');
    // Guard: you must type the CURRENT live version to bump. A repeated click can't bump twice —
    // after the first bump the live version changes, so the same confirm value no longer matches.
    const confirm = String(process.env.ROLLOVER_CONFIRM || '').trim();
    const st = await store.readState();
    if (confirm !== String(st.liveVersion)) {
      console.log(`rollover SKIPPED: confirm_version "${confirm || '(empty)'}" must equal the current live version (${st.liveVersion}) to proceed — guards against accidental double-bumps.`);
    } else {
      const tz = await fetchAccountTimeZone().catch(() => 'Asia/Kolkata');
      const audit = await performRollover(
        { store, releaseDate: svc.displayDate(tz), cutoffIso: new Date().toISOString(), mailId: null, tz },
        { dryRun, versionOnly }
      );
      console.log(`manual rollover${dryRun ? ' (DRY RUN)' : ''}${versionOnly ? ' (VERSION-ONLY — no status changes)' : ''}: BUILD ${audit.version} → live ${audit.nextVersion}; ` +
        `moved ${audit.moved.length}, skipped ${audit.skipped.length}, failed ${audit.failed.length}`);
      if (audit.moved.length) console.log(`  moved IDs: ${audit.moved.join(', ')}`);
    }
  }

  const reconcile = await svc.tickReconcile(store);
  console.log(`reconcile: liveVersion=${reconcile.liveVersion} bugs=${reconcile.bugCount} tz=${reconcile.tz}` +
    (reconcile.narrativeCounts ? ` narrative(tagged=${reconcile.narrativeCounts.tagged})` : ''));

  let rollover = { skipped: 'graph not configured' };
  try {
    rollover = await mailwatch.checkAndRollover({ store });
  } catch (e) {
    rollover = { error: e.message };
  }
  console.log('mail-watch:', JSON.stringify(rollover));

  const latest = await svc.latestVersion(store);
  if (store.writeLatestIndex) await store.writeLatestIndex(latest);
  console.log(`latest version: ${latest} (site root history page opens here)`);

  const pdf = await ensurePdfs(store, latest);
  console.log('pdf:', JSON.stringify(pdf));
}

main().catch(e => { console.error('tick failed:', e.message); process.exit(1); });
