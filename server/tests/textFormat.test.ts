import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { exportD2 } from '../../shared/boardD2.ts';
import { boardPreviewSvg } from '../../shared/boardPreview.ts';
import { planTemplateMerge } from '../../shared/boardTemplateMerge.ts';
import {
  CLEAR_FORMAT,
  effectiveFormat,
  formatAfterPatch,
  formatPatch,
  stepFormatSize,
  toggleFormat,
  type BoardElement,
  type MindElement,
  type ShapeElement,
  type StickyElement,
  type TextElement,
} from '../../shared/boards.ts';
import { sanitizeElement } from '../boards/elements.ts';

const shape = (id: string, extra: Partial<ShapeElement> = {}): ShapeElement => ({ id, type: 'shape', z: 1, x: 0, y: 0, w: 160, h: 80, shape: 'rect', text: 'Bonjour', color: 'default', fill: 'solid', size: 'm', ...extra });
const text = (id: string, extra: Partial<TextElement> = {}): TextElement => ({ id, type: 'text', z: 1, x: 0, y: 0, w: 200, h: 32, text: 'Titre', color: 'default', size: 'm', align: 'left', ...extra });
const sticky = (id: string, extra: Partial<StickyElement> = {}): StickyElement => ({ id, type: 'sticky', z: 1, x: 0, y: 0, w: 160, h: 160, text: 'Idée', color: 'yellow', votes: [], ...extra });
const mind = (id: string, extra: Partial<MindElement> = {}): MindElement => ({ id, type: 'mind', z: 1, x: 0, y: 0, w: 140, h: 48, text: 'Racine', color: 'blue', parent: null, direction: 'right', ...extra });
/** L'élément après un correctif (les valeurs `undefined` retirent le réglage, comme dans l'éditeur). */
const apply = <T extends BoardElement>(element: T, patch: Record<string, unknown>): T => {
  const next: Record<string, unknown> = { ...element, ...patch };
  for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
  return next as T;
};

describe('mise en forme du texte (barre « A »)', () => {
  it('pose et retire gras, couleur, taille, police et alignement', () => {
    let element = shape('a');
    element = apply(element, formatPatch(element, { bold: true, color: 'red', size: 32, font: 'serif', align: 'left' }));
    assert.deepEqual(element.format, { bold: true, color: 'red', size: 32, font: 'serif', align: 'left' });
    assert.deepEqual(effectiveFormat(element), { bold: true, italic: false, underline: false, strike: false, color: 'red', size: 32, font: 'serif', align: 'left' });
    element = apply(element, formatPatch(element, toggleFormat([element], 'bold')));
    assert.equal(element.format?.bold, undefined, 'la bascule retire le gras');
    element = apply(element, formatPatch(element, CLEAR_FORMAT));
    assert.deepEqual(element.format, { align: 'left' }, 'effacer garde l’alignement');
    element = apply(element, formatPatch(element, { align: null }));
    assert.equal('format' in element, false, 'plus rien : le champ disparaît');
  });

  it('aligne un élément texte par son propre champ, et prend la taille de chaque type pour point de départ', () => {
    const element = text('t');
    assert.deepEqual(formatPatch(element, { align: 'right' }), { align: 'right', format: undefined });
    assert.equal(effectiveFormat(text('t', { size: 'xl' })).size, 28);
    assert.equal(effectiveFormat(sticky('s')).size, 15);
    assert.equal(effectiveFormat(sticky('s')).align, 'left');
    assert.equal(effectiveFormat(mind('m')).size, 17);
    assert.equal(effectiveFormat(mind('m', { parent: 'r' })).size, 14);
  });

  it('remplace la mise en forme d’un diagramme importé, morceaux compris', () => {
    const imported = shape('d', {
      look: { fill: '#dae8fc', bold: true, fontSize: 11, text: '#333333', rich: [{ a: 'left', r: [{ t: 'Bonjour', b: true, c: '#ff0000', z: 14, f: 'Verdana' }] }] },
    });
    const before = effectiveFormat(imported);
    assert.equal(before.bold, true);
    assert.equal(before.color, '#ff0000', 'la couleur des morceaux l’emporte');
    assert.equal(before.size, 14);
    // Enlever le gras retire celui de l'élément et de chaque morceau.
    let element = apply(imported, formatPatch(imported, toggleFormat([imported], 'bold')));
    assert.equal(element.look?.bold, undefined);
    assert.equal(element.look?.rich?.[0]?.r[0]?.b, undefined);
    assert.equal(effectiveFormat(element).bold, false);
    assert.equal(element.format, undefined, 'rien à poser : le gras est simplement retiré');
    // Une couleur choisie remplace celle de l'élément et des morceaux ; le reste de l'apparence reste.
    element = apply(element, formatPatch(element, { color: 'green', size: 20, align: 'center' }));
    assert.deepEqual(element.format, { color: 'green', size: 20, align: 'center' });
    assert.deepEqual(element.look, { fill: '#dae8fc', rich: [{ r: [{ t: 'Bonjour', f: 'Verdana' }] }] });
    assert.equal(effectiveFormat(element).color, 'green');
    // Une apparence vidée disparaît.
    const bare = shape('e', { look: { bold: true } });
    assert.equal('look' in apply(bare, formatPatch(bare, { bold: null })), false);
  });

  it('bascule pour plusieurs éléments : pose partout s’il en manque un, retire s’ils l’ont tous', () => {
    const bold = shape('a', { format: { bold: true } });
    assert.deepEqual(toggleFormat([bold, shape('b')], 'bold'), { bold: true });
    assert.deepEqual(toggleFormat([bold, shape('c', { look: { bold: true } })], 'bold'), { bold: null });
  });

  it('passe à la taille suivante, dans les bornes', () => {
    assert.equal(stepFormatSize(15, true), 16);
    assert.equal(stepFormatSize(15, false), 14);
    assert.equal(stepFormatSize(96, true), 120);
    assert.equal(stepFormatSize(200, true), 200);
    assert.equal(stepFormatSize(10, false), 8);
    assert.equal(stepFormatSize(6, false), 6);
  });

  it('cède la taille et l’alignement à ceux choisis dans la barre principale, garde le reste', () => {
    const format = { bold: true, size: 30, align: 'right' } as const;
    assert.deepEqual(formatAfterPatch(format, { size: 'l' }), { bold: true, align: 'right' });
    assert.deepEqual(formatAfterPatch(format, { align: 'left' }), { bold: true, size: 30 });
    assert.equal(formatAfterPatch(format, { text: 'nouveau' }), format, 'un texte réécrit garde sa mise en forme');
    assert.equal(formatAfterPatch({ size: 30 }, { size: 's' }), undefined);
  });

  it('est relue et bornée par le serveur, sur les seuls éléments à texte', () => {
    const kept = sanitizeElement({ ...shape('a'), format: { bold: true, italic: 'oui', color: '#FF8800', size: 1000, font: 'serif', align: 'right', extra: 1 } }) as ShapeElement;
    assert.deepEqual(kept.format, { bold: true, color: '#ff8800', size: 200, font: 'serif', align: 'right' });
    assert.deepEqual((sanitizeElement({ ...sticky('s'), format: { color: 'purple', strike: true, size: 2.4 } }) as StickyElement).format, { strike: true, color: 'purple', size: 6 });
    const unsafe = sanitizeElement({ ...text('t'), format: { color: 'url(javascript:alert(1))', font: 'Comic; color: red', size: 'grand' } }) as TextElement;
    assert.equal('format' in unsafe, false);
    const frame = sanitizeElement({ id: 'f', type: 'frame', z: 1, x: 0, y: 0, w: 300, h: 200, title: 'Section', color: 'default', format: { bold: true } });
    assert.equal(frame && 'format' in frame, false);
  });

  it('se voit dans l’aperçu d’un tableau cité', () => {
    const svg = boardPreviewSvg([shape('a', { text: 'Rouge', format: { bold: true, italic: true, color: 'red', size: 32, align: 'left', font: 'mono' } }), sticky('s', { text: 'Barré', format: { strike: true, color: '#123456' } })]);
    assert.match(svg, /<text x="[\d.]+" font-size="32" fill="#ef4444" text-anchor="start" font-weight="700" font-style="italic" font-family="&#39;JetBrains Mono&#39;[^"]*">/);
    assert.match(svg, /font-size="15" fill="#123456" text-anchor="start" text-decoration="line-through">/);
    const dark = boardPreviewSvg([shape('a', { text: 'Rouge', format: { color: 'red' } })], { dark: true });
    assert.match(dark, /fill="#f87171"/, 'une couleur de la palette suit le thème');
    const imported = boardPreviewSvg([shape('d', { text: 'Gros', look: { fill: '#dae8fc', fontSize: 11 }, format: { size: 24, bold: true, color: '#00aa00' } })]);
    assert.match(imported, /<text font-size="24" fill="#00aa00" font-family="Helvetica, Arial, sans-serif" font-weight="700"/);
  });

  it('se fusionne réglage par réglage dans une copie de modèle', () => {
    const base: BoardElement[] = [shape('a', { format: { size: 20 } })];
    const template: BoardElement[] = [shape('a', { format: { size: 20, bold: true } })];
    const instance: BoardElement[] = [shape('c-a', { x: 100, tpl: { id: 7, inst: 'copie', key: 'a', v: 'v1' }, format: { size: 20, color: 'red' } })];
    const plan = planTemplateMerge({ base, template, instance });
    assert.deepEqual(plan.conflicts, []);
    const merged = plan.build(new Map(), { templateId: 7, version: 'v2', inst: 'copie' }).elements[0] as ShapeElement;
    assert.deepEqual(merged.format, { size: 20, bold: true, color: 'red' }, 'le gras du modèle, la couleur de la copie');
  });

  it('passe dans l’export D2', () => {
    const output = exportD2([shape('a', { text: 'Gras', format: { bold: true, italic: true, size: 24, color: 'blue', font: 'mono' } })]);
    for (const expected of ['style.font-color: "#3b82f6"', 'style.font-size: 24', 'style.bold: true', 'style.italic: true', 'style.font: mono']) assert.ok(output.includes(expected), `${expected} dans\n${output}`);
  });
});
