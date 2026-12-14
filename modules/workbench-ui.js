// Workbench UI: spec form -> generated plan, snippet drawer, and the export
// actions (Markdown download, Gist, ZIP project, push to a new GitHub repo).
import {
  completeSpec, planToMarkdown, extractSnippets, planSummary,
  downloadProjectZip, buildProjectFiles,
} from './workbench.js';
import { saveToGist, pushToRepo } from './hub.js';

export function initWorkbenchUI({
  t, $, toast, logEvent, mesh, addMemories, getMemories, downloadText, copyText,
}) {
  let lastSpec = null;
  let lastPlan = null;
  const wbPlan = $('#wbPlan');
  const snippetDrawer = $('#snippetDrawer');
  const snippetList = $('#snippetList');
  if (!wbPlan) return { runWorkbench: async () => {} };

  // Render copy-ready code snippets extracted from a generated plan.
  function renderSnippets(plan) {
    if (!snippetList || !snippetDrawer) return;
    snippetList.querySelectorAll('*').forEach((n) => n.remove());
    const snippets = extractSnippets(plan);
    if (!snippets.length) {
      snippetDrawer.classList.add('hidden');
      return;
    }
    snippetDrawer.classList.remove('hidden');
    snippets.forEach((snip) => {
      const block = document.createElement('div');
      block.className = 'snippet-block';
      const bar = document.createElement('div');
      bar.className = 'snippet-bar';
      const lang = document.createElement('span');
      lang.className = 'snippet-lang';
      lang.textContent = snip.lang || 'text';
      const copy = document.createElement('button');
      copy.className = 'btn ghost tiny snippet-copy';
      copy.type = 'button';
      copy.textContent = t('wb.copyBtn');
      copy.addEventListener('click', async () => {
        const ok = await copyText(snip.code);
        copy.textContent = ok ? t('wb.copied') : t('wb.copyFailed');
        copy.classList.toggle('copied', ok);
        setTimeout(() => { copy.textContent = t('wb.copyBtn'); copy.classList.remove('copied'); }, 1600);
      });
      bar.appendChild(lang);
      bar.appendChild(copy);
      const code = document.createElement('pre');
      code.className = 'snippet-code';
      code.textContent = snip.code;
      block.appendChild(bar);
      block.appendChild(code);
      snippetList.appendChild(block);
    });
  }

  // Generate a plan (used by the Build button, slash commands and handoff).
  async function runWorkbench(spec) {
    lastSpec = spec;
    wbPlan.querySelector('.term-boot')?.remove();
    const loading = document.createElement('div');
    loading.className = 'term-line term-bot';
    loading.textContent = t('wb.generating');
    wbPlan.appendChild(loading);
    wbPlan.scrollTop = wbPlan.scrollHeight;
    try {
      const out = await completeSpec(spec);
      lastPlan = out;
      loading.textContent = out;
      renderSnippets(out);
      // Auto-embed a summary of this build into the Neural Mesh.
      const summary = planSummary(spec, out);
      const mem = { id: 'mem-' + Date.now(), text: summary, ts: Date.now() };
      await addMemories([mem]);
      mesh?.setData?.(getMemories());
      const count = $('#memCount');
      if (count) count.textContent = `${getMemories().length} ${t('mesh.nodesMapped')}`;
      logEvent(t('wb.autoMemory') + summary.slice(0, 24));
    } catch (e) {
      loading.className = 'term-line term-err';
      loading.textContent = t('wb.planError') + (e.message || t('wb.unavailable'));
    }
    wbPlan.scrollTop = wbPlan.scrollHeight;
  }

  $('#wbBuildBtn')?.addEventListener('click', async () => {
    const spec = {
      name: $('#wbName').value.trim(),
      type: $('#wbType').value,
      deps: $('#wbDeps').value.trim(),
      requirements: $('#wbReq').value.trim(),
      description: $('#wbDesc').value.trim(),
    };
    await runWorkbench(spec);
  });

  const hasPlan = (hint, btn) => {
    if (lastPlan && lastSpec) return true;
    if (hint) hint.textContent = t('wb.exportEmpty');
    if (btn) btn.disabled = false;
    return false;
  };

  $('#wbExportBtn')?.addEventListener('click', () => {
    const status = $('#wbExportStatus');
    if (!lastPlan || !lastSpec) { if (status) status.textContent = t('wb.exportEmpty'); return; }
    const md = planToMarkdown(lastSpec, lastPlan);
    const file = (lastSpec.name || 'module') + '.md';
    downloadText(file, md);
    if (status) status.textContent = t('wb.exportDone');
    logEvent('plan exported: ' + file);
    toast(t('wb.exportDone'), 'ok');
  });

  $('#wbGistBtn')?.addEventListener('click', async () => {
    const btn = $('#wbGistBtn');
    const hint = $('#wbExportStatus');
    btn.disabled = true;
    if (!hasPlan(hint, btn)) return;
    hint.textContent = t('wb.gistSaving');
    try {
      const md = planToMarkdown(lastSpec, lastPlan);
      await saveToGist('NEXUS module: ' + (lastSpec.name || 'module'), (lastSpec.name || 'module') + '.md', md);
      hint.textContent = t('wb.gistDone');
      logEvent('plan saved to gist');
      toast(t('wb.gistDone'), 'ok');
    } catch (e) {
      const msg = t('wb.gistError') + (e.message || t('wb.unavailable'));
      hint.textContent = msg;
      toast(msg, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('#wbZipBtn')?.addEventListener('click', async () => {
    const btn = $('#wbZipBtn');
    const hint = $('#wbExportStatus');
    btn.disabled = true;
    if (!hasPlan(hint, btn)) return;
    hint.textContent = t('wb.zipSaving');
    try {
      const count = await downloadProjectZip(lastSpec, lastPlan);
      const msg = t('wb.zipDone') + ' ' + count + ' ' + t('wb.zipFiles');
      hint.textContent = msg;
      logEvent('project zip exported: ' + count + ' files');
      toast(msg, 'ok');
    } catch (e) {
      const msg = t('wb.zipError') + (e.message || t('wb.unavailable'));
      hint.textContent = msg;
      toast(msg, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('#wbRepoBtn')?.addEventListener('click', async () => {
    const btn = $('#wbRepoBtn');
    const hint = $('#wbExportStatus');
    btn.disabled = true;
    if (!hasPlan(hint, btn)) return;
    hint.textContent = t('wb.repoPushing');
    try {
      const { base, files } = await buildProjectFiles(lastSpec, lastPlan);
      const url = await pushToRepo(base, files);
      hint.textContent = t('wb.repoDone');
      logEvent('project pushed to repo: ' + url);
      toast(t('wb.repoDone'), 'ok');
    } catch (e) {
      const msg = t('wb.repoError') + (e.message || t('wb.unavailable'));
      hint.textContent = msg;
      toast(msg, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  return { runWorkbench };
}
