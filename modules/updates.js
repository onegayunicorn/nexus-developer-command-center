// Update Center: pulls the logged-in user's repos from GitHub, detects what
// changed since the last scan (new commits, new releases), and queues each
// change as a proposed update. Nothing is applied until a human approves it.
import { getJSON, setJSON } from './store.js';
import { getToken } from './hub.js';

const SEEN_KEY = 'updates:seen';
const PENDING_KEY = 'updates:pending';
const APPLIED_KEY = 'updates:applied';
const MAX_SCAN = 30; // keep well under GitHub's unauthenticated rate budget

let proposals = [];
let applied = [];
let scanning = false;

function headers() {
  return { 'Authorization': `Bearer ${getToken()}`, 'Accept': 'application/vnd.github+json' };
}

async function gh(url) {
  const res = await fetch(url, { headers: headers() });
  if (res.status === 401) throw new Error('Token expired — reconnect to continue');
  if (res.status === 403) throw new Error('Rate limit hit — wait a minute and retry');
  if (!res.ok) throw new Error(`GitHub error ${res.status}`);
  return res.json();
}

async function loadPersisted() {
  const [seen, pending, done] = await Promise.all([
    getJSON(SEEN_KEY, {}), getJSON(PENDING_KEY, []), getJSON(APPLIED_KEY, []),
  ]);
  return { seen: seen && typeof seen === 'object' ? seen : {}, pending: pending || [], applied: done || [] };
}

// Scan every repo the token can see; propose updates for anything newer than
// the stored baseline. First scan only records the baseline (no proposals).
export async function scanUpdates() {
  if (scanning) return { proposals, started: false };
  if (!getToken()) throw new Error('Connect GitHub first');
  scanning = true;
  try {
    const { seen } = await loadPersisted();
    const repos = await gh('https://api.github.com/user/repos?per_page=100&sort=updated');
    const found = [];
    const nextSeen = { ...seen };

    for (const r of repos.slice(0, MAX_SCAN)) {
      const entry = { sha: null, release: null };
      try {
        const commits = await gh(`https://api.github.com/repos/${r.full_name}/commits?per_page=1`);
        const c = commits?.[0];
        if (c) {
          entry.sha = c.sha;
          const prev = seen[r.full_name];
          if (prev?.sha && prev.sha !== c.sha) {
            found.push({
              id: `upd-${r.id}-${c.sha.slice(0, 8)}`,
              repo: r.full_name,
              kind: 'commit',
              title: c.commit?.message?.split('\n')[0]?.slice(0, 90) || 'New commit',
              url: c.html_url || r.html_url,
              ts: Date.parse(c.commit?.committer?.date) || Date.now(),
            });
          }
        }
      } catch (e) { /* skip this repo's commits */ }
      try {
        const rel = await gh(`https://api.github.com/repos/${r.full_name}/releases/latest`);
        if (rel?.tag_name) {
          entry.release = rel.tag_name;
          const prev = seen[r.full_name];
          if (prev?.release && prev.release !== rel.tag_name) {
            found.push({
              id: `upd-${r.id}-rel-${rel.tag_name}`,
              repo: r.full_name,
              kind: 'release',
              title: `${rel.name || rel.tag_name}`.slice(0, 90),
              url: rel.html_url || r.html_url,
              ts: Date.parse(rel.published_at) || Date.now(),
            });
          }
        }
      } catch (e) { /* no releases — fine */ }
      nextSeen[r.full_name] = entry;
    }

    await setJSON(SEEN_KEY, nextSeen);
    // Merge new proposals, dropping any that duplicate an existing id.
    const ids = new Set(proposals.map((p) => p.id));
    proposals = [...proposals, ...found.filter((f) => !ids.has(f.id))]
      .sort((a, b) => b.ts - a.ts);
    await setJSON(PENDING_KEY, proposals);
    return { proposals, found: found.length, started: true };
  } finally {
    scanning = false;
  }
}

export async function approveUpdate(id) {
  const p = proposals.find((x) => x.id === id);
  if (!p) return null;
  proposals = proposals.filter((x) => x.id !== id);
  applied = [{ ...p, approvedAt: Date.now() }, ...applied].slice(0, 50);
  await setJSON(PENDING_KEY, proposals);
  await setJSON(APPLIED_KEY, applied);
  return p;
}

export async function dismissUpdate(id) {
  proposals = proposals.filter((x) => x.id !== id);
  await setJSON(PENDING_KEY, proposals);
  return id;
}

export async function approveAllUpdates() {
  const count = proposals.length;
  applied = [...proposals.map((p) => ({ ...p, approvedAt: Date.now() })), ...applied].slice(0, 50);
  proposals = [];
  await setJSON(PENDING_KEY, proposals);
  await setJSON(APPLIED_KEY, applied);
  return count;
}

export function getProposals() { return proposals; }
export function getApplied() { return applied; }

// Boot: restore any pending proposals from a previous session.
export async function loadUpdates() {
  const { pending, applied: done } = await loadPersisted();
  proposals = pending;
  applied = done;
  return proposals;
}

// Wire the Update Center view. Env supplies DOM + i18n helpers and callbacks.
export function initUpdates(env) {
  const { t, $, toast, vibrate, onApproved } = env;
  const scanBtn = $('#updScanBtn');
  const listEl = $('#updList');
  const statusEl = $('#updStatus');
  const appliedEl = $('#updApplied');
  const approveAllBtn = $('#updApproveAllBtn');

  function renderApplied() {
    appliedEl.querySelectorAll('*').forEach((n) => n.remove());
    if (!applied.length) {
      const e = document.createElement('div');
      e.className = 'log-empty';
      e.textContent = t('updates.appliedEmpty');
      appliedEl.appendChild(e);
      return;
    }
    applied.slice(0, 10).forEach((a) => {
      const row = document.createElement('div');
      row.className = 'upd-row applied';
      const main = document.createElement('div');
      main.className = 'upd-main';
      const title = document.createElement('span');
      title.className = 'upd-title';
      title.textContent = a.title;
      const repo = document.createElement('span');
      repo.className = 'upd-repo';
      repo.textContent = a.repo;
      main.appendChild(title);
      main.appendChild(repo);
      const badge = document.createElement('span');
      badge.className = 'upd-badge ok';
      badge.textContent = '✓';
      row.appendChild(main);
      row.appendChild(badge);
      appliedEl.appendChild(row);
    });
  }

  function render() {
    listEl.querySelectorAll('*').forEach((n) => n.remove());
    approveAllBtn.hidden = !proposals.length;
    statusEl.textContent = proposals.length
      ? t('updates.pendingCount', { n: proposals.length })
      : t('updates.empty');
    if (!proposals.length) {
      const e = document.createElement('div');
      e.className = 'log-empty';
      e.textContent = t('updates.empty');
      listEl.appendChild(e);
      renderApplied();
      return;
    }
    proposals.forEach((p) => {
      const row = document.createElement('div');
      row.className = 'upd-row';
      const main = document.createElement('div');
      main.className = 'upd-main';
      const title = document.createElement('a');
      title.className = 'upd-title';
      title.href = p.url;
      title.target = '_blank';
      title.rel = 'noopener';
      title.textContent = p.title;
      const repo = document.createElement('span');
      repo.className = 'upd-repo';
      repo.textContent = `${p.repo} · ${p.kind}`;
      main.appendChild(title);
      main.appendChild(repo);
      const actions = document.createElement('div');
      actions.className = 'upd-actions';
      const ok = document.createElement('button');
      ok.className = 'btn primary small';
      ok.type = 'button';
      ok.textContent = t('updates.approve');
      ok.addEventListener('click', async () => {
        vibrate(8);
        try {
          await approveUpdate(p.id);
          onApproved?.(p);
          render();
        } catch (e) {
          toast(t('updates.error') + (e.message || ''), 'err');
        }
      });
      const no = document.createElement('button');
      no.className = 'btn ghost small';
      no.type = 'button';
      no.textContent = t('updates.dismiss');
      no.addEventListener('click', async () => {
        vibrate(6);
        await dismissUpdate(p.id);
        render();
      });
      actions.appendChild(ok);
      actions.appendChild(no);
      row.appendChild(main);
      row.appendChild(actions);
      listEl.appendChild(row);
    });
    renderApplied();
  }

  scanBtn.addEventListener('click', async () => {
    vibrate(8);
    scanBtn.disabled = true;
    statusEl.textContent = t('updates.scanning');
    try {
      const res = await scanUpdates();
      if (res.started) toast(t('updates.scanDone', { n: res.found }), 'ok');
      render();
    } catch (e) {
      toast(t('updates.error') + (e.message || ''), 'err');
      statusEl.textContent = t('updates.error');
    } finally {
      scanBtn.disabled = false;
    }
  });

  approveAllBtn.addEventListener('click', async () => {
    vibrate(12);
    try {
      const n = await approveAllUpdates();
      toast(t('updates.approvedAll', { n }), 'ok');
      onApproved?.(null, n);
      render();
    } catch (e) {
      toast(t('updates.error') + (e.message || ''), 'err');
    }
  });

  render();
  return { render };
}
