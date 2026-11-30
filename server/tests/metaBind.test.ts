import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { actionValue, buttonSource, fieldPositions, fieldValue, metaBindChanges, withFieldValue, evaluateMath, inputSource, noteValues, options, parseButton, parseMetaBind, propertyValue, setPropertyChange, viewResult, boundValue, type MetaBindInput, type MetaBindView } from '../../shared/metaBind.ts';

const apply = (text: string, key: string, value: Parameters<typeof setPropertyChange>[2]): string => {
  const change = setPropertyChange(text, key, value);
  return text.slice(0, change.from) + change.insert + text.slice(change.to);
};

describe('Meta Bind (champs liés aux propriétés)', () => {
  it('lit la syntaxe d’Obsidian : type, arguments imbriqués, propriété liée', () => {
    const select = parseMetaBind('INPUT[inlineSelect(option(todo, À faire), option("en cours"), option(fait)):statut]') as MetaBindInput;
    assert.equal(select.type, 'inlineSelect');
    assert.equal(select.target, 'statut');
    assert.deepEqual(options(select), [
      { value: 'todo', label: 'À faire' },
      { value: 'en cours', label: 'en cours' },
      { value: 'fait', label: 'fait' },
    ]);
    const slider = parseMetaBind('INPUT[slider(addLabels, minValue(1), maxValue(10)):note]') as MetaBindInput;
    assert.deepEqual(slider.args, [{ name: 'addLabels', values: [] }, { name: 'minValue', values: ['1'] }, { name: 'maxValue', values: ['10'] }]);
    assert.deepEqual(parseMetaBind('INPUT[toggle:fait]'), { kind: 'input', type: 'toggle', args: [], target: 'fait', unsupported: false });
    assert.equal((parseMetaBind('INPUT[text]') as MetaBindInput).target, null, 'champ libre');
    assert.equal((parseMetaBind('INPUT[imageSuggester:x]') as MetaBindInput).unsupported, true);
    assert.deepEqual(parseMetaBind('VIEW[{prix} * {quantité}]'), { kind: 'view', template: '{prix} * {quantité}', render: 'math' });
    assert.equal((parseMetaBind('VIEW[Bonjour {nom}][text]') as MetaBindView).render, 'text');
    assert.equal(parseMetaBind('INPUT[toggle:fait] et plus'), null);
    assert.equal(parseMetaBind('texte'), null);
  });

  it('calcule un VIEW d’après les propriétés, sans rien exécuter', () => {
    const values = noteValues('---\nprix: 12.5\nquantité: 3\nnom: Léa\nfait: true\n---\n');
    assert.equal(viewResult(parseMetaBind('VIEW[{prix} * {quantité}]') as MetaBindView, values), '37,5');
    assert.equal(viewResult(parseMetaBind('VIEW[round({prix} / 3, 2)]') as MetaBindView, values), '4,17');
    assert.equal(viewResult(parseMetaBind('VIEW[Bonjour {nom}][text]') as MetaBindView, values), 'Bonjour Léa');
    assert.equal(viewResult(parseMetaBind('VIEW[{nom} + 1]') as MetaBindView, values), 'Léa + 1', 'pas un calcul : le texte');
    assert.equal(evaluateMath('2 ^ 3 + (1 - 4) * 2 % 5'), 7);
    for (const bad of ['alert(1)', 'constructor', '1 +', '(2', 'process.exit()', '1;2']) assert.equal(evaluateMath(bad), null, bad);
  });

  it('écrit la valeur d’un champ dans le bloc de propriétés, en gardant le reste', () => {
    const text = '---\ntype: entretien # commentaire\nfait: false\ntags:\n  - rh\n---\n\n# Note\n`INPUT[toggle:fait]`';
    assert.equal(apply(text, 'fait', true), text.replace('fait: false', 'fait: true'));
    assert.equal(apply(text, 'note', 7), text.replace('  - rh\n', '  - rh\nnote: 7\n'), 'propriété ajoutée à la fin');
    assert.equal(apply(text, 'tags', ['rh', 'urgent']), text.replace('  - rh\n', '  - rh\n  - urgent\n'));
    assert.equal(apply(text, 'statut', 'en cours'), text.replace('  - rh\n', '  - rh\nstatut: en cours\n'));
    assert.equal(apply('# Sans propriétés', 'fait', true), '---\nfait: true\n---\n\n# Sans propriétés', 'bloc créé en tête');
    assert.equal(apply('', 'n', 1), '---\nn: 1\n---\n');
    const values = noteValues(apply(text, 'date', '2026-12-03'));
    assert.equal(propertyValue(boundValue(values, 'date')), '2026-12-03');
    assert.equal(propertyValue(boundValue(values, 'FAIT')), false, 'nom retrouvé sans tenir compte de la casse');
    assert.deepEqual(propertyValue(boundValue(values, 'tags')), ['rh']);
  });

  it('lit un bouton et ses actions, et calcule la nouvelle valeur', () => {
    const button = parseButton('label: +1\nstyle: primary\nactions:\n  - type: updateMetadata\n    bindTarget: compteur\n    evaluate: true\n    value: x + 1\n  - type: open\n    link: "[[Suite]]"');
    assert.deepEqual(button, {
      label: '+1',
      style: 'primary',
      tooltip: '',
      actions: [
        { type: 'updateMetadata', bindTarget: 'compteur', evaluate: true, value: 'x + 1', link: undefined },
        { type: 'open', bindTarget: undefined, evaluate: false, value: undefined, link: '[[Suite]]' },
      ],
    });
    assert.equal(actionValue(button.actions[0]!, 4), 5);
    assert.equal(actionValue(button.actions[0]!, null), 1);
    assert.equal(actionValue({ type: 'updateMetadata', evaluate: true, value: '!x' }, true), false);
    assert.equal(actionValue({ type: 'updateMetadata', value: 'true' }, false), true);
    assert.equal(actionValue({ type: 'updateMetadata', value: 'terminé' }, null), 'terminé');
    assert.equal(parseButton('label: Ok\naction:\n  type: updateMetadata\n  bindTarget: a\n  value: 2').actions[0]!.bindTarget, 'a', 'une seule action');
  });

  it('écrit ce que le dialogue compose, relu à l’identique', () => {
    const source = inputSource('inlineSelect', [{ name: 'option', values: ['a', 'Choix, B'] }, { name: 'option', values: ['c'] }], 'statut');
    assert.equal(source, 'INPUT[inlineSelect(option(a, "Choix, B"), option(c)):statut]');
    assert.deepEqual(options(parseMetaBind(source) as MetaBindInput), [{ value: 'a', label: 'Choix, B' }, { value: 'c', label: 'c' }]);
    const block = buttonSource({ label: 'Terminer', style: 'primary', tooltip: '', actions: [{ type: 'updateMetadata', bindTarget: 'fait', evaluate: false, value: 'true' }] });
    const yaml = block.split('\n').slice(1, -1).join('\n');
    assert.deepEqual(parseButton(yaml).actions, [{ type: 'updateMetadata', bindTarget: 'fait', evaluate: false, value: 'true', link: undefined }]);
  });

  it('garde la valeur choisie dans le Markdown du champ : copiable, et réutilisable ailleurs', () => {
    assert.equal(withFieldValue('INPUT[toggle:fait]', true), 'INPUT[toggle(defaultValue(true)):fait]');
    assert.equal(withFieldValue('INPUT[slider(minValue(0), maxValue(10), defaultValue(3)):note]', 7), 'INPUT[slider(minValue(0), maxValue(10), defaultValue(7)):note]');
    assert.equal(withFieldValue('INPUT[multiSelect(option(a), option(b)):x]', ['a', 'b']), 'INPUT[multiSelect(option(a), option(b), defaultValue(a, b)):x]');
    assert.equal(withFieldValue('INPUT[text(defaultValue(Léa)):nom]', ''), 'INPUT[text:nom]', 'valeur vide : retirée');
    assert.equal(withFieldValue('INPUT[text]', 'Rendez-vous: 14 h'), 'INPUT[text(defaultValue("Rendez-vous: 14 h"))]');
    // Collé dans une note sans la propriété, il montre sa valeur ; la propriété, quand elle existe, l'emporte.
    const copied = parseMetaBind('INPUT[slider(defaultValue(7)):note]') as MetaBindInput;
    assert.equal(fieldValue(copied, noteValues('# Sans propriétés')), 7);
    assert.equal(fieldValue(copied, noteValues('---\nnote: 2\n---\n')), 2);
    assert.deepEqual(fieldValue(parseMetaBind('INPUT[inlineList(defaultValue(a, "b, c")):l]') as MetaBindInput, new Map()), ['a', 'b, c']);
  });

  it('écrit la propriété et le champ, le bon parmi ses semblables, jamais dans un bloc de code', () => {
    const text = [
      '---',
      'fait: false',
      '---',
      'A `INPUT[toggle:fait]` et B `INPUT[toggle:fait]`',
      '```js',
      'const s = "INPUT[toggle:fait]";',
      '```',
      '```meta-bind',
      'INPUT[toggle:fait]',
      '```',
    ].join('\n');
    const positions = fieldPositions(text, 'INPUT[toggle:fait]');
    assert.equal(positions.length, 3, 'deux en ligne et un dans le bloc meta-bind, pas celui du code');
    const changes = metaBindChanges(text, { target: 'fait', value: true, source: 'INPUT[toggle:fait]', occurrence: 1 });
    let result = text;
    for (const change of [...changes].reverse()) result = result.slice(0, change.from) + change.insert + result.slice(change.to);
    assert.equal(result, text.replace('fait: false', 'fait: true').replace('B `INPUT[toggle:fait]`', 'B `INPUT[toggle(defaultValue(true)):fait]`'));
    const unbound = metaBindChanges('Note : `INPUT[number]`', { target: null, value: 4, source: 'INPUT[number]', occurrence: 0 });
    assert.deepEqual(unbound, [{ from: 8, to: 21, insert: 'INPUT[number(defaultValue(4))]' }], 'sans propriété : seul le champ garde sa valeur');
  });
});
