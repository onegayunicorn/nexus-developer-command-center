// Shared async storage (miniappsAI.storage) + a tiny in-memory state bus.
// Storage keys are namespaced so they don't collide across the app.
const PREFIX = 'nexus:';

export async function getJSON(key, fallback = null) {
  try {
    const raw = await window.miniappsAI.storage.getItem(PREFIX + key);
    if (raw == null) return fallback;
    return JSON.parse(raw);
  } catch (e) {
    return fallback;
  }
}

export async function setJSON(key, value) {
  try {
    await window.miniappsAI.storage.setItem(PREFIX + key, JSON.stringify(value));
  } catch (e) {
    // Quota or invalid-key errors: surface briefly, never crash the app.
  }
}

export async function removeJSON(key) {
  try {
    await window.miniappsAI.storage.removeItem(PREFIX + key);
  } catch (e) {
    // no-op
  }
}

// Lightweight pub/sub so modules (hub, matrix, workbench, home) can react to
// shared state like the GitHub profile and the integrated repo set without
// reaching into each other.
const listeners = new Map();

export function emit(key, value) {
  const subs = listeners.get(key);
  if (subs) subs.forEach((fn) => fn(value));
}

export function on(key, fn) {
  if (!listeners.has(key)) listeners.set(key, new Set());
  listeners.get(key).add(fn);
  return () => listeners.get(key).delete(fn);
}
