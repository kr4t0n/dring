#!/usr/bin/env node
/**
 * Pure-HTTP batch auto-approval executor for dring.
 *
 * Uses only standard dring REST API endpoints (zero direct DB writes):
 *   - GET  /api/admin/users
 *   - POST /api/admin/users          (if Auto Approve reviewer account does not exist yet)
 *   - POST /api/auth/login
 *   - GET  /api/auth/me
 *   - PATCH /api/admin/tickets/:id/assign
 *   - POST /api/reviews/tickets/:id
 *
 * Safe by default: runs in DRY-RUN mode unless `--execute` is explicitly passed.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function printHelp() {
  console.log(`Usage: node execute-approvals.mjs --triage <triage.json> [options]

Options:
  --triage <path>              Path to triage.json produced by layer1-triage.mjs (required)
  --demotions <path>           JSON file mapping CAND-XX (or ticketId) -> demotion reason
  --demote <CAND-01,CAND-02>   Comma-separated CAND-XX IDs to demote from L1 GREEN to RED
  --holdout-pct <n>            Stratified blind human audit holdout % (default: 15; 0 to disable)
  --holdout-count <n>          Exact holdout ticket count (overrides --holdout-pct)
  --holdout-ids <id1,id2>      Explicit CAND-XX or ticketIds to keep as holdout (overrides auto selection)
  --api-url <url>              dring API base URL (default: DRING_API_URL or http://localhost:4000)
  --env-file <path>            Optional .env file to load ADMIN_API_TOKEN / AUTO_APPROVE_* / DRING_API_URL
  --auto-approve-email <email> Reviewer account email (default: AUTO_APPROVE_EMAIL or auto-approve@dring.internal)
  --auto-approve-name <name>   Reviewer display name when creating account (default: Auto Approve)
  --audit-out <path>           Write secret-free JSON audit manifest to this path
  --execute                    Actually perform API mutations (omitting runs dry-run only)
  -h, --help                   Show this help
`);
}

function parseArgs(argv) {
  const opts = {
    triage: null,
    demotionsFile: null,
    demoteInline: [],
    holdoutPct: 15,
    holdoutCount: null,
    holdoutIds: [],
    apiUrl: null,
    envFile: null,
    autoApproveEmail: null,
    autoApproveName: 'Auto Approve',
    auditOut: null,
    execute: false,
    help: false,
  };

  const splitList = (v) =>
    String(v || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--execute') opts.execute = true;
    else if (a === '--triage') opts.triage = argv[++i];
    else if (a === '--demotions') opts.demotionsFile = argv[++i];
    else if (a === '--demote') opts.demoteInline.push(...splitList(argv[++i]));
    else if (a === '--holdout-pct') opts.holdoutPct = Number(argv[++i]);
    else if (a === '--holdout-count') opts.holdoutCount = Number(argv[++i]);
    else if (a === '--holdout-ids') opts.holdoutIds.push(...splitList(argv[++i]));
    else if (a === '--api-url') opts.apiUrl = argv[++i];
    else if (a === '--env-file') opts.envFile = argv[++i];
    else if (a === '--auto-approve-email') opts.autoApproveEmail = argv[++i];
    else if (a === '--auto-approve-name') opts.autoApproveName = argv[++i];
    else if (a === '--audit-out') opts.auditOut = argv[++i];
    else throw new Error(`Unknown argument: ${a}`);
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

/**
 * Deterministically pick a stratified blind audit holdout spread evenly across
 * matches and distinct annotators (preferring higher-volume annotators first).
 */
function selectStratifiedHoldout(greenTickets, desiredCount) {
  if (desiredCount <= 0 || greenTickets.length === 0) return new Set();
  const target = Math.min(desiredCount, greenTickets.length);

  // Count total GREEN tickets per annotator & per match
  const annCounts = new Map();
  const matchCounts = new Map();
  for (const t of greenTickets) {
    annCounts.set(t.annotatorId, (annCounts.get(t.annotatorId) || 0) + 1);
    matchCounts.set(t.matchId, (matchCounts.get(t.matchId) || 0) + 1);
  }

  // Allocate per-match quotas proportionally
  const matchIds = [...matchCounts.keys()].sort();
  const total = greenTickets.length;
  const quotas = new Map();
  let assigned = 0;
  const remainders = [];
  for (const mid of matchIds) {
    const exact = (target * matchCounts.get(mid)) / total;
    const base = Math.floor(exact);
    quotas.set(mid, base);
    assigned += base;
    remainders.push({ mid, rem: exact - base });
  }
  remainders.sort((a, b) => b.rem - a.rem || a.mid.localeCompare(b.mid));
  for (let i = 0; assigned < target && i < remainders.length; i++) {
    quotas.set(remainders[i].mid, quotas.get(remainders[i].mid) + 1);
    assigned++;
  }

  const chosen = new Set();
  const usedAnnotators = new Set();

  // Pass 1: maximize distinct annotators (highest-volume annotators first), picking middle sequence ticket
  const orderedMatches = [...matchIds].sort((a, b) => quotas.get(b) - quotas.get(a) || a.localeCompare(b));
  for (const mid of orderedMatches) {
    const need = quotas.get(mid);
    let picked = 0;
    const pool = greenTickets
      .filter((t) => t.matchId === mid)
      .sort((a, b) => {
        const ac = annCounts.get(b.annotatorId) - annCounts.get(a.annotatorId);
        if (ac !== 0) return ac;
        return a.seq - b.seq;
      });

    // Group by annotator to pick median seq per annotator
    const byAnn = new Map();
    for (const t of pool) {
      if (!byAnn.has(t.annotatorId)) byAnn.set(t.annotatorId, []);
      byAnn.get(t.annotatorId).push(t);
    }

    for (const [annId, list] of byAnn.entries()) {
      if (picked >= need) break;
      if (usedAnnotators.has(annId)) continue;
      const pick = list[Math.floor(list.length / 2)];
      chosen.add(pick.ticketId);
      usedAnnotators.add(annId);
      picked++;
    }

    // Pass 2 fallback if a match still needs holdouts beyond distinct annotators
    if (picked < need) {
      for (const t of pool) {
        if (picked >= need) break;
        if (chosen.has(t.ticketId)) continue;
        chosen.add(t.ticketId);
        picked++;
      }
    }
  }

  return chosen;
}

async function ensureAndLoginAutoApprove({ apiUrl, adminToken, email, name, providedPassword }) {
  const listRes = await fetch(`${apiUrl}/api/admin/users`, {
    headers: { 'X-API-Key': adminToken },
  });
  const listBody = await listRes.json();
  if (!listRes.ok) {
    throw new Error(`GET /api/admin/users failed (${listRes.status}): ${JSON.stringify(listBody)}`);
  }

  const users = Array.isArray(listBody.users) ? listBody.users : [];
  let autoUser = users.find((u) => String(u.email || '').toLowerCase() === email.toLowerCase());
  let loginPassword = providedPassword;

  if (!autoUser) {
    loginPassword = providedPassword || crypto.randomBytes(32).toString('base64url');
    const createRes = await fetch(`${apiUrl}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': adminToken,
      },
      body: JSON.stringify({
        email,
        name,
        password: loginPassword,
        roles: ['reviewer'],
        background: 'Automated two-layer QA reviewer account for high-confidence ticket auto-approval.',
      }),
    });
    const createBody = await createRes.json();
    if (!createRes.ok) {
      throw new Error(`POST /api/admin/users failed (${createRes.status}): ${JSON.stringify(createBody)}`);
    }
    autoUser = createBody.user;
    console.log(`Created dedicated reviewer account: ${autoUser.name} <${autoUser.email}> (${autoUser.id})`);
  } else {
    if (!autoUser.isActive) {
      throw new Error(`Account ${email} exists but is inactive (isActive=false).`);
    }
    if (!Array.isArray(autoUser.roles) || !autoUser.roles.includes('reviewer')) {
      throw new Error(`Account ${email} does not have the 'reviewer' role.`);
    }
    if (!loginPassword) {
      throw new Error(
        `Account ${email} already exists, but AUTO_APPROVE_PASSWORD is not set. ` +
          `Set AUTO_APPROVE_PASSWORD in your env / --env-file to authenticate.`,
      );
    }
    console.log(`Using existing reviewer account: ${autoUser.name} <${autoUser.email}> (${autoUser.id})`);
  }

  const loginRes = await fetch(`${apiUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: autoUser.email, password: loginPassword }),
  });
  if (!loginRes.ok) {
    const errText = await loginRes.text();
    throw new Error(`POST /api/auth/login failed (${loginRes.status}): ${errText}`);
  }

  const setCookies =
    typeof loginRes.headers.getSetCookie === 'function'
      ? loginRes.headers.getSetCookie()
      : [loginRes.headers.get('set-cookie')].filter(Boolean);
  const cookieHeader = setCookies.map((c) => c.split(';')[0]).join('; ');
  if (!cookieHeader) {
    throw new Error('Login succeeded but returned no Set-Cookie header.');
  }

  const meRes = await fetch(`${apiUrl}/api/auth/me`, {
    headers: { Cookie: cookieHeader },
  });
  const meBody = await meRes.json();
  if (!meRes.ok || meBody.user?.id !== autoUser.id) {
    throw new Error(`GET /api/auth/me verification failed (${meRes.status}).`);
  }

  return { autoUser, cookieHeader };
}

async function restoreReviewer(apiUrl, adminToken, ticketId, prevReviewerId) {
  await fetch(`${apiUrl}/api/admin/tickets/${ticketId}/assign`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': adminToken,
    },
    body: JSON.stringify({ reviewerId: prevReviewerId }),
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    process.exit(0);
  }
  if (!opts.triage) {
    throw new Error('--triage <triage.json> is required');
  }

  const envFileVars = loadEnvFile(opts.envFile);
  const getEnv = (k) => process.env[k] || envFileVars[k] || '';

  const apiUrl = (opts.apiUrl || getEnv('DRING_API_URL') || 'http://localhost:4000').replace(/\/+$/, '');
  const adminToken = getEnv('ADMIN_API_TOKEN');
  const autoApproveEmail = opts.autoApproveEmail || getEnv('AUTO_APPROVE_EMAIL') || 'auto-approve@dring.internal';
  const autoApprovePassword = getEnv('AUTO_APPROVE_PASSWORD');

  const triage = JSON.parse(fs.readFileSync(opts.triage, 'utf8'));
  const candidates = Array.isArray(triage.candidates) ? triage.candidates : [];

  // Build Layer-2 demotion map (supports both CAND-XX and ticketId keys)
  const demotionReasons = new Map();
  if (opts.demotionsFile) {
    const raw = JSON.parse(fs.readFileSync(opts.demotionsFile, 'utf8'));
    if (Array.isArray(raw)) {
      for (const k of raw) demotionReasons.set(String(k), 'Demoted by Layer-2 semantic audit');
    } else if (raw && typeof raw === 'object') {
      for (const [k, v] of Object.entries(raw)) {
        demotionReasons.set(String(k), String(v || 'Demoted by Layer-2 semantic audit'));
      }
    }
  }
  for (const k of opts.demoteInline) {
    if (!demotionReasons.has(k)) demotionReasons.set(k, 'Demoted by Layer-2 semantic audit');
  }

  const l2Demoted = [];
  const l2Green = [];
  for (const c of candidates) {
    const reason = demotionReasons.get(c.candId) || demotionReasons.get(c.ticketId);
    if (reason) l2Demoted.push({ ...c, l2Reason: reason });
    else l2Green.push(c);
  }

  // Select blind audit holdout
  let holdoutSet;
  if (opts.holdoutIds.length > 0) {
    const explicit = new Set(opts.holdoutIds);
    holdoutSet = new Set(
      l2Green
        .filter((c) => explicit.has(c.candId) || explicit.has(c.ticketId))
        .map((c) => c.ticketId),
    );
  } else {
    const desired =
      opts.holdoutCount !== null
        ? Math.max(0, Math.round(opts.holdoutCount))
        : Math.round((l2Green.length * Math.max(0, opts.holdoutPct)) / 100);
    holdoutSet = selectStratifiedHoldout(l2Green, desired);
  }

  const holdout = l2Green
    .filter((c) => holdoutSet.has(c.ticketId))
    .sort((a, b) => a.matchName.localeCompare(b.matchName) || a.seq - b.seq);
  const toApprove = l2Green
    .filter((c) => !holdoutSet.has(c.ticketId))
    .sort((a, b) => a.matchName.localeCompare(b.matchName) || a.seq - b.seq);

  console.log(`=== AUTO-APPROVE PLAN (${opts.execute ? 'EXECUTE' : 'DRY-RUN'}) ===`);
  console.log(`API URL             : ${apiUrl}`);
  console.log(`Reviewer account    : ${autoApproveEmail}`);
  console.log(`L1 GREEN candidates : ${candidates.length}`);
  console.log(`L2 Demoted (-> RED) : ${l2Demoted.length}`);
  console.log(`Blind Audit Holdout : ${holdout.length} (left untouched)`);
  console.log(`Planned Approvals   : ${toApprove.length}`);

  const perMatch = new Map();
  for (const t of toApprove) {
    const st = perMatch.get(t.matchName) || { approve: 0, holdout: 0 };
    st.approve++;
    perMatch.set(t.matchName, st);
  }
  for (const t of holdout) {
    const st = perMatch.get(t.matchName) || { approve: 0, holdout: 0 };
    st.holdout++;
    perMatch.set(t.matchName, st);
  }
  if (perMatch.size > 0) {
    console.log('\nPer-match breakdown:');
    for (const [mName, st] of perMatch.entries()) {
      console.log(`  - ${mName}: approve=${st.approve}, holdout=${st.holdout}`);
    }
  }

  if (holdout.length > 0) {
    console.log('\nBlind holdout tickets (untouched):');
    for (const h of holdout) {
      console.log(`  - ${h.candId} | ${h.matchName} #${h.seq} | ${h.annotator} | ${h.ticketId}`);
    }
  }
  if (toApprove.length > 0) {
    console.log(`\nSample summaryComment:\n  ${toApprove[0].summaryComment}`);
  }

  if (!opts.execute) {
    console.log('\nDry-run complete. Re-run with --execute after user confirmation to apply approvals.');
    return;
  }

  if (!adminToken) {
    throw new Error('ADMIN_API_TOKEN is required when running with --execute.');
  }
  if (toApprove.length === 0) {
    console.log('\nNothing to approve (0 planned approvals).');
    return;
  }

  const { autoUser, cookieHeader } = await ensureAndLoginAutoApprove({
    apiUrl,
    adminToken,
    email: autoApproveEmail,
    name: opts.autoApproveName,
    providedPassword: autoApprovePassword,
  });

  const succeeded = [];
  const skipped = [];
  const failed = [];

  for (const tk of toApprove) {
    const assignRes = await fetch(`${apiUrl}/api/admin/tickets/${tk.ticketId}/assign`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': adminToken,
      },
      body: JSON.stringify({ reviewerId: autoUser.id }),
    });
    const assignBody = await assignRes.json();
    if (!assignRes.ok) {
      failed.push({
        candId: tk.candId,
        ticketId: tk.ticketId,
        step: 'assign',
        status: assignRes.status,
        error: assignBody,
      });
      continue;
    }

    // Race-condition guard against concurrent human review
    if (assignBody.ticket?.status !== 'submitted' || assignBody.ticket?.revision !== tk.revision) {
      await restoreReviewer(apiUrl, adminToken, tk.ticketId, tk.prevReviewerId);
      skipped.push({
        candId: tk.candId,
        ticketId: tk.ticketId,
        reason: `status=${assignBody.ticket?.status} rev=${assignBody.ticket?.revision}`,
      });
      continue;
    }

    const revRes = await fetch(`${apiUrl}/api/reviews/tickets/${tk.ticketId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader,
      },
      body: JSON.stringify({
        decision: 'approved',
        summaryComment: tk.summaryComment,
        itemFeedback: {},
      }),
    });
    const revBody = await revRes.json();
    if (!revRes.ok || revBody.ticket?.status !== 'approved') {
      await restoreReviewer(apiUrl, adminToken, tk.ticketId, tk.prevReviewerId);
      failed.push({
        candId: tk.candId,
        ticketId: tk.ticketId,
        step: 'review',
        status: revRes.status,
        error: revBody,
      });
      continue;
    }

    succeeded.push({
      candId: tk.candId,
      ticketId: tk.ticketId,
      matchId: tk.matchId,
      matchName: tk.matchName,
      seq: tk.seq,
      annotator: tk.annotator,
      reviewId: revBody.review?.id || null,
      reviewedAt: revBody.ticket?.reviewedAt || null,
      summaryComment: tk.summaryComment,
    });
  }

  console.log('\n=== EXECUTION RESULT ===');
  console.log(`Succeeded : ${succeeded.length}`);
  console.log(`Skipped   : ${skipped.length}`);
  console.log(`Failed    : ${failed.length}`);
  if (skipped.length > 0) console.log('Skipped details:', skipped);
  if (failed.length > 0) console.log('Failed details :', failed);

  if (opts.auditOut) {
    fs.mkdirSync(path.dirname(opts.auditOut), { recursive: true });
    fs.writeFileSync(
      opts.auditOut,
      JSON.stringify(
        {
          executedAt: new Date().toISOString(),
          apiUrl,
          autoApproveUser: {
            id: autoUser.id,
            email: autoUser.email,
            name: autoUser.name,
            roles: autoUser.roles,
          },
          counts: {
            l1Candidates: candidates.length,
            l2Demoted: l2Demoted.length,
            holdout: holdout.length,
            approved: succeeded.length,
            skipped: skipped.length,
            failed: failed.length,
          },
          approved: succeeded,
          holdout: holdout.map((h) => ({
            candId: h.candId,
            ticketId: h.ticketId,
            matchId: h.matchId,
            matchName: h.matchName,
            seq: h.seq,
            annotator: h.annotator,
            prevReviewer: h.prevReviewer,
          })),
          l2Demoted: l2Demoted.map((d) => ({
            candId: d.candId,
            ticketId: d.ticketId,
            matchName: d.matchName,
            seq: d.seq,
            reason: d.l2Reason,
          })),
          skipped,
          failed,
        },
        null,
        2,
      ),
    );
    console.log(`Audit manifest saved: ${opts.auditOut}`);
  }

  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
