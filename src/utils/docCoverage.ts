import { formatDocZone, linesText, mapLines, zoneLines } from '@shared/testDocTargets';
import { TEST_RUN_META, type DocCoverageDTO, type TestRunStatus } from '@shared/testing';
import { t } from '@/i18n';
import { renderedBlocks } from '@/utils/citedPreview';

/**
 * Vue couverture d'une note : chaque zone couverte par une procédure de test (lignes, chapitre, balise) se retrouve dans
 * le texte affiché — la dernière version ou une version de l'historique. Une zone visée sur une autre version suit le
 * texte : un chapitre ou une balise par son nom, des lignes par la comparaison des deux versions (« modifié depuis »
 * quand le passage a changé). Les blocs couverts sont marqués, et les procédures s'affichent dans la marge.
 */

export interface CoverageProcedure {
  id: number;
  title: string;
  /** Étiquette visée (`v1`), ou `null` pour la dernière version. */
  tag: string | null;
  /** Dernier passage de la procédure. */
  run: TestRunStatus | null;
  /** Le passage couvert a changé depuis la version visée. */
  changed: boolean;
}

export interface CoverageZone {
  from: number;
  to: number;
  label: string;
  procedures: CoverageProcedure[];
}

export interface CoverageResult {
  /** Procédures qui couvrent toute la note. */
  whole: CoverageProcedure[];
  zones: CoverageZone[];
  /** Zones introuvables dans le texte affiché. */
  missing: Array<{ procedure: string; zone: string; tag: string | null }>;
  /** Part des lignes non vides couvertes (0 à 100). */
  percent: number;
  procedures: number;
}

/** Texte d'une version de la note (`null` : la dernière), ou `null` s'il n'est pas lisible. */
export type VersionText = (versionId: number | null) => Promise<string | null>;

export async function resolveCoverage(list: readonly DocCoverageDTO[], shown: { text: string; versionId: number | null }, versionText: VersionText): Promise<CoverageResult> {
  const whole: CoverageProcedure[] = [];
  const zones = new Map<string, CoverageZone>();
  const missing: CoverageResult['missing'] = [];
  for (const procedure of list) {
    for (const requirement of procedure.requirements) {
      const base = { id: procedure.id, title: procedure.title, tag: requirement.tag, run: procedure.lastRun?.status ?? null };
      if (!requirement.zones.length) {
        whole.push({ ...base, changed: false });
        continue;
      }
      const source = requirement.versionId === shown.versionId ? shown.text : await versionText(requirement.versionId);
      for (const zone of requirement.zones) {
        const inSource = source === null ? null : zoneLines(source, zone);
        // Un chapitre ou une balise se retrouve par son nom ; des lignes, par la comparaison des deux versions.
        const range = zone.kind === 'lines' ? (source !== null && inSource ? mapLines(source, shown.text, inSource) : null) : zoneLines(shown.text, zone);
        if (!range) {
          missing.push({ procedure: procedure.title, zone: formatDocZone(zone), tag: requirement.tag });
          continue;
        }
        const changed = source !== null && source !== shown.text && inSource !== null && linesText(source, inSource) !== linesText(shown.text, range);
        const key = `${range.from}-${range.to}`;
        const entry = zones.get(key) ?? { ...range, label: formatDocZone(zone), procedures: [] };
        if (!entry.procedures.some((other) => other.id === procedure.id && other.tag === requirement.tag)) entry.procedures.push({ ...base, changed });
        zones.set(key, entry);
      }
    }
  }
  const lines = shown.text.split('\n');
  const filled = lines.map((line) => line.trim() !== '');
  const total = filled.filter(Boolean).length;
  let covered = 0;
  if (whole.length) covered = total;
  else {
    const marked = new Set<number>();
    for (const zone of zones.values()) for (let line = zone.from; line <= zone.to; line += 1) if (filled[line - 1]) marked.add(line);
    covered = marked.size;
  }
  return {
    whole,
    zones: [...zones.values()].sort((a, b) => a.from - b.from || a.to - b.to),
    missing,
    percent: total ? Math.round((covered / total) * 100) : 0,
    procedures: list.length,
  };
}

/** Couleur d'un ensemble de procédures : la pire de leurs derniers passages (gris s'il n'y en a pas). */
export function coverageColor(procedures: readonly CoverageProcedure[]): string {
  const order: TestRunStatus[] = ['failed', 'blocked', 'running', 'todo', 'passed'];
  const worst = order.find((status) => procedures.some((procedure) => procedure.run === status));
  return worst ? TEST_RUN_META[worst].color : '#94a3b8';
}

const CLASSES = ['md-covered'];

/** Retire ce que `markCoverage` a posé. */
export function clearCoverage(root: HTMLElement | null, layer: HTMLElement | null): void {
  for (const element of root?.querySelectorAll<HTMLElement>('.md-covered') ?? []) {
    element.classList.remove(...CLASSES);
    element.style.removeProperty('--covered');
  }
  layer?.remove();
}

const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/**
 * Marque les blocs couverts du rendu (`root`, le Markdown rendu) et pose dans `pane` (le conteneur qui défile) une couche
 * avec les procédures de chaque zone, à hauteur de son premier bloc, dans la marge de droite quand il y a la place.
 */
export function markCoverage(root: HTMLElement, pane: HTMLElement, text: string, obsidian: boolean, zones: readonly CoverageZone[]): HTMLElement | null {
  clearCoverage(root, pane.querySelector<HTMLElement>(':scope > .coverage-layer'));
  const blocks = renderedBlocks(root, text, obsidian);
  if (!blocks) return null;
  const layer = document.createElement('div');
  layer.className = 'coverage-layer';
  pane.append(layer);
  const paneBox = pane.getBoundingClientRect();
  const readingBox = (root.closest('.doc-preview') ?? root).getBoundingClientRect();
  const room = paneBox.right - readingBox.right;
  let lastBottom = -Infinity;
  for (const zone of zones) {
    const covered = blocks.filter((block) => block.first <= zone.to && block.last >= zone.from);
    if (!covered.length) continue;
    const color = coverageColor(zone.procedures);
    for (const block of covered) {
      block.element.classList.add('md-covered');
      // Un bloc couvert par plusieurs zones garde la couleur la plus inquiétante.
      const current = block.element.style.getPropertyValue('--covered');
      if (!current || zone.procedures.some((procedure) => procedure.run === 'failed')) block.element.style.setProperty('--covered', color);
    }
    const first = covered[0]!.element.getBoundingClientRect();
    const tag = document.createElement('div');
    tag.className = `coverage-tag${room >= 200 ? ' in-margin' : ''}`;
    // Les étiquettes de zones voisines ne se chevauchent pas : la suivante descend sous la précédente.
    const top = Math.max(first.top - paneBox.top + pane.scrollTop, lastBottom + 4);
    tag.style.top = `${top}px`;
    if (room >= 200) tag.style.left = `${readingBox.right - paneBox.left + 14}px`;
    tag.innerHTML = [
      `<span class="coverage-zone">${escapeHtml(zone.label)}</span>`,
      ...zone.procedures.map((procedure) => {
        const run = procedure.run ? TEST_RUN_META[procedure.run] : null;
        const title = `${procedure.title}${procedure.tag ? ` · ${procedure.tag}` : ' · latest'}${run ? ` · ${t(run.label)}` : ` · ${t('Jamais passée')}`}${procedure.changed ? ` · ${t('Passage modifié depuis cette version')}` : ''}`;
        return `<a class="coverage-procedure" href="/tests/p/${procedure.id}" data-test-id="${procedure.id}" title="${escapeHtml(title)}"><i class="${run ? run.icon : 'pi pi-circle'}" style="color:${run ? run.color : '#94a3b8'}"></i><span>${escapeHtml(procedure.title)}</span>${procedure.tag ? `<small>${escapeHtml(procedure.tag)}</small>` : ''}${procedure.changed ? '<i class="pi pi-exclamation-triangle changed"></i>' : ''}</a>`;
      }),
    ].join('');
    layer.append(tag);
    lastBottom = top + tag.getBoundingClientRect().height;
  }
  return layer;
}
