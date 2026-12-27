import {
  CATEGORIES,
  CATEGORY_ORDER,
  SEVERITY_ORDER,
  analyzeText,
  createMarkdownReport,
  diffDocuments
} from './analyzer.js';
import { PRESETS, getPreset } from './presets.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const severityRank = new Map(SEVERITY_ORDER.map((severity, index) => [severity, index]));
const shortCategoryLabels = {
  eligibility: 'Eligibility',
  ownership: 'Ownership',
  ai: 'AI',
  deadlines: 'Deadline',
  legal: 'Legal',
  fees: 'Fees'
};

const state = {
  mode: 'audit',
  analysis: null,
  diff: null,
  activeFilter: 'all',
  selectedFindingId: null,
  selectedClauseId: null,
  compareSeeded: false,
  presetId: 'student-hackathon'
};

const els = {
  themeToggle: document.getElementById('themeToggle'),
  themeToggleText: document.getElementById('themeToggleText'),
  auditTab: document.getElementById('auditTab'),
  compareTab: document.getElementById('compareTab'),
  auditPanel: document.getElementById('auditPanel'),
  comparePanel: document.getElementById('comparePanel'),
  presetGrid: document.getElementById('presetGrid'),
  presetBlock: document.getElementById('presetBlock'),
  documentInput: document.getElementById('documentInput'),
  auditInputBlock: document.getElementById('auditInputBlock'),
  compareInputs: document.getElementById('compareInputs'),
  beforeInput: document.getElementById('beforeInput'),
  afterInput: document.getElementById('afterInput'),
  beforePreset: document.getElementById('beforePreset'),
  afterPreset: document.getElementById('afterPreset'),
  loadComparePresets: document.getElementById('loadComparePresets'),
  analyzeButton: document.getElementById('analyzeButton'),
  sampleButton: document.getElementById('sampleButton'),
  clearButton: document.getElementById('clearButton'),
  wordCount: document.getElementById('wordCount'),
  emptyState: document.getElementById('emptyState'),
  auditResults: document.getElementById('auditResults'),
  verdictPanel: document.getElementById('verdictPanel'),
  verdictText: document.getElementById('verdictText'),
  verdictReason: document.getElementById('verdictReason'),
  riskScore: document.getElementById('riskScore'),
  riskBand: document.getElementById('riskBand'),
  scoreMeterFill: document.getElementById('scoreMeterFill'),
  exportJson: document.getElementById('exportJson'),
  exportMarkdown: document.getElementById('exportMarkdown'),
  radarChart: document.getElementById('radarChart'),
  severityBars: document.getElementById('severityBars'),
  filterChips: document.getElementById('filterChips'),
  findingsList: document.getElementById('findingsList'),
  clauseList: document.getElementById('clauseList'),
  inspectorBody: document.getElementById('inspectorBody'),
  diffEmptyState: document.getElementById('diffEmptyState'),
  diffResults: document.getElementById('diffResults'),
  diffSummary: document.getElementById('diffSummary'),
  riskDeltaGrid: document.getElementById('riskDeltaGrid'),
  diffList: document.getElementById('diffList'),
  liveStatus: document.getElementById('liveStatus')
};

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function pill(text, extraClass = 'neutral') {
  return el('span', `pill ${extraClass}`, text);
}

function announce(message) {
  els.liveStatus.textContent = message;
}

function debounce(fn, delay = 220) {
  let timer = 0;
  return (...args) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), delay);
  };
}

function downloadFile(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 500);
}

function countInputWords(value) {
  const matches = value.trim().match(/\S+/g);
  return matches ? matches.length : 0;
}

function updateWordCount() {
  const source = state.mode === 'audit'
    ? els.documentInput.value
    : `${els.beforeInput.value}\n${els.afterInput.value}`;
  const count = countInputWords(source);
  els.wordCount.textContent = `${count.toLocaleString()} ${count === 1 ? 'word' : 'words'}`;
}

function setTheme(theme, persist = true) {
  document.documentElement.dataset.theme = theme;
  const dark = theme === 'dark';
  els.themeToggle.setAttribute('aria-pressed', String(dark));
  els.themeToggleText.textContent = dark ? 'Light' : 'Dark';
  els.themeToggle.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
  if (!persist) return;
  try {
    localStorage.setItem('policylens-theme', theme);
  } catch {
    // Theme persistence is optional in strict privacy modes.
  }
}

function initializeTheme() {
  let stored = null;
  try {
    stored = localStorage.getItem('policylens-theme');
  } catch {
    stored = null;
  }
  const preferred = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  setTheme(stored || preferred);
}

function makeSampleComparePair() {
  const before = getPreset('student-hackathon').text;
  const after = before
    .replace(
      '9. PRIVACY',
      '9. DISPUTES\nAny dispute connected with the event will be resolved by binding arbitration, and participants waive jury trial rights.\n\n10. PRIVACY'
    )
    .replace('10. CODE OF CONDUCT', '11. CODE OF CONDUCT');
  return { before, after };
}

function seedCompareInputs(force = false) {
  if (!force && state.compareSeeded) return;
  if (!force && (els.beforeInput.value.trim() || els.afterInput.value.trim())) return;
  const pair = makeSampleComparePair();
  els.beforeInput.value = pair.before;
  els.afterInput.value = pair.after;
  state.compareSeeded = true;
  updateWordCount();
}

function initializePresets() {
  for (const preset of PRESETS) {
    const button = el('button', 'preset-button');
    button.type = 'button';
    button.dataset.presetId = preset.id;
    button.setAttribute('aria-pressed', preset.id === 'student-hackathon' ? 'true' : 'false');
    button.append(el('strong', '', preset.name), el('span', '', preset.description));
    button.addEventListener('click', () => {
      els.documentInput.value = preset.text;
      state.presetId = preset.id;
      for (const other of els.presetGrid.querySelectorAll('.preset-button')) {
        other.setAttribute('aria-pressed', String(other === button));
      }
      if (state.mode !== 'audit') setMode('audit');
      runAudit();
      els.documentInput.focus();
    });
    els.presetGrid.appendChild(button);

    const beforeOption = el('option', '', preset.name);
    beforeOption.value = preset.id;
    els.beforePreset.appendChild(beforeOption);
    const afterOption = el('option', '', preset.name);
    afterOption.value = preset.id;
    els.afterPreset.appendChild(afterOption);
  }
  els.beforePreset.value = 'student-hackathon';
  els.afterPreset.value = 'corporate-hackathon';
}

function verdictTone(verdict) {
  if (verdict.startsWith('BLOCKED')) return 'blocked';
  if (verdict === 'PARENTAL CONSENT NEEDED') return 'consent';
  if (verdict === 'ELIGIBLE FOR TEEN SOLO') return 'eligible';
  return 'review';
}

function filteredFindings(analysis) {
  const findings = analysis.findings.filter((finding) => state.activeFilter === 'all' || finding.category === state.activeFilter);
  return [...findings].sort((a, b) => severityRank.get(a.severity) - severityRank.get(b.severity)
    || a.clauseId.localeCompare(b.clauseId, undefined, { numeric: true })
    || a.ruleId.localeCompare(b.ruleId));
}

function findingsByClause(analysis) {
  const map = new Map();
  for (const finding of analysis.findings) {
    if (!map.has(finding.clauseId)) map.set(finding.clauseId, []);
    map.get(finding.clauseId).push(finding);
  }
  return map;
}

function renderRadar(analysis) {
  clear(els.radarChart);
  const width = 320;
  const height = 278;
  const cx = width / 2;
  const cy = 132;
  const radius = 82;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('focusable', 'false');

  const title = document.createElementNS(SVG_NS, 'title');
  title.textContent = `Risk radar. Risk score ${analysis.riskScore} out of 100.`;
  svg.appendChild(title);

  const pointFor = (index, scale = 1) => {
    const angle = -Math.PI / 2 + (Math.PI * 2 * index) / CATEGORY_ORDER.length;
    return [cx + Math.cos(angle) * radius * scale, cy + Math.sin(angle) * radius * scale];
  };

  for (const ring of [0.33, 0.66, 1]) {
    const polygon = document.createElementNS(SVG_NS, 'polygon');
    polygon.setAttribute('class', 'radar-grid');
    polygon.setAttribute('points', CATEGORY_ORDER.map((_, index) => pointFor(index, ring).map((value) => value.toFixed(2)).join(',')).join(' '));
    svg.appendChild(polygon);
  }

  CATEGORY_ORDER.forEach((category, index) => {
    const [x, y] = pointFor(index);
    const axis = document.createElementNS(SVG_NS, 'line');
    axis.setAttribute('class', 'radar-axis');
    axis.setAttribute('x1', cx);
    axis.setAttribute('y1', cy);
    axis.setAttribute('x2', x.toFixed(2));
    axis.setAttribute('y2', y.toFixed(2));
    svg.appendChild(axis);

    const [lx, ly] = pointFor(index, 1.22);
    const label = document.createElementNS(SVG_NS, 'text');
    label.setAttribute('class', 'radar-label');
    label.setAttribute('x', lx.toFixed(2));
    label.setAttribute('y', (ly + 4).toFixed(2));
    label.textContent = shortCategoryLabels[category];
    svg.appendChild(label);
  });

  const weights = CATEGORY_ORDER.map((category) => analysis.categoryBreakdown[category].weight);
  const maxWeight = Math.max(30, ...weights);
  const values = weights.map((weight) => Math.max(0.05, Math.min(1, weight / maxWeight)));
  const shape = document.createElementNS(SVG_NS, 'polygon');
  shape.setAttribute('class', 'radar-shape');
  shape.setAttribute('points', values.map((value, index) => pointFor(index, value).map((coordinate) => coordinate.toFixed(2)).join(',')).join(' '));
  svg.appendChild(shape);

  values.forEach((value, index) => {
    const [x, y] = pointFor(index, value);
    const point = document.createElementNS(SVG_NS, 'circle');
    point.setAttribute('class', 'radar-point');
    point.setAttribute('cx', x.toFixed(2));
    point.setAttribute('cy', y.toFixed(2));
    point.setAttribute('r', 4.2);
    svg.appendChild(point);
  });

  els.radarChart.appendChild(svg);
}

function renderSeverityBars(analysis) {
  clear(els.severityBars);
  const max = Math.max(1, ...SEVERITY_ORDER.map((severity) => analysis.severityBreakdown[severity]));
  for (const severity of SEVERITY_ORDER) {
    const count = analysis.severityBreakdown[severity];
    const row = el('div', 'severity-row');
    row.append(el('span', 'severity-name', severity));
    const track = el('div', 'severity-track');
    track.setAttribute('aria-hidden', 'true');
    const fill = el('span', 'severity-fill');
    fill.dataset.severity = severity;
    fill.style.width = `${Math.max(count ? 7 : 0, (count / max) * 100)}%`;
    track.appendChild(fill);
    row.append(track, el('span', 'severity-count', String(count)));
    els.severityBars.appendChild(row);
  }
}

function renderFilters(analysis) {
  clear(els.filterChips);
  const entries = [
    ['all', `All ${analysis.findings.length}`],
    ...CATEGORY_ORDER.map((category) => [category, `${CATEGORIES[category]} ${analysis.categoryBreakdown[category].count}`])
  ];
  for (const [id, label] of entries) {
    const button = el('button', 'filter-chip', label);
    button.type = 'button';
    button.dataset.categoryFilter = id;
    button.setAttribute('aria-pressed', String(state.activeFilter === id));
    button.addEventListener('click', () => {
      state.activeFilter = id;
      renderFilters(analysis);
      renderFindings(analysis);
      renderInspector(analysis);
    });
    els.filterChips.appendChild(button);
  }
}

function renderFindings(analysis) {
  clear(els.findingsList);
  const findings = filteredFindings(analysis);
  if (!findings.length) {
    els.findingsList.appendChild(el('p', 'no-results', 'No findings match this filter.'));
    return;
  }
  for (const finding of findings) {
    const card = el('button', 'finding-card');
    card.type = 'button';
    card.dataset.severity = finding.severity;
    card.setAttribute('aria-current', String(state.selectedFindingId === finding.id));
    const meta = el('span', 'finding-meta');
    meta.append(
      pill(finding.severity, `severity-${finding.severity}`),
      pill(finding.categoryLabel, 'category'),
      pill(`Clause ${finding.clauseNumber}`, 'neutral')
    );
    card.append(meta, el('strong', '', finding.title), el('span', 'finding-summary', finding.explanation));
    card.addEventListener('click', () => {
      state.selectedFindingId = finding.id;
      state.selectedClauseId = null;
      renderFindings(analysis);
      renderClauses(analysis);
      renderInspector(analysis);
    });
    els.findingsList.appendChild(card);
  }
}

function renderClauses(analysis) {
  clear(els.clauseList);
  const byClause = findingsByClause(analysis);
  for (const clause of analysis.clauses) {
    const card = el('button', 'clause-card');
    card.type = 'button';
    card.dataset.role = clause.role;
    card.setAttribute('aria-current', String(state.selectedClauseId === clause.id));
    card.appendChild(el('span', 'clause-number', clause.role === 'heading' ? '#' : clause.number));
    const body = el('span', 'clause-body');
    const meta = el('span', 'clause-meta');
    if (clause.section) meta.appendChild(pill(clause.section, 'neutral'));
    const clauseFindings = byClause.get(clause.id) || [];
    card.dataset.hasFindings = String(clauseFindings.length > 0);
    if (clauseFindings.length) meta.appendChild(pill(`${clauseFindings.length} ${clauseFindings.length === 1 ? 'finding' : 'findings'}`, 'category'));
    body.appendChild(meta);
    body.appendChild(el('span', 'clause-text', clause.text));
    if (clauseFindings.length) {
      const chips = el('span', 'clause-findings');
      for (const finding of clauseFindings.slice(0, 3)) chips.appendChild(pill(finding.severity, `severity-${finding.severity}`));
      body.appendChild(chips);
    }
    card.appendChild(body);
    card.addEventListener('click', () => {
      state.selectedClauseId = clause.id;
      state.selectedFindingId = null;
      renderFindings(analysis);
      renderClauses(analysis);
      renderInspector(analysis);
    });
    els.clauseList.appendChild(card);
  }
}

function appendInspectorSection(container, title, content, options = {}) {
  const section = el('section', 'inspector-section');
  section.appendChild(el('h4', '', title));
  if (options.excerpt) {
    section.appendChild(el('p', 'inspector-excerpt', content));
  } else {
    section.appendChild(el('p', '', content));
  }
  container.appendChild(section);
}

function renderInspector(analysis) {
  clear(els.inspectorBody);
  const selectedFinding = analysis.findings.find((finding) => finding.id === state.selectedFindingId);
  const selectedClause = analysis.clauses.find((clause) => clause.id === state.selectedClauseId);

  if (!selectedFinding && !selectedClause) {
    els.inspectorBody.appendChild(el('p', 'inspector-empty', 'Select a risk card or numbered clause to inspect the evidence.'));
    return;
  }

  if (selectedFinding) {
    const meta = el('div', 'inspector-meta');
    meta.append(
      pill(selectedFinding.severity, `severity-${selectedFinding.severity}`),
      pill(selectedFinding.categoryLabel, 'category'),
      pill(`Clause ${selectedFinding.clauseNumber}`, 'neutral')
    );
    els.inspectorBody.appendChild(meta);
    els.inspectorBody.appendChild(el('h3', 'inspector-title', selectedFinding.title));
    appendInspectorSection(els.inspectorBody, 'Evidence', selectedFinding.excerpt, { excerpt: true });
    appendInspectorSection(els.inspectorBody, 'What it means', selectedFinding.explanation);
    appendInspectorSection(els.inspectorBody, 'Next step', selectedFinding.recommendation);
    return;
  }

  const clauseFindings = analysis.findings.filter((finding) => finding.clauseId === selectedClause.id);
  const meta = el('div', 'inspector-meta');
  meta.append(pill(selectedClause.role === 'heading' ? 'Section' : `Clause ${selectedClause.number}`, 'neutral'));
  if (selectedClause.section) meta.append(pill(selectedClause.section, 'category'));
  els.inspectorBody.appendChild(meta);
  els.inspectorBody.appendChild(el('h3', 'inspector-title', selectedClause.role === 'heading' ? 'Section heading' : 'Clause text'));
  appendInspectorSection(els.inspectorBody, 'Text', selectedClause.text, { excerpt: true });
  const related = el('section', 'inspector-section');
  related.appendChild(el('h4', '', 'Linked findings'));
  if (!clauseFindings.length) {
    related.appendChild(el('p', '', 'No tracked risk pattern was detected in this clause.'));
  } else {
    for (const finding of clauseFindings) {
      const button = el('button', 'secondary-button inspector-related-button', finding.title);
      button.type = 'button';
      button.addEventListener('click', () => {
        state.selectedFindingId = finding.id;
        state.selectedClauseId = null;
        renderFindings(analysis);
        renderClauses(analysis);
        renderInspector(analysis);
      });
      related.appendChild(button);
    }
  }
  els.inspectorBody.appendChild(related);
}

function renderAudit(analysis) {
  els.emptyState.hidden = true;
  els.auditResults.hidden = false;
  els.verdictText.textContent = analysis.eligibility.verdict;
  els.verdictReason.textContent = analysis.eligibility.reasons[0] || 'Review the eligibility clauses manually.';
  els.verdictPanel.dataset.tone = verdictTone(analysis.eligibility.verdict);
  els.riskScore.textContent = String(analysis.riskScore);
  els.riskBand.textContent = analysis.riskBand;
  els.riskBand.dataset.band = analysis.riskBand;
  els.scoreMeterFill.style.width = `${analysis.riskScore}%`;
  renderRadar(analysis);
  renderSeverityBars(analysis);
  renderFilters(analysis);
  renderFindings(analysis);
  renderClauses(analysis);
  renderInspector(analysis);
}

function runAudit() {
  updateWordCount();
  const text = els.documentInput.value;
  if (!text.trim()) {
    state.analysis = null;
    state.selectedFindingId = null;
    state.selectedClauseId = null;
    els.emptyState.hidden = false;
    els.auditResults.hidden = true;
    announce('Audit cleared.');
    return;
  }
  state.analysis = analyzeText(text, { presetId: state.presetId });
  state.selectedFindingId = null;
  state.selectedClauseId = null;
  renderAudit(state.analysis);
  announce(`Analysis updated with ${state.analysis.findings.length} findings and risk score ${state.analysis.riskScore}.`);
}

function diffMetric(label, value) {
  const tile = el('div', 'diff-metric');
  tile.append(el('span', '', label), el('strong', '', value));
  return tile;
}

function renderDiffSummary(diff) {
  clear(els.diffSummary);
  const delta = diff.summary.scoreDelta;
  els.diffSummary.append(
    diffMetric('Added clauses', String(diff.summary.addedClauses)),
    diffMetric('Removed clauses', String(diff.summary.removedClauses)),
    diffMetric('Modified clauses', String(diff.summary.modifiedClauses)),
    diffMetric('Score movement', `${delta > 0 ? '+' : ''}${delta}`)
  );
}

function renderRiskDeltaList(title, findings, emptyText) {
  const box = el('section', 'risk-delta-list');
  box.appendChild(el('h3', '', title));
  if (!findings.length) {
    box.appendChild(el('p', 'no-results', emptyText));
    return box;
  }
  const list = el('ul');
  for (const finding of findings) {
    const item = el('li');
    const meta = el('span', 'finding-meta');
    meta.append(pill(finding.severity, `severity-${finding.severity}`), pill(finding.categoryLabel, 'category'), pill(`Clause ${finding.clauseNumber}`, 'neutral'));
    item.append(meta, el('strong', '', finding.title));
    list.appendChild(item);
  }
  box.appendChild(list);
  return box;
}

function renderRiskDelta(diff) {
  clear(els.riskDeltaGrid);
  els.riskDeltaGrid.append(
    renderRiskDeltaList('Added risk', diff.risk.added, 'No new tracked risk findings.'),
    renderRiskDeltaList('Removed risk', diff.risk.removed, 'No tracked risk findings were removed.')
  );
}

function ruleTitleLookup(diff) {
  const map = new Map();
  for (const finding of [...diff.before.findings, ...diff.after.findings]) {
    if (!map.has(finding.ruleId)) map.set(finding.ruleId, finding.title);
  }
  return map;
}

function renderDiffCell(clause, side, type, riskRuleIds, titles) {
  if (!clause) return el('div', 'diff-cell empty', 'No matching clause');
  const cell = el('div', `diff-cell ${side}`);
  const header = el('div', 'diff-cell-header');
  header.append(pill(type, type === 'removed' ? 'severity-critical' : type === 'added' ? 'severity-low' : type === 'modified' ? 'severity-medium' : 'neutral'));
  header.append(pill(clause.role === 'heading' ? 'Section' : `Clause ${clause.number}`, 'neutral'));
  if (clause.section) header.append(pill(clause.section, 'category'));
  cell.appendChild(header);
  cell.appendChild(el('p', '', clause.text));
  if (riskRuleIds.length) {
    const chips = el('div', 'diff-rule-chips');
    for (const ruleId of riskRuleIds) chips.appendChild(pill(titles.get(ruleId) || ruleId, 'category'));
    cell.appendChild(chips);
  }
  return cell;
}

function renderDiffRows(diff) {
  clear(els.diffList);
  const titles = ruleTitleLookup(diff);
  for (const row of diff.rows) {
    const wrapper = el('article', 'diff-row');
    wrapper.dataset.type = row.type;
    wrapper.append(
      renderDiffCell(row.oldClause, 'before', row.type, row.oldRiskRuleIds, titles),
      renderDiffCell(row.newClause, 'after', row.type, row.newRiskRuleIds, titles)
    );
    els.diffList.appendChild(wrapper);
  }
}

function renderDiff(diff) {
  els.diffEmptyState.hidden = true;
  els.diffResults.hidden = false;
  renderDiffSummary(diff);
  renderRiskDelta(diff);
  renderDiffRows(diff);
}

function runDiff() {
  updateWordCount();
  const before = els.beforeInput.value;
  const after = els.afterInput.value;
  if (!before.trim() || !after.trim()) {
    state.diff = null;
    els.diffEmptyState.hidden = false;
    els.diffResults.hidden = true;
    announce('Both versions are needed for comparison.');
    return;
  }
  state.diff = diffDocuments(before, after);
  renderDiff(state.diff);
  announce(`Comparison updated with ${state.diff.summary.addedClauses} added clauses, ${state.diff.summary.removedClauses} removed clauses, and ${state.diff.summary.modifiedClauses} modified clauses.`);
}

function setMode(mode) {
  state.mode = mode;
  const audit = mode === 'audit';
  els.auditTab.setAttribute('aria-selected', String(audit));
  els.compareTab.setAttribute('aria-selected', String(!audit));
  els.auditTab.tabIndex = audit ? 0 : -1;
  els.compareTab.tabIndex = audit ? -1 : 0;
  els.auditPanel.hidden = !audit;
  els.comparePanel.hidden = audit;
  els.auditInputBlock.hidden = !audit;
  els.compareInputs.hidden = audit;
  els.presetBlock.hidden = !audit;
  els.analyzeButton.textContent = audit ? 'Run audit' : 'Compare versions';
  if (!audit) {
    seedCompareInputs();
    runDiff();
  } else {
    runAudit();
  }
  updateWordCount();
}

function exportJson() {
  if (!state.analysis) return;
  const filename = `policylens-audit-${state.analysis.presetId || 'document'}.json`;
  downloadFile(filename, `${JSON.stringify(state.analysis, null, 2)}\n`, 'application/json;charset=utf-8');
  announce('JSON audit exported.');
}

function exportMarkdown() {
  if (!state.analysis) return;
  const filename = `policylens-audit-${state.analysis.presetId || 'document'}.md`;
  downloadFile(filename, createMarkdownReport(state.analysis), 'text/markdown;charset=utf-8');
  announce('Markdown audit report exported.');
}

function initializeEvents() {
  const auditInputDebounced = debounce(runAudit);
  const diffDebounced = debounce(runDiff);

  els.themeToggle.addEventListener('click', () => {
    setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  });

  els.auditTab.addEventListener('click', () => setMode('audit'));
  els.compareTab.addEventListener('click', () => setMode('compare'));
  for (const tab of [els.auditTab, els.compareTab]) {
    tab.addEventListener('keydown', (event) => {
      let next = null;
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') next = tab === els.auditTab ? els.compareTab : els.auditTab;
      if (event.key === 'Home') next = els.auditTab;
      if (event.key === 'End') next = els.compareTab;
      if (!next) return;
      event.preventDefault();
      next.focus();
      next.click();
    });
  }

  els.documentInput.addEventListener('input', () => {
    state.presetId = null;
    for (const button of els.presetGrid.querySelectorAll('.preset-button')) {
      button.setAttribute('aria-pressed', 'false');
    }
    updateWordCount();
    auditInputDebounced();
  });
  els.beforeInput.addEventListener('input', () => {
    updateWordCount();
    diffDebounced();
  });
  els.afterInput.addEventListener('input', () => {
    updateWordCount();
    diffDebounced();
  });

  els.loadComparePresets.addEventListener('click', () => {
    const before = getPreset(els.beforePreset.value);
    const after = getPreset(els.afterPreset.value);
    if (before) els.beforeInput.value = before.text;
    if (after) els.afterInput.value = after.text;
    state.compareSeeded = true;
    runDiff();
  });

  els.analyzeButton.addEventListener('click', () => {
    if (state.mode === 'audit') runAudit();
    else runDiff();
  });

  els.sampleButton.addEventListener('click', () => {
    if (state.mode === 'audit') {
      els.documentInput.value = getPreset('student-hackathon').text;
      state.presetId = 'student-hackathon';
      for (const button of els.presetGrid.querySelectorAll('.preset-button')) {
        button.setAttribute('aria-pressed', String(button.dataset.presetId === 'student-hackathon'));
      }
      runAudit();
    } else {
      seedCompareInputs(true);
      runDiff();
    }
  });

  els.clearButton.addEventListener('click', () => {
    if (state.mode === 'audit') {
      els.documentInput.value = '';
      runAudit();
      els.documentInput.focus();
    } else {
      els.beforeInput.value = '';
      els.afterInput.value = '';
      state.compareSeeded = false;
      runDiff();
      els.beforeInput.focus();
    }
  });

  els.exportJson.addEventListener('click', exportJson);
  els.exportMarkdown.addEventListener('click', exportMarkdown);

  document.addEventListener('keydown', (event) => {
    const editing = /^(TEXTAREA|INPUT|SELECT)$/.test(document.activeElement?.tagName || '');
    if (event.key === '/' && !editing) {
      event.preventDefault();
      (state.mode === 'audit' ? els.documentInput : els.beforeInput).focus();
    }
    if ((event.key === 'd' || event.key === 'D') && !editing) {
      els.themeToggle.click();
    }
  });
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (!/^https?:$/.test(window.location.protocol)) return;
  navigator.serviceWorker.register('./sw.js').catch(() => {
    // The app remains fully usable if offline caching is unavailable.
  });
}

function applyUrlState() {
  const params = new URLSearchParams(window.location.search);
  const theme = params.get('theme');
  if (theme === 'dark' || theme === 'light') setTheme(theme, false);
  if (params.get('mode') === 'compare') setMode('compare');
}

function initialize() {
  initializeTheme();
  initializePresets();
  initializeEvents();
  els.documentInput.value = getPreset('student-hackathon').text;
  updateWordCount();
  runAudit();
  applyUrlState();
  registerServiceWorker();
}

initialize();
