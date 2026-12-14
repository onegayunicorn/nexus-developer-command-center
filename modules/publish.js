// Publish & Host: connects a GitHub token, verifies the target repository,
// commits the full NEXUS source as one atomic commit (with a per-file Contents
// API fallback for restricted tokens), enables GitHub Pages and wires the PWA.
import { getToken, getLogin, githubLogin, rememberToken, hasToken } from './hub.js';

const DEFAULT_BRANCH = 'main';
const API = 'https://api.github.com';

const APP_FILES = [
  'index.html',
  'styles.css',
  'main.js',
  'manifest.webmanifest',
  'sw.js',
  'icon.svg',
  'locales/en.json',
  'modules/background.js',
  'modules/engine.js',
  'modules/hub.js',
  'modules/matrix.js',
  'modules/mesh.js',
  'modules/palette.js',
  'modules/publish.js',
  'modules/state.js',
  'modules/store.js',
  'modules/updates.js',
  'modules/wake.js',
  'modules/workbench.js',
  'modules/workbench-ui.js',
];

function ghHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
  };
}

function encodeBase64(text) {
  const bytes = new TextEncoder().encode(String(text ?? ''));
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

async function readError(res, fallback) {
  let detail = '';
  try {
    const body = await res.json();
    if (body?.message) detail = ` — ${body.message}`;
  } catch (e) { /* not JSON */ }
  return `${fallback} (HTTP ${res.status}${detail})`;
}

// Turn GitHub status codes into advice the user can act on.
function explain(status, action) {
  if (status === 401) return 'Token is invalid or expired — create a new one and reconnect.';
  if (status === 403) return `${action} was refused: the token is missing write permission or hit a rate limit.`;
  if (status === 404) return `${action} failed: repository not found, or the token cannot see it.`;
  if (status === 409) return `${action} failed: the repository is empty or in conflict.`;
  if (status === 422) return `${action} failed: GitHub rejected the request (check the branch and file paths).`;
  return `${action} failed (HTTP ${status}).`;
}

// Accepts owner/repo, a github.com URL, or a .git clone URL.
export function normalizeRepo(input) {
  let value = String(input || '').trim();
  value = value.replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\.git$/i, '');
  value = value.replace(/\/+$/, '');
  const parts = value.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const owner = parts[0];
  const repo = parts[1];
  if (!/^[A-Za-z0-9._-]+$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(repo)) return null;
  return { owner, repo };
}

function pagesUrl(owner, repo) {
  return repo.toLowerCase() === `${owner.toLowerCase()}.github.io`
    ? `https://${repo.toLowerCase()}/`
    : `https://${owner.toLowerCase()}.github.io/${repo}/`;
}

async function getRepo(token, owner, repo) {
  const res = await fetch(`${API}/repos/${owner}/${repo}`, { headers: ghHeaders(token) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await readError(res, 'Could not read the repository'));
  return res.json();
}

function assertPush(repo) {
  const perms = repo?.permissions;
  if (perms && !perms.push && !perms.admin && !perms.maintain) {
    throw new Error('This token can read the repository but cannot push to it. Grant Contents: write.');
  }
}

// Used by Connect & Load so the target is verified before anything is written.
export async function loadTargetRepo(repoFullName) {
  const token = getToken();
  if (!token) throw new Error('Connect a GitHub token first.');
  const target = normalizeRepo(repoFullName);
  if (!target) throw new Error('Enter a valid owner/repository target.');
  const repo = await getRepo(token, target.owner, target.repo);
  if (repo) assertPush(repo);
  return repo;
}

async function ensureRepo(token, owner, repo) {
  const existing = await getRepo(token, owner, repo);
  if (existing) { assertPush(existing); return { repo: existing, created: false }; }

  const login = getLogin();
  if (!login || login.toLowerCase() !== owner.toLowerCase()) {
    throw new Error(`Repository ${owner}/${repo} was not found for this account. Check the owner name.`);
  }
  const res = await fetch(`${API}/user/repos`, {
    method: 'POST',
    headers: ghHeaders(token),
    body: JSON.stringify({
      name: repo,
      private: false,
      description: 'NEXUS Developer Command Center',
      auto_init: true,
    }),
  });
  if (!res.ok) throw new Error(await readError(res, 'Could not create the repository'));
  const created = await res.json();
  // auto_init gives the repo an initial commit so the branch exists immediately.
  return { repo: created, created: true };
}

async function fetchLocalText(path) {
  const res = await fetch(path, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${path} could not be read (HTTP ${res.status})`);
  return res.text();
}

async function branchHead(token, owner, repo, branch) {
  const res = await fetch(`${API}/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`, {
    headers: ghHeaders(token),
  });
  if (res.status === 404 || res.status === 409) return null;
  if (!res.ok) throw new Error(await readError(res, 'Could not read the target branch'));
  const body = await res.json();
  const commitSha = body?.object?.sha || null;
  if (!commitSha) return null;
  const commitRes = await fetch(`${API}/repos/${owner}/${repo}/git/commits/${commitSha}`, {
    headers: ghHeaders(token),
  });
  if (!commitRes.ok) return { commitSha, treeSha: null };
  const commitBody = await commitRes.json();
  return { commitSha, treeSha: commitBody?.tree?.sha || null };
}

// Primary path: one atomic commit containing every file (Git Data API).
async function atomicDeploy(token, owner, repo, branch, base, files, onProgress) {
  const blobs = [];
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    const res = await fetch(`${API}/repos/${owner}/${repo}/git/blobs`, {
      method: 'POST',
      headers: ghHeaders(token),
      body: JSON.stringify({ content: encodeBase64(file.text), encoding: 'base64' }),
    });
    if (!res.ok) throw new Error(await readError(res, `Could not stage ${file.path}`));
    const blob = await res.json();
    if (!blob.sha) throw new Error(`GitHub returned no blob id for ${file.path}`);
    blobs.push({ path: file.path, mode: '100644', type: 'blob', sha: blob.sha });
    onProgress?.(i + 1, files.length, file.path);
  }

  const treeRes = await fetch(`${API}/repos/${owner}/${repo}/git/trees`, {
    method: 'POST',
    headers: ghHeaders(token),
    body: JSON.stringify({
      ...(base?.treeSha ? { base_tree: base.treeSha } : {}),
      tree: blobs,
    }),
  });
  if (!treeRes.ok) throw new Error(await readError(treeRes, 'Could not assemble the file tree'));
  const tree = await treeRes.json();

  const commitRes = await fetch(`${API}/repos/${owner}/${repo}/git/commits`, {
    method: 'POST',
    headers: ghHeaders(token),
    body: JSON.stringify({
      message: 'NEXUS deploy: publish Developer Command Center',
      tree: tree.sha,
      ...(base?.commitSha ? { parents: [base.commitSha] } : {}),
    }),
  });
  if (!commitRes.ok) throw new Error(await readError(commitRes, 'Could not create the deployment commit'));
  const commit = await commitRes.json();

  const refRes = await fetch(`${API}/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
    method: base?.commitSha ? 'PATCH' : 'POST',
    headers: ghHeaders(token),
    body: JSON.stringify(
      base?.commitSha
        ? { sha: commit.sha, force: false }
        : { ref: `refs/heads/${branch}`, sha: commit.sha },
    ),
  });
  if (!refRes.ok) throw new Error(await readError(refRes, 'Could not update the branch'));
  return { sha: commit.sha, url: commit.html_url || '' };
}

// Fallback path: one PUT per file. Works with fine-grained tokens that grant
// only "Contents: write" but block the Git Data API.
async function contentsDeploy(token, owner, repo, branch, files, onProgress) {
  let last = null;
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    let sha;
    const head = await fetch(
      `${API}/repos/${owner}/${repo}/contents/${file.path}?ref=${encodeURIComponent(branch)}`,
      { headers: ghHeaders(token) },
    );
    if (head.ok) {
      const existing = await head.json();
      sha = existing?.sha;
    }
    const res = await fetch(`${API}/repos/${owner}/${repo}/contents/${file.path}`, {
      method: 'PUT',
      headers: ghHeaders(token),
      body: JSON.stringify({
        message: `NEXUS deploy: ${file.path}`,
        content: encodeBase64(file.text),
        branch,
        ...(sha ? { sha } : {}),
      }),
    });
    if (!res.ok) throw new Error(await readError(res, `Could not publish ${file.path}`));
    last = await res.json();
    onProgress?.(i + 1, files.length, file.path);
  }
  return {
    sha: last?.commit?.sha || '',
    url: last?.commit?.html_url || `https://github.com/${owner}/${repo}/commits/${branch}`,
  };
}

export async function publishApp(repoFullName, hooks = {}) {
  const { onProgress, onStep } = hooks;
  const token = getToken();
  if (!token) throw new Error('Connect a GitHub token first.');
  const target = normalizeRepo(repoFullName);
  if (!target) throw new Error('Enter a valid owner/repository target.');

  onStep?.('repo', 'active');
  const { repo, created } = await ensureRepo(token, target.owner, target.repo);
  const branch = repo?.default_branch || DEFAULT_BRANCH;
  onStep?.('repo', 'done', created ? 'repository created' : `on ${branch}`);

  onStep?.('read', 'active');
  const files = [];
  for (const path of APP_FILES) files.push({ path, text: await fetchLocalText(path) });
  onStep?.('read', 'done', `${files.length} files`);

  const base = await branchHead(token, target.owner, target.repo, branch);

  onStep?.('commit', 'active');
  let commit;
  try {
    commit = await atomicDeploy(token, target.owner, target.repo, branch, base, files, onProgress);
  } catch (e) {
    // Retry through the Contents API before surfacing a failure.
    onStep?.('commit', 'active', 'retrying per file…');
    commit = await contentsDeploy(token, target.owner, target.repo, branch, files, onProgress);
  }
  onStep?.('commit', 'done', branch);

  return {
    count: files.length,
    branch,
    commitUrl: commit.url,
    url: pagesUrl(target.owner, target.repo),
  };
}

export async function enablePages(repoFullName) {
  const token = getToken();
  if (!token) throw new Error('Connect a GitHub token first.');
  const target = normalizeRepo(repoFullName);
  if (!target) throw new Error('Enter a valid owner/repository target.');

  const repo = await getRepo(token, target.owner, target.repo);
  if (!repo) throw new Error('Repository not found — push the files first.');
  const branch = repo.default_branch || DEFAULT_BRANCH;
  const url = pagesUrl(target.owner, target.repo);

  const existing = await fetch(`${API}/repos/${target.owner}/${target.repo}/pages`, {
    headers: ghHeaders(token),
  });
  if (existing.ok) {
    const info = await existing.json();
    return { created: false, branch, url: info?.html_url || url };
  }

  const res = await fetch(`${API}/repos/${target.owner}/${target.repo}/pages`, {
    method: 'POST',
    headers: ghHeaders(token),
    body: JSON.stringify({ source: { branch, path: '/' } }),
  });
  if (res.ok) {
    const info = await res.json();
    return { created: true, branch, url: info?.html_url || url };
  }
  if (res.status === 409) return { created: false, branch, url };
  if (res.status === 404) {
    throw new Error('Pages is unavailable here — push at least one commit first.');
  }
  if (res.status === 403) {
    throw new Error('The token needs the "Pages: write" / repo scope to enable GitHub Pages.');
  }
  throw new Error(await readError(res, 'Could not enable GitHub Pages'));
}

// ---------- UI wiring + PWA ----------

export function initPublish({ t, $, toast, onConnected }) {
  const repoInput = $('#pubRepo');
  const pushBtn = $('#pubPushBtn');
  const pagesBtn = $('#pubPagesBtn');
  const tokenInput = $('#pubToken');
  const tokenBtn = $('#pubTokenBtn');
  const rememberInput = $('#pubRemember');
  const tokenHint = $('#pubTokenHint');
  const status = $('#pubStatus');
  const siteLink = $('#pubSiteLink');
  const commitLink = $('#pubCommitLink');
  const installBtn = $('#pubInstallBtn');
  const stepsHost = $('#pubSteps');
  if (!pushBtn || !pagesBtn || !status) return;

  const tx = (key, values = {}) => Object.entries(values).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    t(key),
  );
  const repoValue = () => repoInput?.value.trim() || '';

  status.textContent = hasToken() ? t('publish.ready') : t('publish.idle');
  if (tokenHint && hasToken()) tokenHint.textContent = t('publish.tokenConnected');

  // --- live deploy step list -------------------------------------------------
  const STEP_ORDER = ['auth', 'repo', 'read', 'commit', 'pages'];
  const stepNodes = new Map();

  function stepLabel(id) {
    return t(`publish.step_${id}`);
  }

  function renderStep(id, state, detail) {
    if (!stepsHost) return;
    let node = stepNodes.get(id);
    if (!node) {
      node = document.createElement('div');
      node.className = 'pub-step';
      const dot = document.createElement('span');
      dot.className = 'pub-step-dot';
      const label = document.createElement('span');
      label.className = 'pub-step-label';
      label.textContent = stepLabel(id);
      const note = document.createElement('span');
      note.className = 'pub-step-note';
      node.appendChild(dot);
      node.appendChild(label);
      node.appendChild(note);
      // Keep steps in a stable visual order.
      const after = STEP_ORDER.filter(
        (s) => stepNodes.has(s) && STEP_ORDER.indexOf(s) > STEP_ORDER.indexOf(id),
      )[0];
      const beforeNode = after ? stepNodes.get(after) : null;
      if (beforeNode) stepsHost.insertBefore(node, beforeNode);
      else stepsHost.appendChild(node);
      stepNodes.set(id, node);
    }
    node.classList.remove('is-active', 'is-done', 'is-fail');
    const cls = state === 'active' ? 'is-active' : state === 'done' ? 'is-done' : state === 'fail' ? 'is-fail' : null;
    if (cls) node.classList.add(cls);
    const note = node.querySelector('.pub-step-note');
    if (note) note.textContent = detail || '';
  }

  function resetSteps() {
    stepNodes.clear();
    if (stepsHost) stepsHost.textContent = '';
  }

  const setBusy = (busy) => {
    [pushBtn, pagesBtn, tokenBtn].forEach((btn) => { if (btn) btn.disabled = busy; });
  };

  function showSite(url) {
    if (!siteLink || !url) return;
    siteLink.href = url;
    siteLink.textContent = url;
    siteLink.classList.remove('hidden');
  }

  function showCommit(url) {
    if (!commitLink || !url) return;
    commitLink.href = url;
    commitLink.textContent = t('publish.commitLink');
    commitLink.classList.remove('hidden');
  }

  // --- token connect --------------------------------------------------------
  async function connectToken() {
    const tok = (tokenInput?.value || '').trim();
    if (!tok) {
      tokenHint.textContent = t('publish.tokenNeeded');
      toast(t('publish.tokenNeeded'), 'err');
      tokenInput?.focus();
      return;
    }
    setBusy(true);
    tokenHint.textContent = t('publish.tokenChecking');
    resetSteps();
    renderStep('auth', 'active');
    try {
      const { profile, scopes } = await githubLogin(tok, { remember: false, loadRepositories: false });
      await rememberToken(!!rememberInput?.checked);
      tokenInput.value = '';
      renderStep('auth', 'done', `@${profile.login}`);

      renderStep('repo', 'active');
      const target = await loadTargetRepo(repoValue());
      if (target) {
        renderStep('repo', 'done', target.default_branch || DEFAULT_BRANCH);
        tokenHint.textContent = tx('publish.tokenLoadedAs', {
          login: profile.login,
          branch: target.default_branch || DEFAULT_BRANCH,
        });
      } else {
        renderStep('repo', 'done', t('publish.stepRepoNew'));
        tokenHint.textContent = tx('publish.tokenConnectedNew', { login: profile.login });
      }
      status.textContent = t('publish.ready');
      toast(t('publish.tokenLoadedToast'), 'ok');
      onConnected?.(profile);

      // Fine-grained tokens do not report scopes; classic tokens do.
      if (scopes && !/repo/.test(scopes)) {
        tokenHint.textContent += ' ' + t('publish.scopeWarning');
      }
    } catch (e) {
      const active = stepNodes.get('auth')?.classList.contains('is-active') ? 'auth' : 'repo';
      renderStep(active, 'fail');
      const msg = t('publish.tokenFailed') + (e?.message || t('publish.unknown'));
      tokenHint.textContent = msg;
      status.textContent = msg;
      toast(msg, 'err');
    } finally {
      setBusy(false);
    }
  }

  tokenBtn?.addEventListener('click', connectToken);
  tokenInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      connectToken();
    }
  });

  // --- push -----------------------------------------------------------------
  pushBtn.addEventListener('click', async () => {
    if (!getToken()) {
      status.textContent = t('publish.needToken');
      toast(t('publish.needToken'), 'err');
      tokenInput?.focus();
      return;
    }
    setBusy(true);
    resetSteps();
    if (siteLink) siteLink.classList.add('hidden');
    if (commitLink) commitLink.classList.add('hidden');
    status.textContent = tx('publish.pushing', { done: 0, total: APP_FILES.length });
    renderStep('auth', 'done', `@${getLogin() || 'connected'}`);
    try {
      const res = await publishApp(repoValue(), {
        onStep: (id, state, detail) => renderStep(id, state, detail),
        onProgress: (done, total) => {
          status.textContent = tx('publish.pushing', { done, total });
          renderStep('commit', 'active', `${done}/${total}`);
        },
      });
      renderStep('commit', 'done', `${res.count} ${t('publish.files')}`);
      const done = tx('publish.pushDone', { n: res.count, repo: repoValue(), branch: res.branch });
      status.textContent = done;
      showSite(res.url);
      showCommit(res.commitUrl);
      toast(done, 'ok');
    } catch (e) {
      const failing = ['repo', 'read', 'commit'].find(
        (id) => stepNodes.get(id)?.classList.contains('is-active'),
      ) || 'commit';
      renderStep(failing, 'fail');
      const msg = t('publish.pushFailed') + (e?.message || t('publish.unknown'));
      status.textContent = msg;
      toast(msg, 'err');
    } finally {
      setBusy(false);
    }
  });

  // --- pages ----------------------------------------------------------------
  pagesBtn.addEventListener('click', async () => {
    if (!getToken()) {
      status.textContent = t('publish.needToken');
      toast(t('publish.needToken'), 'err');
      tokenInput?.focus();
      return;
    }
    setBusy(true);
    status.textContent = t('publish.pagesEnabling');
    renderStep('pages', 'active');
    try {
      const res = await enablePages(repoValue());
      renderStep('pages', 'done', res.branch);
      const msg = (res.created ? t('publish.pagesDone') : t('publish.pagesAlready')) + res.url;
      status.textContent = msg;
      showSite(res.url);
      toast(msg, 'ok');
    } catch (e) {
      renderStep('pages', 'fail');
      const msg = t('publish.pagesFailed') + (e?.message || t('publish.unknown'));
      status.textContent = msg;
      toast(msg, 'err');
    } finally {
      setBusy(false);
    }
  });

  // --- PWA install ----------------------------------------------------------
  let deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    installBtn?.classList.remove('hidden');
  });
  installBtn?.addEventListener('click', async () => {
    if (!deferredPrompt) {
      toast(t('pwa.unavailable'), 'info');
      return;
    }
    deferredPrompt.prompt();
    try {
      const choice = await deferredPrompt.userChoice;
      if (choice?.outcome === 'accepted') toast(t('pwa.installed'), 'ok');
    } catch (e) { /* dismissed */ }
    deferredPrompt = null;
    installBtn.classList.add('hidden');
  });
  window.addEventListener('appinstalled', () => {
    installBtn?.classList.add('hidden');
    toast(t('pwa.installed'), 'ok');
  });

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    try {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    } catch (e) { /* previews may block registration */ }
  }
}
