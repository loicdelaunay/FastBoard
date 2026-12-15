/**
 * Exigences d'une procédure de test portées par un document : une note de la documentation, dans une version étiquetée
 * (ou sa dernière version, si l'espace de tests le permet), entière ou réduite à des zones. Elles s'écrivent
 * `nom:étiquette[:zones]`, les zones séparées par des virgules :
 *
 * - `spec:v1` : toute la note `spec`, version étiquetée `v1` ;
 * - `spec:v1:l10-15,l20` : lignes 10 à 15, et ligne 20 ;
 * - `spec:v1:#Installation`, `spec:v1:##Installation` : le chapitre de ce titre (de n'importe quel niveau, ou du
 *   niveau donné par le nombre de `#`), avec ses sous-chapitres ;
 * - `spec:v1:<EX-12>` : le contenu de la balise HTML qui porte `id="EX-12"` ;
 * - `spec:latest` : la dernière version de la note.
 */

import { diffParts } from './docDiff.ts';

export type TestDocZone = { kind: 'lines'; from: number; to: number } | { kind: 'heading'; level: number | null; title: string } | { kind: 'element'; id: string };

export interface TestDocRequirement {
  id: string;
  /** Note de la documentation. */
  nodeId: number;
  /** Version étiquetée de la note ; `null` : sa dernière version (`latest`). */
  versionId: number | null;
  /** Zones couvertes ; vide : toute la note. */
  zones: TestDocZone[];
}

export const TEST_DOC_LIMITS = { requirements: 100, zones: 20, titleMax: 200, lineMax: 1_000_000 } as const;

/** L'étiquette qui suit la dernière version d'une note. */
export const LATEST_TAG = 'latest';

const ELEMENT_ID = /^[A-Za-z][\w:.-]{0,99}$/;

/** Une zone écrite comme dans la cible : `l10-15`, `##Installation`, `<EX-12>`. */
export function formatDocZone(zone: TestDocZone): string {
  if (zone.kind === 'lines') return zone.from === zone.to ? `l${zone.from}` : `l${zone.from}-${zone.to}`;
  if (zone.kind === 'heading') return `${'#'.repeat(zone.level ?? 1)}${zone.title}`;
  return `<${zone.id}>`;
}

/** La cible entière : `spec:v1:l10-15,#Installation`. */
export function formatDocTarget(name: string, tag: string | null, zones: readonly TestDocZone[]): string {
  return `${name}:${tag ?? LATEST_TAG}${zones.length ? `:${zones.map(formatDocZone).join(',')}` : ''}`;
}

/** Lit une zone écrite à la main ; `null` si elle ne veut rien dire. */
export function parseDocZone(raw: string): TestDocZone | null {
  const text = raw.trim();
  const lines = /^[lL](\d{1,7})(?:\s*-\s*[lL]?(\d{1,7}))?$/.exec(text);
  if (lines) {
    const from = Number(lines[1]);
    const to = lines[2] ? Number(lines[2]) : from;
    if (from < 1 || to < 1) return null;
    return { kind: 'lines', from: Math.min(from, to), to: Math.max(from, to) };
  }
  const heading = /^(#{1,6})\s*(.+)$/.exec(text);
  if (heading) {
    const title = heading[2]!.trim().slice(0, TEST_DOC_LIMITS.titleMax);
    // Un seul `#` : le titre, quel que soit son niveau ; `##` et plus : ce niveau précis.
    return title ? { kind: 'heading', level: heading[1]!.length === 1 ? null : heading[1]!.length, title } : null;
  }
  const element = /^<\s*#?([^<>\s]+)\s*>$/.exec(text);
  if (element && ELEMENT_ID.test(element[1]!)) return { kind: 'element', id: element[1]! };
  return null;
}

/**
 * Lit une cible écrite à la main (`spec:v1:l10-15,#Installation`) : le nom du document, son étiquette (`latest` pour
 * la dernière version) et ses zones ; une erreur dit ce qui ne va pas.
 */
export function parseDocTarget(raw: string): { name: string; tag: string; zones: TestDocZone[] } | { error: 'format' } | { error: 'zone'; zone: string } {
  const text = raw.trim();
  const first = text.indexOf(':');
  if (first <= 0) return { error: 'format' };
  const name = text.slice(0, first).trim();
  const rest = text.slice(first + 1);
  const second = rest.indexOf(':');
  const tag = (second < 0 ? rest : rest.slice(0, second)).trim();
  if (!name || !tag) return { error: 'format' };
  const zones: TestDocZone[] = [];
  if (second >= 0) {
    for (const part of rest.slice(second + 1).split(',')) {
      if (!part.trim()) continue;
      const zone = parseDocZone(part);
      if (!zone) return { error: 'zone', zone: part.trim() };
      zones.push(zone);
    }
  }
  return { name, tag, zones: zones.slice(0, TEST_DOC_LIMITS.zones) };
}

export function sanitizeDocZone(raw: unknown): TestDocZone | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  const line = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= TEST_DOC_LIMITS.lineMax ? value : null);
  if (source.kind === 'lines') {
    const from = line(source.from);
    const to = line(source.to) ?? from;
    return from === null || to === null ? null : { kind: 'lines', from: Math.min(from, to), to: Math.max(from, to) };
  }
  if (source.kind === 'heading') {
    const title = typeof source.title === 'string' ? source.title.replace(/\s+/g, ' ').trim().slice(0, TEST_DOC_LIMITS.titleMax) : '';
    const level = typeof source.level === 'number' && Number.isInteger(source.level) && source.level >= 1 && source.level <= 6 ? source.level : null;
    return title ? { kind: 'heading', level, title } : null;
  }
  if (source.kind === 'element') return typeof source.id === 'string' && ELEMENT_ID.test(source.id) ? { kind: 'element', id: source.id } : null;
  return null;
}

/** Exigences de documents lisibles quoi qu'on leur donne (`idOf` : identifiant unique dans la procédure). */
export function sanitizeDocRequirements(raw: unknown, idOf: (value: unknown) => string): TestDocRequirement[] {
  const list: TestDocRequirement[] = [];
  for (const entry of (Array.isArray(raw) ? raw : []).slice(0, TEST_DOC_LIMITS.requirements)) {
    if (!entry || typeof entry !== 'object') continue;
    const source = entry as Record<string, unknown>;
    const nodeId = typeof source.nodeId === 'number' && Number.isInteger(source.nodeId) && source.nodeId > 0 ? source.nodeId : null;
    if (nodeId === null) continue;
    const versionId = typeof source.versionId === 'number' && Number.isInteger(source.versionId) && source.versionId > 0 ? source.versionId : null;
    const zones = (Array.isArray(source.zones) ? source.zones : [])
      .slice(0, TEST_DOC_LIMITS.zones)
      .map(sanitizeDocZone)
      .filter((zone): zone is TestDocZone => zone !== null);
    list.push({ id: idOf(source.id), nodeId, versionId, zones });
  }
  return list;
}

/** Deux exigences identiques (même note, même version, mêmes zones). */
export const sameDocRequirement = (a: TestDocRequirement, b: TestDocRequirement): boolean =>
  a.nodeId === b.nodeId && a.versionId === b.versionId && JSON.stringify(a.zones) === JSON.stringify(b.zones);

/** Lignes d'un texte prises par un bloc de code (``` ou ~~~) : les titres et balises qui y sont ne comptent pas. */
function codeLines(lines: readonly string[]): Set<number> {
  const inside = new Set<number>();
  let fence: string | null = null;
  lines.forEach((line, index) => {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      inside.add(index);
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
    } else if (marker) {
      fence = marker;
      inside.add(index);
    }
  });
  return inside;
}

const foldTitle = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+#+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/**
 * Lignes (numérotées à partir de 1) que couvre une zone dans un texte, ou `null` si elle n'y est pas : un chapitre va
 * de son titre au titre suivant de même niveau ou plus haut ; une balise, de sa ligne d'ouverture à sa fermeture.
 */
export function zoneLines(content: string, zone: TestDocZone): { from: number; to: number } | null {
  const lines = content.split('\n');
  if (zone.kind === 'lines') {
    if (zone.from > lines.length) return null;
    return { from: zone.from, to: Math.min(zone.to, lines.length) };
  }
  const code = codeLines(lines);
  if (zone.kind === 'heading') {
    const wanted = foldTitle(zone.title);
    const headings = lines.map((line, index) => {
      if (code.has(index)) return null;
      const match = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line);
      return match ? { index, level: match[1]!.length, title: foldTitle(match[2]!) } : null;
    });
    const start = headings.find((entry) => entry && entry.title === wanted && (zone.level === null || entry.level === zone.level));
    if (!start) return null;
    const next = headings.find((entry) => entry && entry.index > start.index && entry.level <= start.level);
    let end = next ? next.index - 1 : lines.length - 1;
    while (end > start.index && !lines[end]!.trim()) end -= 1;
    return { from: start.index + 1, to: end + 1 };
  }
  const escaped = zone.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const opening = new RegExp(`<([A-Za-z][\\w-]*)\\b[^>]*\\sid\\s*=\\s*["']${escaped}["'][^>]*?(/?)>`);
  for (let index = 0; index < lines.length; index += 1) {
    if (code.has(index)) continue;
    const match = opening.exec(lines[index]!);
    if (!match) continue;
    const tag = match[1]!.toLowerCase();
    if (match[2] === '/') return { from: index + 1, to: index + 1 };
    // La fermeture qui lui répond : les balises de même nom ouvertes entre-temps se ferment d'abord.
    const any = new RegExp(`<(/?)${tag}\\b[^>]*?(/?)>`, 'gi');
    let depth = 0;
    for (let cursor = index; cursor < lines.length; cursor += 1) {
      const line = cursor === index ? lines[cursor]!.slice(match.index) : lines[cursor]!;
      for (const found of line.matchAll(any)) {
        if (found[2] === '/') continue;
        depth += found[1] ? -1 : 1;
        if (depth === 0) return { from: index + 1, to: cursor + 1 };
      }
    }
    return { from: index + 1, to: index + 1 };
  }
  return null;
}

/** Lignes `from` à `to` (à partir de 1) d'un texte. */
export const linesText = (content: string, range: { from: number; to: number }): string => content.split('\n').slice(range.from - 1, range.to).join('\n');

/**
 * Reporte des lignes d'une version d'un texte (`source`) sur une autre (`target`) : les lignes restées identiques suivent
 * leur déplacement, celles qui ont changé prennent la place de leur remplaçante ; `null` si toutes ont disparu.
 */
export function mapLines(source: string, target: string, range: { from: number; to: number }): { from: number; to: number } | null {
  if (source === target) return range;
  const parts = diffParts(source, target);
  const mapLine = (line: number): number | null => {
    for (const part of parts) {
      if (part.type === 'same') {
        if (line >= part.leftStart && line < part.leftStart + part.lines.length) return part.rightStart + (line - part.leftStart);
      } else {
        const { hunk } = part;
        if (line >= hunk.leftStart && line < hunk.leftStart + hunk.left.length) return hunk.right.length ? hunk.rightStart + Math.min(line - hunk.leftStart, hunk.right.length - 1) : null;
      }
    }
    return null;
  };
  let from: number | null = null;
  let to: number | null = null;
  for (let line = range.from - 1; line <= range.to - 1; line += 1) {
    const mapped = mapLine(line);
    if (mapped === null) continue;
    from = from === null ? mapped : Math.min(from, mapped);
    to = to === null ? mapped : Math.max(to, mapped);
  }
  return from === null || to === null ? null : { from: from + 1, to: to + 1 };
}
