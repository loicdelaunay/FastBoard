import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findFields, findMatches, findPattern, replaceIn, replacementPatch } from '../../shared/boardFind.ts';
import type { BoardElement, ShapeElement } from '../../shared/boards.ts';

const shape = (id: string, x: number, y: number, text: string, extra: Partial<ShapeElement> = {}): ShapeElement => ({ id, type: 'shape', z: 1, x, y, w: 100, h: 50, shape: 'rect', text, color: 'default', fill: 'solid', size: 'm', ...extra });

describe('chercher et remplacer dans un tableau', () => {
  const elements: BoardElement[] = [
    shape('b', 300, 0, 'Serveur API'),
    shape('a', 0, 0, 'serveur web'),
    { id: 't', type: 'table', z: 2, x: 0, y: 200, w: 200, h: 80, rows: [['Nom', 'Rôle'], ['api', 'serveur']], color: 'default' },
    { id: 'c', type: 'connector', z: 3, from: { id: 'a', side: null, x: 0, y: 0 }, to: { id: 'b', side: null, x: 0, y: 0 }, label: 'appelle le serveur', route: 'straight', dashed: false, arrowStart: false, arrowEnd: true, color: 'default' },
    shape('l', 0, 400, 'serveur verrouillé', { locked: true }),
  ];

  it('trouve dans l’ordre de lecture, avec la casse et le mot entier au choix', () => {
    const fields = findFields(elements);
    assert.deepEqual(
      fields.map((field) => [field.id, field.key, field.value]),
      [
        ['a', 'text', 'serveur web'],
        ['b', 'text', 'Serveur API'],
        ['t', 'cell', 'Nom'],
        ['t', 'cell', 'Rôle'],
        ['t', 'cell', 'api'],
        ['t', 'cell', 'serveur'],
        ['l', 'text', 'serveur verrouillé'],
        ['c', 'label', 'appelle le serveur'],
      ],
    );
    assert.equal(findMatches(fields, 'serveur', { caseSensitive: false, wholeWord: false }).length, 5);
    assert.equal(findMatches(fields, 'Serveur', { caseSensitive: true, wholeWord: false }).length, 1);
    assert.equal(findMatches(fields, 'api', { caseSensitive: false, wholeWord: true }).length, 2);
    assert.equal(findMatches(fields, 'ap', { caseSensitive: false, wholeWord: true }).length, 0, 'mot entier');
    assert.equal(fields.find((field) => field.id === 'l')!.editable, false, 'un élément verrouillé ne se remplace pas');
  });

  it('remplace une occurrence ou toutes, littéralement', () => {
    const pattern = findPattern('a.b', { caseSensitive: false, wholeWord: false })!;
    assert.deepEqual(replaceIn('a.b axb a.b', pattern, '$1', 1), { value: 'a.b axb $1', count: 1 });
    assert.deepEqual(replaceIn('a.b a.b', pattern, 'c', 'all'), { value: 'c c', count: 2 });
    const fields = findFields(elements);
    const server = findPattern('serveur', { caseSensitive: false, wholeWord: false })!;
    const table = elements[2]!;
    assert.deepEqual(replacementPatch(table, fields[5]!, server, 'base', 'all'), { rows: [['Nom', 'Rôle'], ['api', 'base']] });
    assert.deepEqual(replacementPatch(elements[3]!, fields[7]!, server, 'base', 0), { label: 'appelle le base' });
  });

  it('garde la mise en forme d’un diagramme importé quand chaque occurrence tient dans un morceau', () => {
    const rich = shape('r', 0, 0, 'Titre\nvaleur = 1', { look: { rich: [{ r: [{ t: 'Titre', b: true }] }, { r: [{ t: 'valeur', z: 11 }, { t: ' = 1' }] }] } });
    const [field] = findFields([rich]);
    const pattern = findPattern('valeur', { caseSensitive: false, wholeWord: false })!;
    assert.deepEqual(replacementPatch(rich, field!, pattern, 'vitesse', 'all'), {
      text: 'Titre\nvitesse = 1',
      look: { rich: [{ r: [{ t: 'Titre', b: true }] }, { r: [{ t: 'vitesse', z: 11 }, { t: ' = 1' }] }] },
    });
    // À cheval sur deux morceaux : le texte change, la mise en forme est abandonnée.
    const across = findPattern('valeur =', { caseSensitive: false, wholeWord: false })!;
    assert.deepEqual(replacementPatch(rich, field!, across, 'v:', 'all'), { text: 'Titre\nv: 1' });
  });
});
