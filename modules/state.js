// Central app state: GitHub identity, integrated repos, memories, bridges.
// Also owns multi-session workspace snapshots and full JSON backup/restore.
import { getJSON, setJSON, emit } from './store.js';

const KEYS = {
  profile: 'profile',
  repos: 'repos',
  memories: 'memories',
  bridges: 'bridges',
  settings: 'settings',
  builds: 'builds',
};
const WORKSPACES_KEY = 'workspaces';
const ACTIVE_KEY = 'activeWorkspace';

export const state = {
  profile: null,      // { login, name, avatar, url, bio }
  repos: [],          // [{ id, name, full_name, description, language, stars, forks, topics, url }]
  memories: [],       // [{ id, text, vector:[..], ts }]
  bridges: [],        // [{ id, from, to, kind, status, ts }]
  settings: {        // offline/cloud controls
    mode: 'hybrid',   // 'offline' | 'cloud' | 'hybrid'
    modelId: null,
    tts: true,
  },
  builds: [],         // [{ id, label, repos:[], rating, ts }]
};

let workspaces = {};          // name -> snapshot
let activeWorkspace = 'default';

export async function loadState() {
  const [profile, repos, memories, bridges, settings, builds, ws, active] = await Promise.all([
    getJSON(KEYS.profile, null),
    getJSON(KEYS.repos, []),
    getJSON(KEYS.memories, []),
    getJSON(KEYS.bridges, []),
    getJSON(KEYS.settings, { mode: 'hybrid', modelId: null, tts: true }),
    getJSON(KEYS.builds, []),
    getJSON(WORKSPACES_KEY, {}),
    getJSON(ACTIVE_KEY, 'default'),
  ]);
  Object.assign(state, {
    profile, repos, memories, bridges,
    settings: { ...state.settings, ...settings },
    builds,
  });
  workspaces = ws && typeof ws === 'object' ? ws : {};
  if (!workspaces['default']) {
    workspaces['default'] = snapshot();
  }
  activeWorkspace = active || 'default';
}

export function getProfile() { return state.profile; }

export function getRepos() { return state.repos; }

export function getMemories() { return state.memories; }

export function getMemoryById(id) { return state.memories.find((m) => m.id === id) || null; }

export function getSettings() { return state.settings; }

export function getBuilds() { return state.builds; }

export function getBridges() { return state.bridges; }

export function getWorkspaces() { return workspaces; }

export function getActiveWorkspace() { return activeWorkspace; }

export async function removeMemory(id) {
  state.memories = state.memories.filter((m) => m.id !== id);
  await setJSON(KEYS.memories, state.memories);
  emit('memories', state.memories);
}

export async function setProfile(profile) {
  state.profile = profile;
  await setJSON(KEYS.profile, profile);
  emit('profile', profile);
}

export async function setRepos(repos) {
  state.repos = repos;
  await setJSON(KEYS.repos, repos);
  emit('repos', repos);
}

export async function addMemories(items) {
  state.memories = [...state.memories, ...items];
  await setJSON(KEYS.memories, state.memories);
  emit('memories', state.memories);
}

export async function setMemories(items) {
  state.memories = items;
  await setJSON(KEYS.memories, items);
  emit('memories', items);
}

export async function addBridge(bridge) {
  state.bridges = [...state.bridges, bridge];
  await setJSON(KEYS.bridges, state.bridges);
  emit('bridges', state.bridges);
}

export async function setSettings(patch) {
  state.settings = { ...state.settings, ...patch };
  await setJSON(KEYS.settings, state.settings);
  emit('settings', state.settings);
}

export async function addBuild(build) {
  state.builds = [build, ...state.builds].slice(0, 20);
  await setJSON(KEYS.builds, state.builds);
  emit('builds', state.builds);
}

// ---- Workspace / session management ----
function snapshot() {
  return {
    profile: state.profile,
    repos: state.repos,
    memories: state.memories,
    bridges: state.bridges,
    settings: { ...state.settings },
    builds: state.builds,
    savedAt: Date.now(),
  };
}

async function persistLive() {
  await Promise.all([
    setJSON(KEYS.profile, state.profile),
    setJSON(KEYS.repos, state.repos),
    setJSON(KEYS.memories, state.memories),
    setJSON(KEYS.bridges, state.bridges),
    setJSON(KEYS.settings, state.settings),
    setJSON(KEYS.builds, state.builds),
  ]);
}

export async function createWorkspace(name) {
  const key = (name || '').trim();
  if (!key) throw new Error('Name required');
  if (workspaces[key]) throw new Error('Workspace exists');
  workspaces[key] = snapshot();
  activeWorkspace = key;
  await setJSON(WORKSPACES_KEY, workspaces);
  await setJSON(ACTIVE_KEY, activeWorkspace);
  emit('workspaces', workspaces);
  return key;
}

export async function saveWorkspace(name) {
  const key = (name || activeWorkspace).trim();
  if (!key) throw new Error('No active workspace');
  workspaces[key] = snapshot();
  await setJSON(WORKSPACES_KEY, workspaces);
  emit('workspaces', workspaces);
  return key;
}

export async function loadWorkspace(name) {
  const snap = workspaces[name];
  if (!snap) throw new Error('No such workspace');
  Object.assign(state, {
    profile: snap.profile || null,
    repos: snap.repos || [],
    memories: snap.memories || [],
    bridges: snap.bridges || [],
    settings: { ...state.settings, ...(snap.settings || {}) },
    builds: snap.builds || [],
  });
  activeWorkspace = name;
  await persistLive();
  await setJSON(ACTIVE_KEY, activeWorkspace);
  ['profile', 'repos', 'memories', 'bridges', 'settings', 'builds', 'workspaces'].forEach((k) => {
    if (k === 'workspaces') emit('workspaces', workspaces);
    else emit(k, state[k]);
  });
  return name;
}

export async function deleteWorkspace(name) {
  if (!name || name === 'default') return;
  delete workspaces[name];
  if (activeWorkspace === name) {
    activeWorkspace = 'default';
    await setJSON(ACTIVE_KEY, activeWorkspace);
  }
  await setJSON(WORKSPACES_KEY, workspaces);
  emit('workspaces', workspaces);
}

// ---- Full JSON backup / restore ----
export function exportBackup() {
  return JSON.stringify({
    version: 1,
    exportedAt: Date.now(),
    activeWorkspace,
    workspaces,
    state: snapshot(),
  }, null, 2);
}

export async function importBackup(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!data || !data.state) throw new Error('Invalid backup');
  Object.assign(state, {
    profile: data.state.profile || null,
    repos: data.state.repos || [],
    memories: data.state.memories || [],
    bridges: data.state.bridges || [],
    settings: { ...state.settings, ...(data.state.settings || {}) },
    builds: data.state.builds || [],
  });
  workspaces = data.workspaces || {};
  if (!workspaces['default']) workspaces['default'] = snapshot();
  activeWorkspace = data.activeWorkspace || 'default';
  await persistLive();
  await setJSON(WORKSPACES_KEY, workspaces);
  await setJSON(ACTIVE_KEY, activeWorkspace);
  ['profile', 'repos', 'memories', 'bridges', 'settings', 'builds', 'workspaces'].forEach((k) => {
    if (k === 'workspaces') emit('workspaces', workspaces);
    else emit(k, state[k]);
  });
}
