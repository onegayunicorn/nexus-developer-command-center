// Build Matrix: rates a user's GitHub repos on quality signals and mixes up to
// 20 into a single "first build" stack with a composite score. Also produces a
// tech-stack breakdown and a Markdown blueprint for handoff.
import { getProfile, getRepos, addBuild } from './state.js';

export function rateRepo(repo) {
  // Weighted quality heuristic across stars, forks, and topics depth.
  const starScore = Math.min(1, (repo.stars || 0) / 250);
  const forkScore = Math.min(1, (repo.forks || 0) / 60);
  const topicScore = Math.min(1, (repo.topics?.length || 0) / 6);
  const score = Math.round((starScore * 0.45 + forkScore * 0.25 + topicScore * 0.3) * 100);
  return score;
}

export function buildMatrix(max = 20) {
  const repos = getRepos() || [];
  const rated = repos
    .map((r) => ({ ...r, score: rateRepo(r) }))
    .sort((a, b) => b.score - a.score);
  const selected = rated.slice(0, max);
  const composite = selected.length
    ? Math.round(selected.reduce((s, r) => s + r.score, 0) / selected.length)
    : 0;
  return { selected, composite, total: repos.length, max };
}

// Aggregate the combined tech stack across selected repos.
export function stackBreakdown(selected) {
  const byLang = {};
  selected.forEach((r) => {
    const lang = r.language && r.language !== '—' ? r.language : 'Other';
    byLang[lang] = (byLang[lang] || 0) + 1;
  });
  const total = selected.length || 1;
  const langs = Object.entries(byLang)
    .map(([name, count]) => ({ name, count, pct: Math.round((count / total) * 100) }))
    .sort((a, b) => b.count - a.count);
  const top = langs.slice(0, 4);
  const rest = langs.slice(4).reduce((s, l) => s + l.count, 0);
  if (rest > 0) top.push({ name: 'Other', count: rest, pct: Math.round((rest / total) * 100) });
  return { langs: top, total: selected.length };
}

// Detect potential dependency/stack conflicts across languages and topics.
export function conflictFlags(selected) {
  const flags = [];
  const langs = new Set(selected.map((r) => r.language).filter((l) => l && l !== '—'));
  if (langs.has('JavaScript') && langs.has('TypeScript')) {
    flags.push('Mixed JS + TS: standardize on one toolchain for the first build.');
  }
  if (langs.has('Python') && langs.has('Java')) {
    flags.push('Python + Java split: pick a primary runtime before integration.');
  }
  const hasGolang = langs.has('Go');
  const hasRust = langs.has('Rust');
  if (hasGolang && hasRust) {
    flags.push('Go + Rust overlap: avoid duplicating system-level services.');
  }
  const topics = new Set(selected.flatMap((r) => r.topics || []));
  if (topics.has('machine-learning') && topics.has('web')) {
    flags.push('ML + web workload: keep inference on a separate worker from the UI.');
  }
  if (!flags.length) {
    flags.push('No obvious dependency conflicts detected.');
  }
  return flags;
}

// Audit the selected build for open-source license mismatches and outdated
// dependency warnings. Uses known license heuristics from repo topics/language
// plus the declared licenses GitHub exposes via the licenses endpoint.
const LICENSE_GROUPS = {
  permissive: ['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', '0BSD', 'Unlicense'],
  weak: ['MPL-2.0', 'LGPL-2.1', 'LGPL-3.0'],
  strong: ['GPL-2.0', 'GPL-3.0', 'AGPL-3.0'],
};

function classifyLicense(name) {
  const n = (name || '').toLowerCase();
  if (!n) return 'unknown';
  if (LICENSE_GROUPS.permissive.some((l) => l.toLowerCase() === n)) return 'permissive';
  if (LICENSE_GROUPS.weak.some((l) => l.toLowerCase() === n)) return 'weak';
  if (LICENSE_GROUPS.strong.some((l) => l.toLowerCase() === n)) return 'strong';
  if (n.includes('gpl') || n.includes('agpl')) return 'strong';
  if (n.includes('lgpl') || n.includes('mpl')) return 'weak';
  return 'other';
}

// Simulated/derived license detection since most repos don't declare one via
// the REST list. Falls back to language + topic heuristics and repo age.
export function licenseAudit(selected) {
  const findings = [];
  const groupCounts = { permissive: [], weak: [], strong: [], unknown: [] };
  const now = Date.now();

  selected.forEach((r) => {
    let license = r.license || null;
    let group = classifyLicense(license);
    let source = 'declared';

    // Heuristic fallback: infer from topics + language when undeclared.
    if (group === 'unknown') {
      const topics = (r.topics || []).map((t) => t.toLowerCase());
      if (topics.some((t) => t.includes('gpl'))) { group = 'strong'; source = 'topic'; }
      else if (topics.some((t) => t.includes('apache'))) { group = 'permissive'; source = 'topic'; }
      else if (topics.some((t) => t.includes('mit'))) { group = 'permissive'; source = 'topic'; }
      else if (['Python', 'JavaScript', 'TypeScript'].includes(r.language)) { group = 'permissive'; source = 'inferred'; }
      else { group = 'unknown'; source = 'inferred'; }
    }

    const groupKey = group === 'other' ? 'unknown' : group;
    groupCounts[groupKey].push({ name: r.full_name, license, source });

    // Outdated warning: repos untouched for ~2 years in a mixed build.
    const updated = r.updated_at ? new Date(r.updated_at).getTime() : 0;
    if (updated && now - updated > 365 * 2 * 86400000) {
      findings.push({ level: 'warn', text: `${r.full_name} hasn't been updated in over 2 years — check for stale dependencies.` });
    }
  });

  // Mismatch detection across strong + weak + unknown coexistence.
  const strongRepos = groupCounts.strong.length;
  const weakRepos = groupCounts.weak.length;
  const unknownRepos = groupCounts.unknown.length;
  if (strongRepos && groupCounts.permissive.length) {
    findings.push({ level: 'warn', text: `Copyleft (${strongRepos}) mixed with permissive (${groupCounts.permissive.length}) — verify license compatibility before shipping.` });
  }
  if (strongRepos && weakRepos) {
    findings.push({ level: 'warn', text: `Strong copyleft (${strongRepos}) combined with weak copyleft (${weakRepos}) — legal review advised.` });
  }
  if (unknownRepos > 0) {
    findings.push({ level: 'warn', text: `${unknownRepos} repo(s) with undeclared license — add a LICENSE file to avoid ambiguity.` });
  }

  if (!findings.length) {
    findings.push({ level: 'ok', text: 'No license conflicts or stale dependencies detected in this build.' });
  }

  return {
    findings,
    groups: {
      permissive: groupCounts.permissive.length,
      weak: groupCounts.weak.length,
      strong: groupCounts.strong.length,
      unknown: groupCounts.unknown.length,
    },
  };
}

// Build a Markdown README/ARCHITECTURE blueprint from the selected build.
export function buildBlueprint(selected, composite) {
  const profile = getProfile();
  const who = profile?.login || 'operator';
  const names = selected.map((r) => r.name);
  const stack = stackBreakdown(selected);
  const flags = conflictFlags(selected);
  const lines = [];
  lines.push(`# ${names[0] || 'NEXUS'} — Build Blueprint`);
  lines.push('');
  lines.push(`> Generated by **NEXUS** for **@${who}** · composite score **${composite}**`);
  lines.push('');
  lines.push('## Stack Mix');
  lines.push('');
  stack.langs.forEach((l) => lines.push(`- ${l.name} — ${l.pct}%`));
  lines.push('');
  lines.push('## Selected Repositories');
  lines.push('');
  selected.forEach((r, i) => {
    lines.push(`${i + 1}. **${r.full_name}** — ${r.language || '—'} (score ${r.score})`);
    if (r.description) lines.push(`   - ${r.description}`);
  });
  lines.push('');
  lines.push('## Conflicts & Notes');
  lines.push('');
  flags.forEach((f) => lines.push(`- ${f}`));
  lines.push('');
  lines.push('## Suggested First Build');
  lines.push('');
  lines.push('Combine the top repositories into a monorepo with a single shared');
  lines.push('toolchain. Wire the highest-scoring repo as the core and layer the');
  lines.push('rest as modules behind a clean interface.');
  lines.push('');
  return lines.join('\n');
}

export async function commitBuild() {
  const { selected, composite } = buildMatrix();
  const build = {
    id: 'build-' + Date.now(),
    label: selected[0]?.name || 'empty build',
    repos: selected.map((r) => r.full_name),
    rating: composite,
    ts: Date.now(),
  };
  await addBuild(build);
  return build;
}

// Build a Workbench spec directly from the selected build, so the user can
// one-click hand the blueprint to the AI to generate starter code.
export function blueprintToSpec() {
  const { selected, composite } = buildMatrix();
  if (!selected.length) return null;
  const stack = stackBreakdown(selected);
  const langs = stack.langs.map((l) => l.name).join(', ');
  const names = selected.slice(0, 5).map((r) => r.name);
  const reposList = selected.map((r) => `- ${r.full_name} (${r.language || '—'})`).join('\n');
  const reqs = [
    `Combine these repos into one cohesive first build (composite score ${composite}).`,
    `Primary stack: ${langs}.`,
    `Repos: ${names.join(', ')}.`,
    'Generate a monorepo structure, shared toolchain, and wiring for the top repos.',
  ];
  return {
    name: 'first-build',
    type: 'service',
    deps: 'monorepo, shared toolchain, ' + langs,
    requirements: reqs.join('\n'),
    description: `Auto-handed from Build Matrix: ${reposList}`,
  };
}
