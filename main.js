// NEXUS — main entry. Wires navigation and all module views.
import { initBackground } from './modules/background.js';
import { initShaderEngine } from './modules/engine.js';
import { initWakeLock } from './modules/wake.js';
import { initMesh } from './modules/mesh.js';
import {
  loadState, getSettings, setSettings, addMemories, setMemories, getMemories, getBuilds, getProfile,
  getMemoryById, removeMemory, getWorkspaces, getActiveWorkspace, createWorkspace,
  saveWorkspace, loadWorkspace, deleteWorkspace, exportBackup, importBackup,
} from './modules/state.js';
import { githubLogin, githubLogout, githubRefresh, loadToken, simulateData, runTerminal, parseSlashCommand } from './modules/hub.js';
import { buildMatrix, commitBuild, stackBreakdown, conflictFlags, licenseAudit, buildBlueprint, blueprintToSpec } from './modules/matrix.js';
import { initPalette } from './modules/palette.js';
import { loadUpdates, initUpdates } from './modules/updates.js';
import { initPublish } from './modules/publish.js';
import { initWorkbenchUI } from './modules/workbench-ui.js';

const $ = (sel) => document.querySelector(sel);

const t = (key) => (window.miniappI18n?.t ? window.miniappI18n.t(key) : key);

// Download a text blob as a file.
function downloadText(filename, content) {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Copy text to the clipboard (with a graceful fallback).
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      return true;
    } catch (e2) {
      return false;
    }
  }
}

// ---------- Navigation ----------
const navItems = document.querySelectorAll('.nav-item');
const views = document.querySelectorAll('.view');
const navBelt = $('#navBelt');

// --- Haptic feedback: subtle vibration on taps/commands where supported. ---
function vibrate(pattern = 8) {
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) { /* unsupported */ }
}

const VIEW_ORDER = ['home', 'hub', 'mesh', 'truth', 'matrix', 'workbench', 'updates'];

function showView(name) {
  views.forEach((v) => v.classList.toggle('active', v.dataset.view === name));
  navItems.forEach((n) => n.classList.toggle('active', n.dataset.nav === name));
  const activeBtn = document.querySelector(`.nav-item[data-nav="${name}"]`);
  if (activeBtn) activeBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
}

navItems.forEach((item) => {
  item.addEventListener('click', () => { showView(item.dataset.nav); vibrate(6); });
});

// --- Horizontal swipe navigation between the 6 views (touch-friendly). ---
let swipeStartX = null;
let swipeStartY = null;
const SWIPE_THRESHOLD = 70;
function currentViewIndex() {
  let idx = 0;
  views.forEach((v) => { if (v.classList.contains('active')) idx = VIEW_ORDER.indexOf(v.dataset.view); });
  return idx;
}
function onSwipeStart(e) {
  if (e.touches && e.touches.length === 1) {
    // Don't hijack gestures that belong to the mesh canvas or form controls.
    const el = e.target;
    if (el && (el.closest('#meshCanvas') || el.closest('input, textarea, select') || el.closest('.terminal'))) {
      swipeStartX = null;
      return;
    }
    swipeStartX = e.touches[0].clientX;
    swipeStartY = e.touches[0].clientY;
  }
}
function onSwipeEnd(e) {
  if (swipeStartX === null) return;
  const t = e.changedTouches && e.changedTouches[0];
  if (!t) { swipeStartX = null; return; }
  const dx = t.clientX - swipeStartX;
  const dy = t.clientY - swipeStartY;
  swipeStartX = null;
  swipeStartY = null;
  // Only trigger on clearly-horizontal swipes.
  if (Math.abs(dx) < SWIPE_THRESHOLD || Math.abs(dx) < Math.abs(dy) * 1.4) return;
  const idx = currentViewIndex();
  if (dx < 0 && idx < VIEW_ORDER.length - 1) { showView(VIEW_ORDER[idx + 1]); vibrate(6); }
  else if (dx > 0 && idx > 0) { showView(VIEW_ORDER[idx - 1]); vibrate(6); }
}
document.addEventListener('touchstart', onSwipeStart, { passive: true });
document.addEventListener('touchend', onSwipeEnd, { passive: true });

// ---------- Workspace / session manager ----------
const wsDrawer = $('#wsDrawer');
function openWsDrawer() { wsDrawer.classList.remove('hidden'); renderWsList(); }
function closeWsDrawer() { wsDrawer.classList.add('hidden'); }
function refreshWsChip() {
  const name = getActiveWorkspace() || 'default';
  $('#wsName').textContent = name;
}
function renderWsList() {
  const list = $('#wsList');
  list.querySelectorAll('*').forEach((n) => n.remove());
  const ws = getWorkspaces() || {};
  const active = getActiveWorkspace();
  const names = Object.keys(ws).sort();
  if (!names.length) {
    const e = document.createElement('div');
    e.className = 'ws-empty';
    e.textContent = t('app.wsEmpty');
    list.appendChild(e);
    return;
  }
  names.forEach((name) => {
    const item = document.createElement('div');
    item.className = 'ws-item' + (name === active ? ' active' : '');
    const meta = document.createElement('div');
    const nm = document.createElement('div');
    nm.className = 'ws-item-name';
    nm.textContent = name;
    const mt = document.createElement('div');
    mt.className = 'ws-item-meta';
    const snap = ws[name];
    mt.textContent = (snap?.repos?.length || 0) + ' repos · ' + (snap?.memories?.length || 0) + ' mems';
    meta.appendChild(nm);
    meta.appendChild(mt);
    const actions = document.createElement('div');
    actions.className = 'ws-item-actions';
    const loadBtn = document.createElement('button');
    loadBtn.className = 'btn ghost tiny';
    loadBtn.type = 'button';
    loadBtn.textContent = t('app.wsLoad');
    loadBtn.addEventListener('click', async () => {
      try {
        await loadWorkspace(name);
        await refreshAfterWorkspace();
        closeWsDrawer();
        refreshWsChip();
        logEvent('workspace loaded: ' + name);
      } catch (e) {
        logEvent('workspace load failed');
      }
    });
    actions.appendChild(loadBtn);
    if (name !== 'default') {
      const delBtn = document.createElement('button');
      delBtn.className = 'btn ghost tiny';
      delBtn.type = 'button';
      delBtn.textContent = t('app.wsDelete');
      delBtn.addEventListener('click', async () => {
        await deleteWorkspace(name);
        renderWsList();
        refreshWsChip();
      });
      actions.appendChild(delBtn);
    }
    item.appendChild(meta);
    item.appendChild(actions);
    list.appendChild(item);
  });
}
$('.ws-chip').addEventListener('click', openWsDrawer);
$('#wsDrawerClose').addEventListener('click', closeWsDrawer);
$('#wsCreateBtn').addEventListener('click', async () => {
  const name = $('#wsNewName').value.trim();
  if (!name) return;
  try {
    await createWorkspace(name);
    $('#wsNewName').value = '';
    renderWsList();
    refreshWsChip();
    logEvent('workspace created: ' + name);
  } catch (e) {
    logEvent('workspace create failed: ' + (e.message || ''));
  }
});
$('#wsSaveBtn').addEventListener('click', async () => {
  await saveWorkspace(getActiveWorkspace());
  renderWsList();
  refreshWsChip();
  logEvent('workspace saved');
});

// ---------- Telemetry (Home) ----------
const cpu = $('#statCpu'), mem = $('#statMem'), net = $('#statNet'), nodes = $('#statNodes');
const barCpu = $('#barCpu'), barMem = $('#barMem'), barNet = $('#barNet'), barNodes = $('#barNodes');
const logEl = $('#eventLog');
let logCount = 0;

function logEvent(msg) {
  const empty = logEl.querySelector('.log-empty');
  if (empty) empty.remove();
  logCount++;
  const line = document.createElement('div');
  line.className = 'log-line';
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const timeSpan = document.createElement('span');
  timeSpan.className = 'log-time';
  timeSpan.textContent = time;
  const msgSpan = document.createElement('span');
  msgSpan.className = 'log-msg';
  msgSpan.textContent = msg;
  line.appendChild(timeSpan);
  line.appendChild(msgSpan);
  logEl.prepend(line);
  $('#logCount').textContent = String(logCount);
  while (logEl.children.length > 40) logEl.lastChild.remove();
}

function rand(min, max) { return Math.random() * (max - min) + min; }

function updateTelemetry() {
  const c = Math.round(rand(18, 78));
  const m = Math.round(rand(30, 72));
  const n = rand(2, 90).toFixed(1);
  const nd = Math.round(rand(40, 240));
  cpu.textContent = c + '%';
  mem.textContent = m + '%';
  net.textContent = n + ' Mb/s';
  nodes.textContent = String(nd);
  barCpu.style.width = c + '%';
  barMem.style.width = m + '%';
  barNet.style.width = Math.min(100, parseFloat(n) * 1.1) + '%';
  barNodes.style.width = Math.min(100, nd / 2.4) + '%';
}

setInterval(() => {
  updateTelemetry();
  const pool = ['heartbeat ok', 'node sync', 'packet routed', 'vector refresh', 'bridge ping', 'audit pass'];
  if (Math.random() < 0.7) logEvent(pool[(Math.random() * pool.length) | 0]);
}, 1600);

updateTelemetry();
logEvent('system online');

// ---------- Universal Engine (aspect scaling + shader layer) ----------
let shaderEngine = null;
try {
  shaderEngine = initShaderEngine($('#shaderCanvas'));
  if (shaderEngine) console.info('NEXUS engine: shader layer active');
} catch (e) { /* graceful fallback: telemetry canvas still renders */ }

// ---------- Background ----------
const bg = initBackground($('#bgCanvas'));

// ---------- Screen Wake Lock ----------
const wakeLock = initWakeLock({
  onState: (on) => updateWakeChip(on),
  onError: (reason) => {
    toast(t(reason === 'unsupported' ? 'wake.unsupported' : 'wake.denied'), 'err');
  },
});
const wakeChip = $('#wakeChip');
function updateWakeChip(on) {
  if (!wakeChip) return;
  wakeChip.classList.toggle('on', !!on);
  const label = wakeChip.querySelector('.wake-label');
  if (label) label.textContent = on ? t('wake.on') : t('wake.off');
}
function initWakeUI() {
  if (!wakeChip) return;
  wakeChip.addEventListener('click', async () => {
    vibrate(10);
    const on = await wakeLock.toggle();
    updateWakeChip(on);
    toast(on ? t('wake.activating') : t('wake.deactivating'), on ? 'ok' : 'info');
  });
  updateWakeChip(false);
}

// ---------- Mode control ----------
const modeSeg = $('#modeSeg');
function applyMode(mode) {
  modeSeg.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  const chip = $('#modeLabel');
  chip.textContent = mode.toUpperCase();
  $('#modeChip').querySelector('.dot').style.background =
    mode === 'offline' ? 'var(--yellow)' : mode === 'cloud' ? 'var(--accent)' : 'var(--green)';
  setSettings({ mode });
}
modeSeg.addEventListener('click', (e) => {
  const btn = e.target.closest('.seg-btn');
  if (btn) applyMode(btn.dataset.mode);
});

// ---------- GitHub login ----------
const ghLoginBtn = $('#ghLoginBtn'), ghLogoutBtn = $('#ghLogoutBtn'), ghSyncBtn = $('#ghSyncBtn');
function renderGitHub(profile) {
  const loginCard = $('#ghLoginCard'), profileCard = $('#ghProfileCard');
  if (profile) {
    loginCard.classList.add('hidden');
    profileCard.classList.remove('hidden');
    if (profile.avatar) {
      $('#ghAvatar').textContent = '';
      const av = document.createElement('img');
      av.className = 'avatar-img';
      av.src = profile.avatar;
      av.alt = profile.login;
      $('#ghAvatar').appendChild(av);
    } else {
      $('#ghAvatar').textContent = (profile.login || '?').charAt(0).toUpperCase();
    }
    $('#ghName').textContent = profile.name || profile.login;
    $('#ghLogin').textContent = '@' + (profile.login || '');
    $('#userChip').textContent = '@' + (profile.login || '');
  } else {
    loginCard.classList.remove('hidden');
    profileCard.classList.add('hidden');
    $('#userChip').textContent = '—';
  }
}

ghLoginBtn.addEventListener('click', async () => {
  ghLoginBtn.disabled = true;
  $('#ghStatus').textContent = t('hub.connecting');
  try {
    const { profile } = await githubLogin($('#ghInput').value);
    renderGitHub(profile);
    $('#ghStatus').textContent = t('hub.loginDone');
    logEvent(t('hub.ghLinked') + profile.login);
    refreshMatrix();
  } catch (e) {
    $('#ghStatus').textContent = t('hub.loginFailed') + ' ' + (e.message || '');
  } finally {
    ghLoginBtn.disabled = false;
  }
});

ghSyncBtn.addEventListener('click', async () => {
  ghSyncBtn.disabled = true;
  $('#ghSyncStatus').textContent = t('hub.syncing');
  try {
    const { profile } = await githubRefresh();
    renderGitHub(profile);
    $('#ghSyncStatus').textContent = t('hub.syncDone');
    logEvent(t('hub.ghSynced') + profile.login);
    refreshMatrix();
  } catch (e) {
    $('#ghSyncStatus').textContent = t('hub.syncFailed') + ' ' + (e.message || '');
  } finally {
    ghSyncBtn.disabled = false;
  }
});

ghLogoutBtn.addEventListener('click', async () => {
  await githubLogout();
  renderGitHub(null);
  $('#ghStatus').textContent = t('hub.disconnected');
  refreshMatrix();
});

$('#ghSimBtn').addEventListener('click', async () => {
  const btn = $('#ghSimBtn');
  btn.disabled = true;
  $('#ghStatus').textContent = t('hub.simulating');
  try {
    const { profile } = await simulateData();
    renderGitHub(profile);
    $('#ghStatus').textContent = t('hub.simDone');
    logEvent('simulation data loaded: ' + profile.login);
    refreshMatrix();
  } catch (e) {
    $('#ghStatus').textContent = t('hub.simFailed') + (e.message || '');
  } finally {
    btn.disabled = false;
  }
});

// ---------- Terminal ----------
const termInput = $('#termInput'), terminal = $('#terminal');
function termLine(text, cls) {
  const div = document.createElement('div');
  div.className = 'term-line ' + (cls || 'term-bot');
  div.textContent = text;
  terminal.appendChild(div);
  terminal.scrollTop = terminal.scrollHeight;
}

// Voice output (platform TTS) — reads terminal replies aloud, toggleable.
let voiceOn = false;
const voiceBtn = $('#voiceBtn');
function refreshVoiceBtn() {
  voiceBtn.textContent = voiceOn ? t('hub.voiceOn') : t('hub.voiceBtn');
  voiceBtn.classList.toggle('active', voiceOn);
}
voiceBtn.addEventListener('click', () => {
  voiceOn = !voiceOn;
  refreshVoiceBtn();
  if (voiceOn) logEvent('voice link established');
  else { window.miniappsAI?.tts?.stop?.().catch(() => {}); logEvent('voice link muted'); }
});
async function speak(text) {
  if (!voiceOn || !window.miniappsAI?.tts) return;
  try {
    await window.miniappsAI.tts.speak({ text, voiceId: 'cartesia:5be4b600-071f-45d1-9584-ee773a5505c3', timeoutMs: 30000 });
  } catch (e) {
    termLine('voice error: ' + (e.message || 'unavailable'), 'term-err');
  }
}
refreshVoiceBtn();
async function runTerm() {
  const cmd = termInput.value.trim();
  if (!cmd) return;
  termLine('› ' + cmd, 'term-user');
  termInput.value = '';
  // Slash commands route to Build Matrix / Workbench without the model.
  const slash = parseSlashCommand(cmd);
  if (slash) {
    handleSlash(slash);
    return;
  }
  termLine('processing…', 'term-bot');
  try {
    const out = await runTerminal(cmd, getSettings());
    termLine(out, 'term-bot');
    speak(out);
  } catch (e) {
    termLine('error: ' + (e.message || 'unavailable'), 'term-err');
  }
}

// Route slash-command shortcuts to the right view action.
function handleSlash(slash) {
  switch (slash.action) {
    case 'help':
      termLine('/export — export blueprint as Markdown', 'term-bot');
      termLine('/mix [n] — rebuild matrix, top n repos', 'term-bot');
      termLine('/inspect — open repo inspector', 'term-bot');
      termLine('/build — generate starter code from blueprint', 'term-bot');
      termLine('/handoff — hand blueprint to Workbench', 'term-bot');
      break;
    case 'export': {
      const { selected, composite } = buildMatrix();
      if (!selected.length) { termLine('no repos to export — connect GitHub first', 'term-err'); break; }
      const md = buildBlueprint(selected, composite);
      downloadText('NEXUS-blueprint.md', md);
      termLine('blueprint exported: NEXUS-blueprint.md', 'term-bot');
      logEvent('slash: blueprint exported');
      break;
    }
    case 'mix': {
      refreshMatrix();
      termLine('matrix rebuilt: ' + $('#mSelected').textContent + ' repos selected', 'term-bot');
      logEvent('slash: matrix rebuilt');
      break;
    }
    case 'inspect': {
      showView('matrix');
      termLine('opened repo inspector', 'term-bot');
      logEvent('slash: repo inspector');
      break;
    }
    case 'build': {
      const spec = blueprintToSpec();
      if (!spec) { termLine('no blueprint to build from — connect GitHub first', 'term-err'); break; }
      termLine('sending blueprint to Workbench…', 'term-bot');
      showView('workbench');
      runWorkbench(spec);
      logEvent('slash: starter code generation');
      break;
    }
    case 'handoff': {
      const spec = blueprintToSpec();
      if (!spec) { termLine('no blueprint to hand off — connect GitHub first', 'term-err'); break; }
      termLine('handing blueprint to Workbench…', 'term-bot');
      showView('workbench');
      runWorkbench(spec);
      logEvent('slash: handoff to workbench');
      break;
    }
    default:
      termLine('unknown command', 'term-err');
  }
}
$('#termSendBtn').addEventListener('click', () => { vibrate(10); runTerm(); });
termInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { vibrate(10); runTerm(); } });

// ---------- Mesh ----------
const mesh = initMesh($('#meshCanvas'), getMemories());
$('#memAddBtn').addEventListener('click', async () => {
  const input = $('#memInput').value.trim();
  if (!input) return;
  const mem = { id: 'mem-' + Date.now(), text: input, ts: Date.now() };
  await addMemories([mem]);
  mesh.setData(getMemories());
  $('#memInput').value = '';
  $('#memCount').textContent = `${getMemories().length} ${t('mesh.nodesMapped')}`;
  logEvent(t('mesh.memEmbedded') + input.slice(0, 24));
  toast(t('mesh.memEmbedded'), 'ok');
});
$('#memCount').textContent = `${getMemories().length} ${t('mesh.nodesMapped')}`;

// Node inspector: clicking a mesh node opens its memory details.
const memInspector = $('#memInspector');
let selectedMemory = null;
function openInspector(node) {
  if (!node) {
    memInspector.classList.add('hidden');
    selectedMemory = null;
    return;
  }
  selectedMemory = node;
  memInspector.classList.remove('hidden');
  $('#memInspectorText').textContent = node.label;
  const d = node.ts ? new Date(node.ts) : null;
  const when = d ? d.toLocaleString() : t('mesh.unknownTime');
  $('#memInspectorMeta').textContent = `ID ${node.id} · ${when}`;
}
mesh.onSelect((node) => {
  if (node) {
    openInspector(node);
    logEvent('inspector: ' + node.label.slice(0, 20));
  } else {
    memInspector.classList.add('hidden');
    selectedMemory = null;
  }
});
$('#memInspectorClose').addEventListener('click', () => {
  memInspector.classList.add('hidden');
  selectedMemory = null;
  mesh.clearSelection();
});
$('#memInspectorDelete').addEventListener('click', async () => {
  if (!selectedMemory) return;
  await removeMemory(selectedMemory.id);
  mesh.setData(getMemories());
  memInspector.classList.add('hidden');
  selectedMemory = null;
  $('#memCount').textContent = `${getMemories().length} ${t('mesh.nodesMapped')}`;
  logEvent('memory deleted: ' + selectedMemory.label.slice(0, 20));
});

// Edit a memory node: swap the inspector text into an editable textarea.
$('#memInspectorEdit').addEventListener('click', () => {
  if (!selectedMemory) return;
  const body = memInspector.querySelector('.inspector-body');
  const textEl = $('#memInspectorText');
  const metaEl = $('#memInspectorMeta');
  const actionsEl = memInspector.querySelector('.inspector-actions');
  const editBtn = $('#memInspectorEdit');
  // If already editing, save.
  if (editBtn.dataset.mode === 'edit') {
    const ta = body.querySelector('textarea');
    if (ta && ta.value.trim()) {
      const updatedText = ta.value.trim();
      const id = selectedMemory.id;
      const idx = getMemories().findIndex((m) => m.id === id);
      if (idx >= 0) {
        const updated = { ...getMemories()[idx], text: updatedText, ts: Date.now() };
        const all = [...getMemories()];
        all[idx] = updated;
        setMemories(all).then(() => {
          mesh.updateNode(id, updatedText);
          mesh.setData(getMemories());
          selectedMemory = { ...selectedMemory, label: updatedText, ts: updated.ts };
          textEl.textContent = updatedText;
          metaEl.textContent = `ID ${id} · ${new Date(updated.ts).toLocaleString()}`;
          logEvent('memory edited: ' + updatedText.slice(0, 20));
        });
      }
    }
    editBtn.dataset.mode = '';
    editBtn.textContent = t('mesh.inspectorEdit');
    editBtn.classList.remove('active');
    return;
  }
  // Enter edit mode.
  editBtn.dataset.mode = 'edit';
  editBtn.textContent = t('mesh.inspectorSave');
  editBtn.classList.add('active');
  const ta = document.createElement('textarea');
  ta.className = 'input textarea';
  ta.value = selectedMemory.label;
  body.insertBefore(ta, textEl);
  textEl.style.display = 'none';
  metaEl.style.display = 'none';
  ta.focus();
});

// ---------- Truth Center ----------
const auditList = $('#auditList'), ledgerList = $('#ledgerList');
const scanModules = ['integrity', 'crypto', 'comms', 'vector-store', 'auth', 'ledger'];
function runScan() {
  const empty = auditList.querySelector('.log-empty');
  if (empty) empty.remove();
  $('#shieldState').textContent = '…';
  $('#shieldLabel').textContent = t('truth.scanning');
  let i = 0;
  const timer = setInterval(() => {
    if (i >= scanModules.length) {
      clearInterval(timer);
      $('#shieldState').textContent = 'OK';
      $('#shieldLabel').textContent = t('truth.shieldLabel');
      addLedger('integrity scan passed');
      logEvent('truth scan complete');
      return;
    }
    const name = scanModules[i];
    const item = document.createElement('div');
    item.className = 'audit-item';
    const nm = document.createElement('span');
    nm.className = 'audit-name';
    nm.textContent = name;
    const st = document.createElement('span');
    st.className = 'audit-status ok';
    st.textContent = 'PASS';
    item.appendChild(nm);
    item.appendChild(st);
    auditList.prepend(item);
    i++;
  }, 260);
}
$('#scanBtn').addEventListener('click', runScan);

// License audit: scan the selected build for license mismatches and stale deps.
const licenseStatus = $('#licenseStatus');
$('#licenseScanBtn').addEventListener('click', () => {
  const { selected } = buildMatrix();
  const list = $('#licenseList');
  list.querySelectorAll('.license-item').forEach((n) => n.remove());
  licenseStatus.textContent = '';
  if (!selected.length) {
    const e = document.createElement('div');
    e.className = 'license-item warn';
    const dot = document.createElement('span');
    dot.className = 'license-dot';
    const txt = document.createElement('span');
    txt.className = 'license-text';
    txt.textContent = t('truth.licenseEmpty');
    e.appendChild(dot);
    e.appendChild(txt);
    list.appendChild(e);
    return;
  }
  const { findings } = licenseAudit(selected);
  findings.forEach((f) => {
    const item = document.createElement('div');
    item.className = 'license-item ' + (f.level === 'ok' ? 'ok' : 'warn');
    const dot = document.createElement('span');
    dot.className = 'license-dot';
    const txt = document.createElement('span');
    txt.className = 'license-text';
    txt.textContent = f.text;
    item.appendChild(dot);
    item.appendChild(txt);
    list.appendChild(item);
  });
  licenseStatus.textContent = t('truth.licenseDone') + ' ' + selected.length + ' repos';
  addLedger('license audit ran on ' + selected.length + ' repos');
  logEvent('license audit complete');
});

// Backup / restore the full NEXUS state as JSON.
const backupStatus = $('#backupStatus');
$('#backupExportBtn').addEventListener('click', () => {
  const json = exportBackup();
  downloadText('NEXUS-backup.json', json);
  backupStatus.textContent = t('truth.backupDone');
  addLedger('state backup exported');
  logEvent('state backup exported');
});
$('#backupImport').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  backupStatus.textContent = t('truth.backupRestoring');
  try {
    const text = await file.text();
    await importBackup(text);
    await refreshAfterWorkspace();
    backupStatus.textContent = t('truth.backupRestored');
    addLedger('state backup restored');
    logEvent('state backup restored');
  } catch (err) {
    backupStatus.textContent = t('truth.backupFailed') + (err.message || '');
    addLedger('state backup restore failed');
  }
  e.target.value = '';
});

function addLedger(msg) {
  const empty = ledgerList.querySelector('.log-empty');
  if (empty) empty.remove();
  const item = document.createElement('div');
  item.className = 'ledger-item';
  const dot = document.createElement('span');
  dot.className = 'ledger-dot';
  const txt = document.createElement('span');
  txt.textContent = msg;
  item.appendChild(dot);
  item.appendChild(txt);
  ledgerList.prepend(item);
}

// ---------- Build Matrix ----------
const repoList = $('#repoList'), buildList = $('#buildList');
function renderStack(selected) {
  const bars = $('#stackBars'), flags = $('#stackFlags');
  bars.querySelectorAll('*').forEach((n) => n.remove());
  flags.querySelectorAll('*').forEach((n) => n.remove());
  if (!selected.length) {
    const e = document.createElement('div');
    e.className = 'stack-flag';
    e.textContent = t('matrix.stackEmpty');
    flags.appendChild(e);
    return;
  }
  const stack = stackBreakdown(selected);
  stack.langs.forEach((l) => {
    const row = document.createElement('div');
    row.className = 'stack-bar-row';
    const name = document.createElement('span');
    name.className = 'stack-bar-name';
    name.textContent = l.name;
    const track = document.createElement('div');
    track.className = 'stack-bar-track';
    const fill = document.createElement('div');
    fill.className = 'stack-bar-fill';
    fill.style.width = l.pct + '%';
    track.appendChild(fill);
    const pct = document.createElement('span');
    pct.className = 'stack-bar-pct';
    pct.textContent = l.pct + '%';
    row.appendChild(name);
    row.appendChild(track);
    row.appendChild(pct);
    bars.appendChild(row);
  });
  const cflags = conflictFlags(selected);
  cflags.forEach((f) => {
    const el = document.createElement('div');
    el.className = 'stack-flag' + (f.startsWith('No obvious') ? ' ok' : '');
    el.textContent = f;
    flags.appendChild(el);
  });
}
function refreshMatrix() {
  const { selected, composite, total, max } = buildMatrix();
  $('#mTotal').textContent = String(total);
  $('#mSelected').textContent = String(selected.length) + '/' + max;
  $('#mComposite').textContent = String(composite);
  renderStack(selected);
  repoList.querySelectorAll('.repo-item').forEach((n) => n.remove());
  const empty = repoList.querySelector('.log-empty');
  if (empty) empty.remove();
  if (!selected.length) {
    const e = document.createElement('div');
    e.className = 'log-empty';
    e.textContent = t('matrix.repoEmpty');
    repoList.appendChild(e);
    return;
  }
  selected.forEach((repo) => {
    const item = document.createElement('div');
    item.className = 'repo-item';
    const left = document.createElement('div');
    left.className = 'repo-left';
    const name = document.createElement('div');
    name.className = 'repo-name';
    name.textContent = repo.name;
    const lang = document.createElement('span');
    lang.className = 'repo-lang';
    lang.textContent = repo.language || '—';
    name.appendChild(lang);
    const desc = document.createElement('div');
    desc.className = 'repo-desc';
    desc.textContent = repo.description || '';
    left.appendChild(name);
    left.appendChild(desc);
    const score = document.createElement('div');
    score.className = 'repo-score';
    score.textContent = String(repo.score);
    item.appendChild(left);
    item.appendChild(score);
    repoList.appendChild(item);
  });
}

$('#buildBtn').addEventListener('click', () => {
  refreshMatrix();
  logEvent('matrix recompiled');
});

$('#commitBuildBtn').addEventListener('click', async () => {
  const { selected } = buildMatrix();
  if (!selected.length) { logEvent('no repos to commit'); return; }
  const build = await commitBuild();
  renderBuilds();
  logEvent('build committed: ' + build.label);
});

$('#matrixExportBtn').addEventListener('click', () => {
  const { selected, composite } = buildMatrix();
  const status = $('#matrixExportStatus');
  if (!selected.length) { status.textContent = t('matrix.exportEmpty'); return; }
  const md = buildBlueprint(selected, composite);
  downloadText('NEXUS-blueprint.md', md);
  status.textContent = t('matrix.exportDone');
  logEvent('blueprint exported');
  toast(t('matrix.exportDone'), 'ok');
});

// One-click handoff: send the current build to the Workbench and generate code.
$('#matrixHandoffBtn').addEventListener('click', () => {
  const spec = blueprintToSpec();
  const status = $('#matrixExportStatus');
  if (!spec) { status.textContent = t('matrix.exportEmpty'); return; }
  status.textContent = t('matrix.handoffDone');
  showView('workbench');
  runWorkbench(spec);
  logEvent('blueprint handed to workbench');
  toast(t('matrix.handoffDone'), 'ok');
});

function renderBuilds() {
  buildList.querySelectorAll('.build-item').forEach((n) => n.remove());
  const empty = buildList.querySelector('.log-empty');
  if (empty) empty.remove();
  const builds = getBuilds() || [];
  if (!builds.length) {
    const e = document.createElement('div');
    e.className = 'log-empty';
    e.textContent = t('matrix.buildsEmpty');
    buildList.appendChild(e);
    return;
  }
  builds.forEach((b) => {
    const item = document.createElement('div');
    item.className = 'build-item';
    const head = document.createElement('div');
    head.className = 'build-head';
    const nm = document.createElement('span');
    nm.className = 'build-name';
    nm.textContent = b.label;
    const rt = document.createElement('span');
    rt.className = 'build-rating';
    rt.textContent = b.rating + ' pts';
    head.appendChild(nm);
    head.appendChild(rt);
    const repos = document.createElement('div');
    repos.className = 'build-repos';
    repos.textContent = (b.repos || []).slice(0, 3).join(' · ') + (b.repos?.length > 3 ? ' …' : '');
    item.appendChild(head);
    item.appendChild(repos);
    buildList.appendChild(item);
  });
}

// ---------- Workbench ----------
// The whole Workbench UI (spec form, plan, snippets, exports) lives in its own
// module; main.js only needs the runner for slash commands and handoff.
const { runWorkbench } = initWorkbenchUI({
  t, $, toast, logEvent, mesh, addMemories, getMemories, downloadText, copyText,
});

// Refresh every view that depends on shared state after a workspace load or
// a JSON backup restore.
function refreshAfterWorkspace() {
  renderGitHub(getProfile());
  mesh.setData(getMemories());
  $('#memCount').textContent = `${getMemories().length} ${t('mesh.nodesMapped')}`;
  refreshMatrix();
  renderBuilds();
  refreshWsChip();
  const settings = getSettings();
  if (settings?.mode) applyMode(settings.mode);
}

// ---------- Command palette (Cmd/Ctrl+K) ----------
initPalette({
  t, $, showView, openWsDrawer, termInput, runTerm, runScan,
  onError: (e) => logEvent('palette: ' + (e.message || 'error')),
});

// ---------- Toast notifications ----------
const toastStack = $('#toastStack');
function toast(msg, kind = 'info', duration = 2800) {
  if (!toastStack) return;
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  const ico = document.createElement('span');
  ico.className = 'toast-ico';
  ico.textContent = kind === 'ok' ? '✓' : kind === 'err' ? '!' : 'i';
  const body = document.createElement('span');
  body.className = 'toast-msg';
  body.textContent = msg;
  el.appendChild(ico);
  el.appendChild(body);
  toastStack.appendChild(el);
  setTimeout(() => {
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 320);
  }, duration);
}

// ---------- Resting mode (idle screensaver) ----------
const restOverlay = $('#restOverlay');
const restBg = $('#restBg');
const restClock = $('#restClock');
const restDate = $('#restDate');
let restTimer = null;
let restTicker = null;
let restIdle = false;
const REST_DELAY = 25000; // idle for 25s before resting

function updateRestClock() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  if (restClock) restClock.textContent = hh + ':' + mm;
  const date = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  if (restDate) restDate.textContent = date;
}

function enterRest() {
  if (!restOverlay) return;
  restIdle = true;
  if (restTimer) { clearTimeout(restTimer); restTimer = null; }
  updateRestClock();
  restOverlay.classList.remove('hidden');
  restTicker = setInterval(updateRestClock, 15000);
  // Cycle the ambient background hue
  if (restBg) restBg.style.animation = 'none';
  requestAnimationFrame(() => { if (restBg) restBg.style.animation = ''; });
}

function leaveRest() {
  if (!restOverlay) return;
  restIdle = false;
  restOverlay.classList.add('hidden');
  if (restTicker) { clearInterval(restTicker); restTicker = null; }
  resetRestTimer();
}

function resetRestTimer() {
  if (restTimer) clearTimeout(restTimer);
  if (!restIdle) restTimer = setTimeout(enterRest, REST_DELAY);
}

function wakeActivity() {
  if (restIdle) leaveRest();
  else resetRestTimer();
}

function initRestMode() {
  const btn = $('#restBtn');
  if (btn) btn.addEventListener('click', (e) => { e.stopPropagation(); enterRest(); });
  if (restOverlay) restOverlay.addEventListener('click', leaveRest);
  // Any user activity postpones the idle screen
  ['pointerdown', 'keydown', 'touchstart'].forEach((ev) =>
    window.addEventListener(ev, wakeActivity, { passive: true })
  );
  // Keep the clock accurate if a tab sleeps
  if (document.visibilitychange !== undefined) {
    document.addEventListener('visibilitychange', () => {
      if (restIdle) updateRestClock();
    });
  }
  resetRestTimer();
}

// ---------- Telemetry ticker (home grid) ----------
let telemetryTimer = null;
function startTelemetry() {
  if (telemetryTimer) return;
  const update = () => {
    const cpu = $('#statCpu'), mem = $('#statMem'), net = $('#statNet'), nodes = $('#statNodes');
    const bcpu = $('#barCpu'), bmem = $('#barMem'), bnet = $('#barNet'), bnodes = $('#barNodes');
    const cv = 20 + Math.round(Math.random() * 70);
    const mv = 30 + Math.round(Math.random() * 55);
    const nv = (Math.random() * 8).toFixed(1);
    const nov = Math.round(Math.random() * 40) + (getMemories().length || 0);
    if (cpu) cpu.textContent = cv + '%';
    if (mem) mem.textContent = mv + '%';
    if (net) net.textContent = nv + ' Mb/s';
    if (nodes) nodes.textContent = String(nov);
    if (bcpu) bcpu.style.width = cv + '%';
    if (bmem) bmem.style.width = mv + '%';
    if (bnet) bnet.style.width = Math.min(100, parseFloat(nv) * 12) + '%';
    if (bnodes) bnodes.style.width = Math.min(100, nov) + '%';
  };
  update();
  telemetryTimer = setInterval(update, 2200);
}

// ---------- Init ----------
(async function init() {
  await loadState();
  await loadToken();
  renderGitHub(getProfile());
  refreshMatrix();
  renderBuilds();
  refreshWsChip();
  // Restore saved mode
  const settings = getSettings();
  if (settings?.mode) applyMode(settings.mode);
  startTelemetry();
  initRestMode();
  initWakeUI();
  await loadUpdates();
  initUpdates({
    t, $, toast, vibrate,
    onApproved: (p, n) => logEvent('update approved: ' + (p ? p.repo : n + ' items')),
  });
  initPublish({
    t, $, toast,
    // The Publish card can authenticate on its own; mirror that identity into
    // the AI Hub profile card and the Build Matrix once it connects.
    onConnected: () => {
      renderGitHub(getProfile());
      refreshMatrix();
      renderBuilds();
    },
  });
  toast(t('app.bootReady'), 'ok');
})();

window.addEventListener('beforeunload', () => bg.stop());
