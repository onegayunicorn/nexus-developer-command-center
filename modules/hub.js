// AI Hub: real GitHub integration (Personal Access Token), terminal AI console
// for integrating repos, building modules, auditing, bridging/synthesizing,
// and offline+cloud control.
import { getProfile, setProfile, setRepos, setSettings } from './state.js';
import { getJSON, setJSON, removeJSON } from './store.js';

// GitHub's Git Data API only accepts base64 blob content.
function toBase64(text) {
  const bytes = new TextEncoder().encode(String(text ?? ''));
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export const MODEL_ID = 'dc2db118-7888-466a-a8d1-bf9d96bab4b6';
export const VOICE_ID = 'cartesia:5be4b600-071f-45d1-9584-ee773a5505c3';

// ---- GitHub auth (Personal Access Token) ----
const GH_KEY = 'gh_token';
let state_token = null;

export function hasToken() { return !!state_token; }

export function getToken() { return state_token?.token || null; }

export function getLogin() { return state_token?.login || null; }

export async function rememberToken(remember = true) {
  if (!state_token?.token) return;
  if (remember) await setJSON(GH_KEY, state_token);
  else await removeJSON(GH_KEY);
}

export async function loadToken() {
  state_token = await getJSON(GH_KEY, null);
  return state_token;
}

// Real GitHub login via a Personal Access Token against the REST API.
export async function githubLogin(token, { remember = true, loadRepositories = true } = {}) {
  const tok = (token || '').trim();
  if (!tok) throw new Error('No token provided');
  const headers = { 'Authorization': `Bearer ${tok}`, 'Accept': 'application/vnd.github+json' };

  const userRes = await fetch('https://api.github.com/user', { headers });
  if (userRes.status === 401) throw new Error('Invalid or expired token');
  if (userRes.status === 403) throw new Error('Rate limit reached, try again later');
  if (!userRes.ok) throw new Error(`GitHub error ${userRes.status}`);
  const user = await userRes.json();
  // Classic tokens expose granted scopes in a header; fine-grained tokens do not.
  const scopes = userRes.headers.get('x-oauth-scopes');

  const profile = {
    login: user.login,
    name: user.name || user.login,
    avatar: user.avatar_url || '',
    url: user.html_url || `https://github.com/${user.login}`,
    bio: user.bio || 'GitHub operator',
  };

  // Publish only needs identity; loading the full repo list can be slow and
  // can fail for fine-grained tokens that are limited to one repository.
  const repos = loadRepositories ? await fetchRepos(headers) : [];

  await setProfile(profile);
  if (loadRepositories) await setRepos(repos);
  if (remember) await setJSON(GH_KEY, { token: tok, login: user.login });
  else await removeJSON(GH_KEY);
  state_token = { token: tok, login: user.login };
  return { profile, repos, scopes };
}

// Re-pull everything for the "update / sync" feature.
export async function githubRefresh() {
  if (!state_token?.token) throw new Error('Not connected');
  const headers = { 'Authorization': `Bearer ${state_token.token}`, 'Accept': 'application/vnd.github+json' };
  const userRes = await fetch('https://api.github.com/user', { headers });
  if (userRes.status === 401) throw new Error('Token expired — reconnect to continue');
  if (userRes.status === 403) throw new Error('Rate limit hit — wait a minute and retry');
  if (!userRes.ok) throw new Error(`GitHub error ${userRes.status}`);
  const user = await userRes.json();
  const profile = {
    login: user.login,
    name: user.name || user.login,
    avatar: user.avatar_url || '',
    url: user.html_url || `https://github.com/${user.login}`,
    bio: user.bio || 'GitHub operator',
  };
  const repos = await fetchRepos(headers);
  await setProfile(profile);
  await setRepos(repos);
  return { profile, repos };
}

async function fetchRepos(headers) {
  try {
    const res = await fetch('https://api.github.com/user/repos?per_page=100&sort=updated', { headers });
    if (!res.ok) return [];
    const raw = await res.json();
    return raw.map((r) => ({
      id: String(r.id),
      name: r.name,
      full_name: r.full_name,
      description: r.description || '',
      language: r.language || '—',
      stars: r.stargazers_count || 0,
      forks: r.forks_count || 0,
      topics: r.topics || [],
      url: r.html_url,
      size: r.size || 0,
    }));
  } catch (e) {
    return [];
  }
}

export async function githubLogout() {
  await setProfile(null);
  await setRepos([]);
  await setJSON(GH_KEY, null);
  state_token = null;
}

// Simulation layer: seed realistic repo data so the Build Matrix, License
// Auditor and Workbench handoff can be exercised without a real GitHub token.
const SAMPLE_REPOS = [
  { name: 'quantum-core', full_name: 'sim/quantum-core', language: 'TypeScript', stars: 412, forks: 88, topics: ['web', 'api', 'typescript'], description: 'Real-time inference mesh and event pipeline.', size: 4096 },
  { name: 'neural-forge', full_name: 'sim/neural-forge', language: 'Python', stars: 633, forks: 142, topics: ['machine-learning', 'python'], description: 'Vector embedding and model training toolkit.', size: 8192 },
  { name: 'mesh-router', full_name: 'sim/mesh-router', language: 'Go', stars: 298, forks: 41, topics: ['golang', 'networking'], description: 'Low-latency message router for distributed nodes.', size: 2048 },
  { name: 'pulse-ui', full_name: 'sim/pulse-ui', language: 'JavaScript', stars: 176, forks: 22, topics: ['web', 'frontend'], description: 'Reactive component library for telemetry dashboards.', size: 1024 },
  { name: 'crypto-ledger', full_name: 'sim/crypto-ledger', language: 'Rust', stars: 540, forks: 76, topics: ['rust', 'security'], description: 'Tamper-evident audit ledger with cryptographic seals.', size: 6144 },
  { name: 'bridge-protocol', full_name: 'sim/bridge-protocol', language: 'Go', stars: 205, forks: 33, topics: ['golang', 'comms'], description: 'Cross-subsystem bridging and handshake protocol.', size: 3072 },
  { name: 'archiver', full_name: 'sim/archiver', language: 'Python', stars: 98, forks: 12, topics: ['python', 'data'], description: 'Compression and archival of telemetry streams.', size: 1536 },
  { name: 'observability-stack', full_name: 'sim/observability-stack', language: 'TypeScript', stars: 321, forks: 58, topics: ['web', 'monitoring', 'typescript'], description: 'Metrics, tracing and alerting harness.', size: 5120 },
];

export async function simulateData() {
  const repos = SAMPLE_REPOS.map((r, i) => ({
    id: 'sim-' + i,
    name: r.name,
    full_name: r.full_name,
    description: r.description,
    language: r.language,
    stars: r.stars,
    forks: r.forks,
    topics: r.topics,
    url: 'https://github.com/sim/' + r.name,
    size: r.size,
    updated_at: new Date(Date.now() - Math.floor(Math.random() * 3 * 365) * 86400000).toISOString(),
  }));
  const profile = {
    login: 'nexus-sim',
    name: 'NEXUS Simulation',
    avatar: '',
    url: 'https://github.com/nexus-sim',
    bio: 'Simulated operator for testing the command center.',
  };
  await setProfile(profile);
  await setRepos(repos);
  return { profile, repos };
}

// Save a generated plan/blueprint to a private GitHub Gist using the stored token.
export async function saveToGist(description, filename, content) {
  if (!state_token?.token) throw new Error('Connect GitHub first');
  const res = await fetch('https://api.github.com/gists', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${state_token.token}`,
      'Accept': 'application/vnd.github+json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      description,
      public: false,
      files: { [filename]: { content } },
    }),
  });
  if (res.status === 401) throw new Error('Token expired — reconnect to continue');
  if (res.status === 403) throw new Error('Rate limit hit or missing gist scope');
  if (res.status === 422) throw new Error('Token lacks gist scope — create a token with gist');
  if (!res.ok) throw new Error(`Gist error ${res.status}`);
  const gist = await res.json();
  return gist.html_url;
}

// Create a new GitHub repository and push generated starter files into it.
// Uses the connected token to create a private/public repo, then commits the
// project files as a single initial commit.
export async function pushToRepo(name, files, { public: isPublic = false } = {}) {
  if (!state_token?.token) throw new Error('Connect GitHub first');
  const repoName = (name || 'nexus-module').replace(/[^a-z0-9-_]/gi, '') || 'nexus-module';

  const createRes = await fetch('https://api.github.com/user/repos', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${state_token.token}`,
      'Accept': 'application/vnd.github+json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ name: repoName, private: !isPublic, auto_init: true, description: 'Generated by NEXUS' }),
  });
  if (createRes.status === 401) throw new Error('Token expired — reconnect to continue');
  if (createRes.status === 403) throw new Error('Rate limit hit — wait a minute and retry');
  if (!createRes.ok && createRes.status !== 422) throw new Error(`Repo create error ${createRes.status}`);
  let repo;
  if (createRes.ok) {
    repo = await createRes.json();
  } else {
    // 422 means the name is already taken by this account: reuse that repo
    // instead of failing the whole push.
    const existing = await fetch(`https://api.github.com/repos/${state_token.login}/${repoName}`, {
      headers: { 'Authorization': `Bearer ${state_token.token}`, Accept: 'application/vnd.github+json' },
    });
    if (!existing.ok) throw new Error('That repository name is already taken — pick another name');
    repo = await existing.json();
  }

  // Fetch the default branch (auto_init creates a README).
  let branch = 'main';
  try {
    const branchRes = await fetch(`https://api.github.com/repos/${repo.full_name}`, { headers: { 'Authorization': `Bearer ${state_token.token}` } });
    if (branchRes.ok) { const d = await branchRes.json(); branch = d.default_branch || 'main'; }
  } catch (e) { /* keep main */ }

  // Create a blob for each file, then a tree, then a commit on the default branch.
  const authHeaders = { 'Authorization': `Bearer ${state_token.token}`, Accept: 'application/vnd.github+json' };
  const baseRef = await fetch(`https://api.github.com/repos/${repo.full_name}/git/refs/heads/${branch}`, {
    headers: authHeaders,
  });
  if (!baseRef.ok) throw new Error(`Could not read the ${branch} branch (HTTP ${baseRef.status})`);
  const ref = await baseRef.json();
  const baseSha = ref.object?.sha;
  if (!baseSha) throw new Error(`No commit found on ${branch} — the repository is empty.`);
  // The tree must be based on the commit's TREE sha, not the commit sha.
  const baseCommitRes = await fetch(`https://api.github.com/repos/${repo.full_name}/git/commits/${baseSha}`, {
    headers: authHeaders,
  });
  const baseCommitBody = baseCommitRes.ok ? await baseCommitRes.json() : null;
  const baseTreeSha = baseCommitBody?.tree?.sha || null;

  const blobs = [];
  for (const [path, content] of Object.entries(files)) {
    const blobRes = await fetch(`https://api.github.com/repos/${repo.full_name}/git/blobs`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${state_token.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: toBase64(content), encoding: 'base64' }),
    });
    if (!blobRes.ok) throw new Error(`Could not stage ${path} (HTTP ${blobRes.status})`);
    const blob = await blobRes.json();
    if (!blob.sha) throw new Error(`GitHub returned no blob id for ${path}`);
    blobs.push({ path, sha: blob.sha });
  }

  const treeRes = await fetch(`https://api.github.com/repos/${repo.full_name}/git/trees`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${state_token.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...(baseTreeSha ? { base_tree: baseTreeSha } : {}),
      tree: blobs.map((b) => ({ path: b.path, mode: '100644', type: 'blob', sha: b.sha })),
    }),
  });
  if (!treeRes.ok) throw new Error(`Could not assemble the file tree (HTTP ${treeRes.status})`);
  const tree = await treeRes.json();

  const commitRes = await fetch(`https://api.github.com/repos/${repo.full_name}/git/commits`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${state_token.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'Initial scaffold generated by NEXUS', tree: tree.sha, parents: [baseSha] }),
  });
  if (!commitRes.ok) throw new Error(`Could not create the commit (HTTP ${commitRes.status})`);
  const commit = await commitRes.json();

  const updateRes = await fetch(`https://api.github.com/repos/${repo.full_name}/git/refs/heads/${branch}`, {
    method: 'PATCH',
    headers: { 'Authorization': `Bearer ${state_token.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sha: commit.sha, force: false }),
  });
  if (!updateRes.ok) throw new Error('Commit push failed');

  return repo.html_url;
}

// Recognize slash-command shortcuts that route to Build Matrix / Workbench.
export function parseSlashCommand(command) {
  const c = (command || '').trim();
  const low = c.toLowerCase();
  if (low === '/export') {
    return { action: 'export', label: 'Export blueprint as Markdown' };
  }
  if (low.startsWith('/mix')) {
    const n = parseInt((c.split(/\s+/)[1] || ''), 10);
    return { action: 'mix', label: 'Rebuild matrix' + (isNaN(n) ? '' : ` (top ${n})`) };
  }
  if (low === '/inspect' || low.startsWith('/inspect ')) {
    return { action: 'inspect', label: 'Open repo inspector' };
  }
  if (low === '/build') {
    return { action: 'build', label: 'Generate starter code from blueprint' };
  }
  if (low === '/handoff') {
    return { action: 'handoff', label: 'Hand blueprint to Workbench' };
  }
  if (low === '/help') {
    return { action: 'help', label: 'List slash commands' };
  }
  return null;
}

// ---- Terminal AI console ----
// Builds a structured prompt and sends it to the platform model. Offline mode
// synthesizes a local response without a network call.
export async function runTerminal(command, settings) {
  const isOffline = settings?.mode === 'offline';
  if (isOffline) {
    return offlineRespond(command);
  }
  try {
    const result = await window.miniappsAI.callModel({
      modelId: MODEL_ID,
      messages: [
        {
          role: 'system',
          content: 'You are NEXUS, a cyberpunk developer command-center assistant. ' +
            'Help with repo integration, module building, auditing, communication synthesis and bridging. ' +
            'Be concise, technical, and direct. Output plain text.',
        },
        { role: 'user', content: command },
      ],
      timeoutMs: 30000,
    });
    return window.miniappsAI.extractText(result) || 'NEXUS: (no response)';
  } catch (e) {
    return `NEXUS: connection error — ${e.message || 'unavailable'}`;
  }
}

function offlineRespond(command) {
  const c = command.toLowerCase();
  if (c.includes('audit')) {
    return '[offline] audit: scanning integrity graph… 0 anomalies. All modules within tolerance.';
  }
  if (c.includes('bridge') || c.includes('synth')) {
    return '[offline] synthesis: building communication bridge across subsystems. Link established with 3 relays.';
  }
  if (c.includes('build') || c.includes('module')) {
    return '[offline] build: module forge ready. Compiling 12 units in parallel, 2 warnings.';
  }
  if (c.includes('repo')) {
    return '[offline] integrate: repo tree mounted. Awaiting cloud sync for full index.';
  }
  return '[offline] NEXUS: local inference active. Run "audit", "bridge", "build" or "integrate" to continue.';
}
