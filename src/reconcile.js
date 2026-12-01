'use strict';

const { fetchDevelopedBugs, fetchLastStatusChangeTo } = require('./openproject');
const { release } = require('./config');

/**
 * Build the live bug set for the current release.
 *
 * Without a cutoff → all bugs currently in Developed (correct right after a rollover, since the
 * previous build's bugs were already moved out of Developed).
 * With a cutoff → only bugs whose status moved to Developed AFTER the cutoff (the release-mail
 * send-time). Comparison is in UTC.
 *
 * Returns { bugs: [{id, subject}], totalDeveloped, cutoffIso }.
 */
/** Bugs assigned to `keepAssigneeIds` (mobile APK bugs) stay in Developed and out of the notes. */
function splitKeptBugs(bugs, keepAssigneeIds = release.keepDevelopedAssigneeIds) {
  const keep = new Set(keepAssigneeIds);
  return {
    toMove: bugs.filter(b => !keep.has(b.assigneeId)),
    kept: bugs.filter(b => keep.has(b.assigneeId)),
  };
}

async function reconcileDevelopedBugs({ cutoffIso } = {}) {
  const rows = splitKeptBugs(await fetchDevelopedBugs()).toMove;
  const cutoff = (cutoffIso ?? release.cutoffIso) || '';

  let selected = rows;
  if (cutoff) {
    const cutoffMs = Date.parse(cutoff);
    const movedAt = await Promise.all(rows.map(r => fetchLastStatusChangeTo(r.id, 'Developed')));
    selected = rows.filter((_, i) => movedAt[i] && Date.parse(movedAt[i]) > cutoffMs);
  }

  const bugs = selected
    .map(r => ({ id: r.id, subject: r.subject }))
    .sort((a, b) => a.id - b.id);

  return { bugs, totalDeveloped: rows.length, cutoffIso: cutoff || null };
}

module.exports = { reconcileDevelopedBugs, splitKeptBugs };
