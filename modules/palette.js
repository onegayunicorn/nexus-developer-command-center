// Global command palette (Cmd/Ctrl+K). Provides quick navigation between views,
// workspace drawer access, terminal slash commands, and one-tap module actions.
// Imported by main.js; depends on the `t()` i18n helper and callbacks it passes in.
export function initPalette(env) {
  const { t, $, showView, openWsDrawer, termInput, runTerm, runScan, onError } = env;

  const overlay = $('#paletteOverlay');
  const input = $('#paletteInput');
  const results = $('#paletteResults');
  let sel = 0;
  let commands = [];

  function close() {
    overlay.classList.add('hidden');
    input.value = '';
  }

  function run(cmd) {
    close();
    if (cmd.action === 'nav') {
      showView(cmd.view);
    } else if (cmd.action === 'ws') {
      openWsDrawer();
    } else if (cmd.action === 'slash') {
      termInput.value = cmd.value;
      showView('hub');
      runTerm();
    } else if (cmd.action === 'run') {
      showView(cmd.view);
      try { cmd.run?.(); } catch (e) { onError?.(e); }
    }
  }

  function buildCommands(query) {
    const q = (query || '').toLowerCase();
    const cmds = [];
    const views = ['home', 'hub', 'mesh', 'truth', 'matrix', 'workbench', 'updates'];
    views.forEach((v) => {
      const label = t('nav.' + v);
      if (label.toLowerCase().includes(q)) cmds.push({ action: 'nav', view: v, icon: '▣', label, meta: 'view' });
    });
    if (t('app.wsTitle').toLowerCase().includes(q)) {
      cmds.push({ action: 'ws', icon: '▤', label: t('app.wsTitle'), meta: 'workspaces' });
    }
    const slashes = ['/export', '/mix', '/inspect', '/build', '/handoff', '/help'];
    slashes.forEach((s) => {
      if (s.includes(q)) cmds.push({ action: 'slash', value: s, icon: '›', label: s, meta: 'terminal' });
    });
    if (q.includes('scan')) cmds.push({ action: 'run', view: 'truth', icon: '◉', label: t('truth.scanBtn'), meta: 'truth', run: () => runScan() });
    if (q.includes('license')) cmds.push({ action: 'run', view: 'truth', icon: '◉', label: t('truth.licenseScan'), meta: 'truth', run: () => $('#licenseScanBtn').click() });
    if (q.includes('export') || q.includes('backup')) cmds.push({ action: 'run', view: 'truth', icon: '◉', label: t('truth.backupExport'), meta: 'truth', run: () => $('#backupExportBtn').click() });
    if (q.includes('zip')) cmds.push({ action: 'run', view: 'workbench', icon: '✦', label: t('wb.zipBtn'), meta: 'workbench', run: () => $('#wbZipBtn').click() });
    if (q.includes('repo') || q.includes('push')) cmds.push({ action: 'run', view: 'workbench', icon: '✦', label: t('wb.repoBtn'), meta: 'workbench', run: () => $('#wbRepoBtn').click() });
    if (q.includes('build') && t('wb.buildBtn').toLowerCase().includes(q)) cmds.push({ action: 'run', view: 'workbench', icon: '✦', label: t('wb.buildBtn'), meta: 'workbench', run: () => $('#wbBuildBtn').click() });
    if (q.includes('hand') || q.includes('workbench')) cmds.push({ action: 'run', view: 'workbench', icon: '✦', label: t('matrix.handoffBtn'), meta: 'workbench', run: () => $('#matrixHandoffBtn').click() });
    if (q.includes('update') || q.includes('scan')) cmds.push({ action: 'run', view: 'updates', icon: '⟳', label: t('updates.scanBtn'), meta: 'updates', run: () => $('#updScanBtn').click() });
    return cmds.slice(0, 8);
  }

  function render() {
    commands = buildCommands(input.value);
    results.querySelectorAll('*').forEach((n) => n.remove());
    if (!commands.length) {
      const e = document.createElement('div');
      e.className = 'palette-empty';
      e.textContent = t('palette.empty');
      results.appendChild(e);
      return;
    }
    sel = Math.min(sel, commands.length - 1);
    commands.forEach((cmd, i) => {
      const row = document.createElement('div');
      row.className = 'palette-result' + (i === sel ? ' sel' : '');
      const icon = document.createElement('span');
      icon.className = 'pr-icon';
      icon.textContent = cmd.icon;
      const label = document.createElement('span');
      label.className = 'pr-label';
      label.textContent = cmd.label;
      const meta = document.createElement('span');
      meta.className = 'pr-meta';
      meta.textContent = cmd.meta;
      row.appendChild(icon);
      row.appendChild(label);
      row.appendChild(meta);
      row.addEventListener('click', () => run(cmd));
      results.appendChild(row);
    });
  }

  function open() {
    overlay.classList.remove('hidden');
    input.value = '';
    sel = 0;
    render();
    input.focus();
  }

  input.addEventListener('input', () => { sel = 0; render(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, commands.length - 1); render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); render(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (commands[sel]) run(commands[sel]); }
    else if (e.key === 'Escape') { close(); }
  });
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      open();
    }
  });

  return { open, close };
}
