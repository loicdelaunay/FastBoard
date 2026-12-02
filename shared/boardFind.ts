import { isPlaced, type BoardElement, type RichLine } from './boards.ts';

/**
 * Chercher et remplacer dans un tableau blanc (Ctrl F, Ctrl H) : les textes des formes, post-it, nœuds, textes libres,
 * maquettes, titres de sections et de graphiques, libellés des liens et cellules des tableaux. Un remplacement réécrit
 * aussi le texte mis en forme d'un diagramme importé quand il le peut (sinon le texte reprend la mise en forme du tableau).
 */

export interface FindOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
}

/** Un texte cherchable d'un élément. `editable` : on peut le remplacer (élément non verrouillé, texte modifiable). */
export interface FindField {
  id: string;
  key: 'text' | 'title' | 'label' | 'cell' | 'name';
  row?: number;
  col?: number;
  value: string;
  editable: boolean;
}

export interface FindMatch {
  /** Rang du champ dans la liste des champs. */
  field: number;
  /** Rang de l'occurrence dans son champ. */
  nth: number;
  start: number;
  length: number;
}

/** Les textes du tableau, dans l'ordre de lecture (de haut en bas, puis de gauche à droite ; les liens à la fin). */
export function findFields(elements: readonly BoardElement[]): FindField[] {
  const placed = elements.filter(isPlaced).sort((a, b) => a.y - b.y || a.x - b.x);
  const fields: FindField[] = [];
  for (const element of [...placed, ...elements.filter((element) => !isPlaced(element))]) {
    const editable = !element.locked;
    switch (element.type) {
      case 'shape':
      case 'text':
      case 'sticky':
      case 'mind':
      case 'mockup':
        fields.push({ id: element.id, key: 'text', value: element.text, editable });
        break;
      case 'frame':
      case 'chart':
        fields.push({ id: element.id, key: 'title', value: element.title, editable });
        break;
      case 'connector':
        fields.push({ id: element.id, key: 'label', value: element.label, editable });
        break;
      case 'table':
        element.rows.forEach((row, rowIndex) => row.forEach((cell, colIndex) => fields.push({ id: element.id, key: 'cell', row: rowIndex, col: colIndex, value: cell, editable })));
        break;
      case 'fast':
        fields.push({ id: element.id, key: 'label', value: element.label, editable: false });
        break;
      case 'image':
        fields.push({ id: element.id, key: 'name', value: element.name, editable: false });
        break;
    }
  }
  return fields.filter((field) => field.value);
}

/** Expression de la recherche (texte littéral), ou `null` si elle est vide. */
export function findPattern(query: string, options: FindOptions): RegExp | null {
  if (!query) return null;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(options.wholeWord ? `(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])` : escaped, `gu${options.caseSensitive ? '' : 'i'}`);
}

export function findMatches(fields: readonly FindField[], query: string, options: FindOptions): FindMatch[] {
  const pattern = findPattern(query, options);
  if (!pattern) return [];
  const matches: FindMatch[] = [];
  fields.forEach((field, index) => {
    let nth = 0;
    for (const found of field.value.matchAll(pattern)) {
      if (!found[0]) continue;
      matches.push({ field: index, nth: nth++, start: found.index!, length: found[0].length });
    }
  });
  return matches;
}

/** Remplace l'occurrence `nth` (ou toutes) dans un texte ; le remplacement est littéral (pas de `$1`). */
export function replaceIn(value: string, pattern: RegExp, replacement: string, nth: number | 'all'): { value: string; count: number } {
  let seen = 0;
  let count = 0;
  const next = value.replace(pattern, (found) => {
    const hit = nth === 'all' || seen === nth;
    seen += 1;
    if (!hit || !found) return found;
    count += 1;
    return replacement;
  });
  return { value: next, count };
}

/**
 * Modification d'un élément après un remplacement dans un de ses champs : le nouveau texte, et le texte mis en forme
 * d'un diagramme importé réécrit morceau par morceau quand chaque occurrence tient dans un seul morceau.
 */
export function replacementPatch(element: BoardElement, field: FindField, pattern: RegExp, replacement: string, nth: number | 'all'): Record<string, unknown> | null {
  const { value, count } = replaceIn(field.value, pattern, replacement, nth);
  if (!count) return null;
  if (field.key === 'cell' && element.type === 'table') {
    const rows = element.rows.map((row) => [...row]);
    rows[field.row!]![field.col!] = value;
    return { rows };
  }
  if (field.key !== 'text') return { [field.key]: value };
  const rich = element.look && 'rich' in element.look ? element.look.rich : undefined;
  if (!rich) return { text: value };
  // Même remplacement dans les morceaux : gardé seulement s'il touche exactement les mêmes occurrences.
  let seen = 0;
  let replaced = 0;
  const lines: RichLine[] = rich.map((line) => ({
    ...line,
    r: line.r.map((run) => ({
      ...run,
      t: run.t.replace(pattern, (found) => {
        const hit = nth === 'all' || seen === nth;
        seen += 1;
        if (!hit) return found;
        replaced += 1;
        return replacement;
      }),
    })),
  }));
  return replaced === count && seen === field.value.match(new RegExp(pattern.source, pattern.flags))?.length ? { text: value, look: { ...element.look, rich: lines } } : { text: value };
}
