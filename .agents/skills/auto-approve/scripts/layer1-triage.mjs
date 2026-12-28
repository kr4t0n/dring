#!/usr/bin/env node
/**
 * Layer-1 deterministic QA triage and blind Layer-2 audit packet generator for dring.
 *
 * Works against any dring deployment via:
 *   1. Direct PostgreSQL connection (`DATABASE_URL` env var or `--env-file`), OR
 *   2. Offline JSON rows exported from Postgres (`--print-sql` + `--input <rows.json>`).
 *
 * Strictly READ-ONLY: never mutates the database and never leaks review decisions
 * into the anonymized Layer-2 audit packet.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function printHelp() {
  console.log(`Usage: node layer1-triage.mjs [options]

Options:
  --matches <id1,id2,...>              Target match UUIDs to triage (required unless --input)
  --calibration-matches <id1,id2,...>  Match UUIDs for annotator calibration stats (default: --matches)
  --env-file <path>                    Optional .env file to load DATABASE_URL from
  --input <rows.json>                  Read pre-exported SQL JSON rows instead of connecting to Postgres
  --print-sql                          Print the read-only SQL query for manual export and exit
  --out <dir>                          Output directory (default: /tmp/dring-auto-approve)
  --include-reviewed                   Include already-reviewed rev-1 tickets (for blind validation only)
  --disable-annotator-cal              Disable annotator-level calibration gating (recommended for 1-2 ticket cohorts)
  --cal-min-swaps <n>                  Min swap checks for annotator trust (default: 4)
  --cal-min-strong-pct <n>             Min annotator strong-peer agreement % (default: 75)
  --min-first-view-sec <n>             Min first-view dwell time on base items in seconds (default: 20)
  --min-note-len <n>                   Min normalized note length in chars (default: 10)
  --require-4dims                      Require all items to mention all 4 slides rubric dimensions (trial rubrics only)
  -h, --help                           Show this help
`);
}

function parseArgs(argv) {
  const opts = {
    matches: [],
    calibrationMatches: [],
    envFile: null,
    input: null,
    printSql: false,
    out: '/tmp/dring-auto-approve',
    includeReviewed: false,
    disableAnnotatorCal: false,
    calMinSwaps: 4,
    calMinStrongPct: 75,
    minFirstViewSec: 20,
    minNoteLen: 10,
    require4Dims: false,
    help: false,
  };

  const splitIds = (val) =>
    String(val || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--print-sql') opts.printSql = true;
    else if (a === '--include-reviewed') opts.includeReviewed = true;
    else if (a === '--disable-annotator-cal') opts.disableAnnotatorCal = true;
    else if (a === '--require-4dims') opts.require4Dims = true;
    else if (a === '--matches') opts.matches.push(...splitIds(argv[++i]));
    else if (a === '--calibration-matches') opts.calibrationMatches.push(...splitIds(argv[++i]));
    else if (a === '--env-file') opts.envFile = argv[++i];
    else if (a === '--input') opts.input = argv[++i];
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--cal-min-swaps') opts.calMinSwaps = Number(argv[++i]);
    else if (a === '--cal-min-strong-pct') opts.calMinStrongPct = Number(argv[++i]);
    else if (a === '--min-first-view-sec') opts.minFirstViewSec = Number(argv[++i]);
    else if (a === '--min-note-len') opts.minNoteLen = Number(argv[++i]);
    else throw new Error(`Unknown argument: ${a}`);
  }

  for (const id of [...opts.matches, ...opts.calibrationMatches]) {
    if (!UUID_RE.test(id)) throw new Error(`Invalid match UUID: ${id}`);
  }
  if (opts.calibrationMatches.length === 0) {
    opts.calibrationMatches = [...opts.matches];
  }
  return opts;
}

function loadEnvFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return {};
  const vars = {};
  const text = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    vars[key] = val;
  }
  return vars;
}

function buildReadOnlySql(allMatchIds, includeReviewed) {
  const idList = allMatchIds.map((id) => `'${id}'::uuid`).join(', ');
  const revClause = includeReviewed ? 'a.revision = 1' : 'a.revision = t.revision';
  return `SELECT
  t.id AS ticket_id,
  t.match_id,
  m.name AS match_name,
  t.sequence_number,
  t.status,
  t.revision,
  t.annotator_id,
  u.name AS annotator_name,
  t.reviewer_id,
  r.name AS reviewer_name,
  (SELECT COUNT(*)::int FROM ticket_items ti2 WHERE ti2.ticket_id = t.id) AS expected_item_count,
  ti.id AS item_id,
  ti.item_order,
  ti.match_pair_id,
  ti.display_order,
  ti.is_consistency_check,
  a.raw_overall_choice,
  a.raw_dimension_scores,
  a.canonical_overall_choice,
  a.canonical_dimension_scores,
  a.note,
  a.time_spent_ms,
  tk.title AS task_title,
  p.prompt_text AS prompt_text
FROM tickets t
JOIN matches m ON m.id = t.match_id
JOIN users u ON u.id = t.annotator_id
LEFT JOIN users r ON r.id = t.reviewer_id
JOIN ticket_items ti ON ti.ticket_id = t.id
JOIN match_pairs mp ON mp.id = ti.match_pair_id
JOIN tasks tk ON tk.id = mp.task_id
JOIN prompts p ON p.id = mp.prompt_id
JOIN annotations a ON a.ticket_item_id = ti.id AND ${revClause} AND a.is_draft = false
WHERE t.match_id IN (${idList})
  AND t.status IN ('submitted', 'in_review', 'approved'${includeReviewed ? ", 'rejected', 'aborted'" : ''})
ORDER BY t.match_id, t.sequence_number, ti.item_order;`;
}

async function loadPgClientConstructor() {
  // Resolve pg from apps/api/package.json inside the dring monorepo, falling back to global/local resolution
  const apiPkgUrl = new URL('../../../../apps/api/package.json', import.meta.url);
  if (fs.existsSync(apiPkgUrl)) {
    const req = createRequire(apiPkgUrl);
    return req('pg').Client;
  }
  const pgMod = await import('pg');
  return (pgMod.default || pgMod).Client;
}

async function fetchRowsFromPostgres(databaseUrl, allMatchIds, includeReviewed) {
  const Client = await loadPgClientConstructor();
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const sql = buildReadOnlySql(allMatchIds, includeReviewed);
    const res = await client.query(sql);
    return res.rows;
  } finally {
    await client.end();
  }
}

function charBigrams(str) {
  const clean = String(str || '').replace(/[\s，。、；：！？,.!?;:()（）[\]【】"'“”‘’\n\r]/g, '');
  const set = new Set();
  for (let i = 0; i < clean.length - 1; i++) {
    set.add(clean.slice(i, i + 2));
  }
  return set;
}

function jaccard(a, b) {
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

function hasAll4DimKeywords(note) {
  const s = String(note || '');
  return (
    /(视觉|美学|visual|aesthetic)/i.test(s) &&
    /(布局|层级|layout|hierarchy)/i.test(s) &&
    /(内容|忠实|content|fidelity)/i.test(s) &&
    /(连贯|节奏|coherence|pacing|flow)/i.test(s)
  );
}

function buildPairVotes(tickets) {
  // matchPairId -> Map(annotatorId -> canonicalChoice) (first view per annotator per pair)
  const pairVotes = new Map();
  for (const tk of tickets) {
    const seen = new Set();
    for (const it of tk.items) {
      if (!it.canonical_overall_choice || seen.has(it.match_pair_id)) continue;
      seen.add(it.match_pair_id);
      if (!pairVotes.has(it.match_pair_id)) pairVotes.set(it.match_pair_id, new Map());
      pairVotes.get(it.match_pair_id).set(tk.annotatorId, it.canonical_overall_choice);
    }
  }
  return pairVotes;
}

function computeAnnotatorCalibration(calTickets) {
  const pairVotes = buildPairVotes(calTickets);

  // Supports both within-ticket and cross-ticket swap consistency by grouping by (annotatorId, matchPairId)
  const byAnnPair = new Map(); // `${annId}:${pairId}` -> canonicalChoice[]
  for (const tk of calTickets) {
    for (const it of tk.items) {
      if (!it.canonical_overall_choice) continue;
      const k = `${tk.annotatorId}:${it.match_pair_id}`;
      if (!byAnnPair.has(k)) byAnnPair.set(k, []);
      byAnnPair.get(k).push(it.canonical_overall_choice);
    }
  }

  const annSwap = new Map();
  for (const [k, choices] of byAnnPair.entries()) {
    if (choices.length < 2) continue;
    const annId = k.split(':')[0];
    const st = annSwap.get(annId) || { hit: 0, total: 0 };
    const first = choices[0];
    for (let i = 1; i < choices.length; i++) {
      st.total++;
      if (choices[i] === first) st.hit++;
    }
    annSwap.set(annId, st);
  }

  const annStrong = new Map();
  for (const votes of pairVotes.values()) {
    for (const [annId, myChoice] of votes.entries()) {
      const counts = {};
      let peers = 0;
      for (const [otherId, ch] of votes.entries()) {
        if (otherId === annId) continue;
        counts[ch] = (counts[ch] || 0) + 1;
        peers++;
      }
      if (peers < 2) continue;
      const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      if (top[1] / peers >= 0.75) {
        const st = annStrong.get(annId) || { hit: 0, total: 0 };
        st.total++;
        if (myChoice === top[0]) st.hit++;
        annStrong.set(annId, st);
      }
    }
  }

  return { annSwap, annStrong };
}

function formatAuditPacket(candidates) {
  const blocks = [];
  for (const c of candidates) {
    const lines = [
      `=== ${c.candId} | peer=${c.metrics.peer} strong=${c.metrics.strong} maxJac=${c.metrics.maxJac} avgJac=${c.metrics.avgJac} swapDimFlips=${c.metrics.swapDimFlips} med1st=${c.metrics.med1stSec}s min1st=${c.metrics.min1stSec}s ===`,
    ];
    for (const it of c.blindItems) {
      const rStr = Object.entries(it.rawDims || {})
        .map(([k, v]) => `${k[0]}:${Number(v) > 0 ? `+${v}` : v}`)
        .join(' ');
      const cStr = Object.entries(it.canDims || {})
        .map(([k, v]) => `${k[0]}:${Number(v) > 0 ? `+${v}` : v}`)
        .join(' ');
      lines.push(
        `  [${it.order}] pair=${it.pairTag} ${it.display}${it.isRepeat ? '(SWAP)' : ''} raw=${it.rawChoice} can=${it.canChoice} ${it.sec}s | rawDims(${rStr}) canDims(${cStr})`,
      );
      lines.push(`      title: ${it.taskTitle}`);
      lines.push(`      prompt: ${it.promptSnippet.replace(/\s+/g, ' ')}`);
      lines.push(`      note: ${it.note.replace(/\s+/g, ' ')}`);
    }
    blocks.push(lines.join('\n'));
  }
  return `${blocks.join('\n\n')}\n`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  const envFromFile = loadEnvFile(opts.envFile);
  const databaseUrl = process.env.DATABASE_URL || envFromFile.DATABASE_URL;

  const allMatchIds = [...new Set([...opts.matches, ...opts.calibrationMatches])];
  if (opts.printSql) {
    if (allMatchIds.length === 0) {
      throw new Error('--print-sql requires --matches <id1,id2,...>');
    }
    console.log(buildReadOnlySql(allMatchIds, opts.includeReviewed));
    process.exit(0);
  }

  let rows;
  if (opts.input) {
    rows = JSON.parse(fs.readFileSync(opts.input, 'utf8'));
    if (!Array.isArray(rows)) throw new Error('--input must contain a JSON array of SQL rows');
  } else {
    if (opts.matches.length === 0) {
      throw new Error('Provide --matches <id1,id2,...> (or --input <rows.json>)');
    }
    if (!databaseUrl) {
      throw new Error('DATABASE_URL is not set. Pass --env-file <path>, export DATABASE_URL, or use --print-sql + --input.');
    }
    rows = await fetchRowsFromPostgres(databaseUrl, allMatchIds, opts.includeReviewed);
  }

  // Group rows by ticket and keep only complete non-draft tickets
  const byTicket = new Map();
  for (const r of rows) {
    if (!byTicket.has(r.ticket_id)) {
      byTicket.set(r.ticket_id, {
        ticketId: r.ticket_id,
        matchId: r.match_id,
        matchName: r.match_name,
        seq: Number(r.sequence_number),
        status: r.status,
        revision: Number(r.revision),
        annotatorId: r.annotator_id,
        annotator: r.annotator_name,
        reviewerId: r.reviewer_id || null,
        reviewer: r.reviewer_name || null,
        expectedItemCount: Number(r.expected_item_count),
        items: [],
      });
    }
    byTicket.get(r.ticket_id).items.push(r);
  }

  const completeTickets = [...byTicket.values()]
    .map((tk) => ({
      ...tk,
      items: [...tk.items].sort((a, b) => Number(a.item_order) - Number(b.item_order)),
    }))
    .filter((tk) => tk.items.length > 0 && tk.items.length === tk.expectedItemCount);

  const targetMatchSet =
    opts.matches.length > 0
      ? new Set(opts.matches)
      : new Set(completeTickets.map((t) => t.matchId));
  const calMatchSet =
    opts.calibrationMatches.length > 0 ? new Set(opts.calibrationMatches) : targetMatchSet;

  // Peer pool for target matches (all submitted/in_review/approved complete tickets; include all in --include-reviewed)
  const targetPool = completeTickets.filter(
    (tk) =>
      targetMatchSet.has(tk.matchId) &&
      (opts.includeReviewed || ['submitted', 'in_review', 'approved'].includes(tk.status)),
  );
  const targetPairVotes = buildPairVotes(targetPool);

  // Duplicate note map per annotator across distinct match_pair_ids in targetPool
  const annNotesByPair = new Map();
  for (const tk of targetPool) {
    for (const it of tk.items) {
      const norm = String(it.note || '').trim().replace(/\s+/g, ' ');
      if (!norm) continue;
      if (!annNotesByPair.has(tk.annotatorId)) annNotesByPair.set(tk.annotatorId, new Map());
      const m = annNotesByPair.get(tk.annotatorId);
      if (!m.has(norm)) m.set(norm, new Set());
      m.get(norm).add(it.match_pair_id);
    }
  }

  // Calibration stats across calibrationMatches
  const calPool = completeTickets.filter(
    (tk) =>
      calMatchSet.has(tk.matchId) &&
      (opts.includeReviewed || ['submitted', 'in_review', 'approved'].includes(tk.status)),
  );
  const { annSwap, annStrong } = computeAnnotatorCalibration(calPool);

  // Evaluate tickets awaiting review (or all rev-1 tickets if --include-reviewed)
  const ticketsToEvaluate = completeTickets.filter(
    (tk) =>
      targetMatchSet.has(tk.matchId) &&
      (opts.includeReviewed ? true : tk.status === 'submitted'),
  );

  const evaluated = [];
  for (const tk of ticketsToEvaluate) {
    const ticketReasons = [];
    if (!opts.includeReviewed && tk.revision !== 1) {
      ticketReasons.push(`rev_gt_1:${tk.revision}`);
    }

    const firstSeen = new Map();
    let swapFails = 0;
    let swapTotal = 0;
    let dimContradictions = 0;
    let fastFirstViews = 0;
    let shortNotes = 0;
    let dupNotes = 0;
    let missing4Dims = 0;
    let strongMisses = 0;
    let strongTotal = 0;
    let peerHits = 0;
    let peerTotal = 0;
    const firstTimesSec = [];
    const baseItems = [];
    const swapPairs = [];

    for (const it of tk.items) {
      const dims = it.raw_dimension_scores || {};
      const dimVals = Object.values(dims).map(Number);
      const dimSum = dimVals.reduce((acc, v) => acc + v, 0);
      const allZero = dimVals.length > 0 && dimVals.every((v) => v === 0);
      const rc = it.raw_overall_choice;

      const isContra =
        (rc === 'left' && dimSum > 0) ||
        (rc === 'right' && dimSum < 0) ||
        (rc === 'tie' && Math.abs(dimSum) >= 3) ||
        ((rc === 'left' || rc === 'right') && allZero);
      if (isContra) dimContradictions++;

      const normNote = String(it.note || '').trim().replace(/\s+/g, ' ');
      if (normNote.length < opts.minNoteLen) shortNotes++;
      const notePairs = annNotesByPair.get(tk.annotatorId)?.get(normNote);
      if (normNote.length > 0 && notePairs && notePairs.size > 1) dupNotes++;
      if (opts.require4Dims && !hasAll4DimKeywords(normNote)) missing4Dims++;

      if (!firstSeen.has(it.match_pair_id)) {
        firstSeen.set(it.match_pair_id, it);
        baseItems.push(it);
        const sec = Math.round(Number(it.time_spent_ms || 0) / 1000);
        firstTimesSec.push(sec);
        if (Number(it.time_spent_ms || 0) < opts.minFirstViewSec * 1000) fastFirstViews++;

        const votes = targetPairVotes.get(it.match_pair_id) || new Map();
        const counts = {};
        let peers = 0;
        for (const [otherId, ch] of votes.entries()) {
          if (otherId === tk.annotatorId) continue;
          counts[ch] = (counts[ch] || 0) + 1;
          peers++;
        }
        if (peers >= 2) {
          const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
          const top = sorted[0];
          const second = sorted[1];
          const isUniqueMode = !second || top[1] > second[1];
          if (isUniqueMode) {
            peerTotal++;
            if (it.canonical_overall_choice === top[0]) peerHits++;
          }
          if (top[1] / peers >= 0.75) {
            strongTotal++;
            if (it.canonical_overall_choice !== top[0]) strongMisses++;
          }
        }
      } else {
        const orig = firstSeen.get(it.match_pair_id);
        swapTotal++;
        if (orig.canonical_overall_choice !== it.canonical_overall_choice) swapFails++;
        swapPairs.push({ orig, dup: it });
      }
    }

    if (swapFails > 0) ticketReasons.push(`swap_fail:${swapFails}/${swapTotal}`);
    if (dimContradictions > 0) ticketReasons.push(`dim_contra:${dimContradictions}`);
    if (fastFirstViews > 0) ticketReasons.push(`fast_1st:${fastFirstViews}`);
    if (shortNotes > 0) ticketReasons.push(`short_note:${shortNotes}`);
    if (dupNotes > 0) ticketReasons.push(`dup_note:${dupNotes}`);
    if (missing4Dims > 0) ticketReasons.push(`missing_4dims:${missing4Dims}`);
    if (strongMisses > 0) ticketReasons.push(`strong_peer_miss:${strongMisses}/${strongTotal}`);
    if (peerTotal >= 3 && peerHits / peerTotal < 0.5) {
      ticketReasons.push(`low_peer:${peerHits}/${peerTotal}`);
    }

    const aSwap = annSwap.get(tk.annotatorId) || { hit: 0, total: 0 };
    const aStrong = annStrong.get(tk.annotatorId) || { hit: 0, total: 0 };
    const calPct = aStrong.total > 0 ? Math.round((aStrong.hit / aStrong.total) * 100) : null;
    const calReasons = [];
    if (!opts.disableAnnotatorCal) {
      if (aSwap.total < opts.calMinSwaps) calReasons.push(`cal_low_swaps:${aSwap.total}<${opts.calMinSwaps}`);
      if (aSwap.total > 0 && aSwap.hit < aSwap.total) calReasons.push(`cal_swap_fail:${aSwap.hit}/${aSwap.total}`);
      if (aStrong.total > 0 && (aStrong.hit / aStrong.total) * 100 < opts.calMinStrongPct) {
        calReasons.push(`cal_low_strong:${aStrong.hit}/${aStrong.total}`);
      }
    }

    const bgs = baseItems.map((it) => charBigrams(it.note));
    let maxJac = 0;
    let sumJac = 0;
    let cntJac = 0;
    for (let i = 0; i < bgs.length; i++) {
      for (let j = i + 1; j < bgs.length; j++) {
        const jv = jaccard(bgs[i], bgs[j]);
        if (jv > maxJac) maxJac = jv;
        sumJac += jv;
        cntJac++;
      }
    }
    const avgJac = cntJac ? sumJac / cntJac : 0;

    let swapDimFlips = 0;
    for (const sp of swapPairs) {
      const d1 = sp.orig.canonical_dimension_scores || {};
      const d2 = sp.dup.canonical_dimension_scores || {};
      for (const k of Object.keys(d1)) {
        const v1 = Number(d1[k] || 0);
        const v2 = Number(d2[k] || 0);
        if ((v1 > 0 && v2 < 0) || (v1 < 0 && v2 > 0)) swapDimFlips++;
      }
    }

    firstTimesSec.sort((a, b) => a - b);
    const med1stSec = firstTimesSec.length ? firstTimesSec[Math.floor(firstTimesSec.length / 2)] : 0;
    const min1stSec = firstTimesSec.length ? firstTimesSec[0] : 0;

    const allReasons = [...ticketReasons, ...calReasons];
    const l1Pass = allReasons.length === 0;
    const swapLabel = `${swapTotal - swapFails}/${swapTotal}`;
    const peerLabel = `${peerHits}/${peerTotal}`;
    const strongLabel = `${strongTotal - strongMisses}/${strongTotal}`;
    const calLabel = calPct === null ? 'n/a' : `${calPct}%`;

    evaluated.push({
      ticketId: tk.ticketId,
      matchId: tk.matchId,
      matchName: tk.matchName,
      seq: tk.seq,
      revision: tk.revision,
      annotatorId: tk.annotatorId,
      annotator: tk.annotator,
      prevReviewerId: tk.reviewerId,
      prevReviewer: tk.reviewer,
      l1Pass,
      reasons: allReasons,
      metrics: {
        swap: swapLabel,
        peer: peerLabel,
        strong: strongLabel,
        med1stSec,
        min1stSec,
        calStrong: calLabel,
        calSwap: `${aSwap.hit}/${aSwap.total}`,
        maxJac: Number(maxJac.toFixed(2)),
        avgJac: Number(avgJac.toFixed(2)),
        swapDimFlips,
      },
      summaryComment: `[auto-approve v1 | L1+L2] swap=${swapLabel} | peer=${peerLabel} | strong=${strongLabel} | med1st=${med1stSec}s | min1st=${min1stSec}s | calStrong=${calLabel} | L2=pass`,
      blindItems: tk.items.map((it) => ({
        order: Number(it.item_order),
        pairTag: String(it.match_pair_id).slice(0, 6),
        display: it.display_order,
        isRepeat: firstSeen.get(it.match_pair_id) !== it,
        rawChoice: it.raw_overall_choice,
        canChoice: it.canonical_overall_choice,
        rawDims: it.raw_dimension_scores,
        canDims: it.canonical_dimension_scores,
        sec: Math.round(Number(it.time_spent_ms || 0) / 1000),
        taskTitle: it.task_title || '',
        promptSnippet: String(it.prompt_text || '').slice(0, 260),
        note: String(it.note || ''),
      })),
    });
  }

  // Deterministically order candidates by ticketId hash/UUID so CAND-XX ordering leaks no match/annotator pattern
  const l1Passed = evaluated
    .filter((x) => x.l1Pass)
    .sort((a, b) => a.ticketId.localeCompare(b.ticketId))
    .map((c, idx) => ({
      candId: `CAND-${String(idx + 1).padStart(2, '0')}`,
      ...c,
    }));

  const l1Failed = evaluated.filter((x) => !x.l1Pass);
  const triggerCounts = {};
  for (const f of l1Failed) {
    for (const r of f.reasons) {
      const k = r.split(':')[0];
      triggerCounts[k] = (triggerCounts[k] || 0) + 1;
    }
  }

  fs.mkdirSync(opts.out, { recursive: true });
  const triageOut = path.join(opts.out, 'triage.json');
  const packetOut = path.join(opts.out, 'l2-audit-packet.txt');

  fs.writeFileSync(
    triageOut,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        config: {
          matches: [...targetMatchSet],
          calibrationMatches: [...calMatchSet],
          includeReviewed: opts.includeReviewed,
          disableAnnotatorCal: opts.disableAnnotatorCal,
          calMinSwaps: opts.calMinSwaps,
          calMinStrongPct: opts.calMinStrongPct,
          minFirstViewSec: opts.minFirstViewSec,
          minNoteLen: opts.minNoteLen,
          require4Dims: opts.require4Dims,
        },
        summary: {
          evaluated: evaluated.length,
          l1Passed: l1Passed.length,
          l1Flagged: l1Failed.length,
          triggerCounts,
        },
        candidates: l1Passed.map(({ blindItems: _omit, ...rest }) => rest),
        flagged: l1Failed.map(({ blindItems: _omit, ...rest }) => rest),
      },
      null,
      2,
    ),
  );

  fs.writeFileSync(packetOut, formatAuditPacket(l1Passed));

  console.log('=== LAYER-1 TRIAGE SUMMARY ===');
  console.log(`Evaluated tickets : ${evaluated.length}`);
  console.log(`Layer-1 GREEN     : ${l1Passed.length}`);
  console.log(`Layer-1 RED       : ${l1Failed.length}`);
  if (Object.keys(triggerCounts).length > 0) {
    console.log('Flagged triggers  :', triggerCounts);
  }
  console.log(`Triage JSON       : ${triageOut}`);
  console.log(`L2 Audit Packet   : ${packetOut}`);
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
