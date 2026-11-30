import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseProperties, propertiesHtml, propertyYaml, renderProperties, splitComponent, typedProperty, docProperties } from '../../shared/docProperties.ts';
import { componentValue, propertyOfValue, actionValue, buttonSource, fieldPositions, fieldValue, metaBindChanges, withFieldValue, evaluateMath, inputSource, noteValues, options, parseButton, parseMetaBind, propertyValue, setPropertyChange, viewResult, boundValue, type MetaBindInput, type MetaBindView } from '../../shared/metaBind.ts';

const apply = (text: string, key: string, value: Parameters<typeof setPropertyChange>[2], component?: string | null): string => {
  const change = setPropertyChange(text, key, value, component);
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

  it('une propriété peut porter un composant, écrit en commentaire au bout de sa ligne', () => {
    const yaml = ['note: 6 # INPUT[slider(addLabels, minValue(0), maxValue(10))]', 'titre: "a # b" # INPUT[text]', 'thèmes: # INPUT[multiSelect(option(design), option(technique))]', '  - design', 'fait: true', 'résumé: | # INPUT[textArea]', '  ligne un', '  ligne deux', 'tags: a # INPUT[text]'].join('\n');
    const rows = parseProperties(yaml).map(typedProperty);
    assert.deepEqual(
      rows.map((row) => [row.key, row.type, row.values, row.component]),
      [
        ['note', 'number', ['6'], 'INPUT[slider(addLabels, minValue(0), maxValue(10))]'],
        ['titre', 'text', ['a # b'], 'INPUT[text]'],
        ['thèmes', 'list', ['design'], 'INPUT[multiSelect(option(design), option(technique))]'],
        ['fait', 'checkbox', ['true'], undefined],
        ['résumé', 'text', ['ligne un\nligne deux'], 'INPUT[textArea]'],
        // Les étiquettes gardent leur affichage.
        ['tags', 'tags', ['a'], undefined],
      ],
    );
    assert.deepEqual(splitComponent('6 # un commentaire'), { value: '6 # un commentaire' }, 'un autre commentaire reste à la valeur (retiré ensuite)');
    // Écrite puis relue : même valeur, même composant.
    for (const [key, type, values, component] of [
      ['note', 'number', ['6'], 'INPUT[slider(maxValue(10))]'],
      ['thèmes', 'list', ['a', 'b'], 'INPUT[multiSelect(option(a), option(b))]'],
      ['vide', 'text', [''], 'INPUT[text(placeholder(Titre))]'],
      ['résumé', 'text', ['un\ndeux'], 'INPUT[textArea]'],
    ] as const) {
      const lines = propertyYaml(key, type, values, component);
      assert.ok(lines[0]!.endsWith(` # ${component}`), lines[0]);
      const row = typedProperty(parseProperties(lines.join('\n'))[0]!);
      assert.equal(row.component, component);
      assert.deepEqual(row.values, values.filter(Boolean));
    }
  });

  it('écrire la valeur garde le composant de la propriété ; on peut en mettre un, ou le retirer', () => {
    const text = '---\nnote: 2 # INPUT[slider(maxValue(10))]\nautre: x\n---\nTexte\n';
    const set = apply(text, 'note', 7);
    assert.equal(set, '---\nnote: 7 # INPUT[slider(maxValue(10))]\nautre: x\n---\nTexte\n');
    assert.equal(noteValues(set).get('note')?.values[0], '7');
    assert.equal(apply(text, 'autre', 'oui', 'INPUT[inlineSelect(option(oui), option(non))]'), '---\nnote: 2 # INPUT[slider(maxValue(10))]\nautre: oui # INPUT[inlineSelect(option(oui), option(non))]\n---\nTexte\n');
    assert.equal(apply(text, 'note', 2, null), '---\nnote: 2\nautre: x\n---\nTexte\n', 'retiré');
    // Nouvelle propriété créée avec son composant (bloc créé au besoin).
    assert.equal(apply('Texte', 'fait', false, 'INPUT[toggle]'), '---\nfait: false # INPUT[toggle]\n---\n\nTexte');
    assert.deepEqual(propertyOfValue('thèmes', ['a']), { type: 'list', values: ['a'] });
  });

  it('le composant d’une propriété s’affiche lié à elle, dans le bloc de tête seulement', () => {
    const text = '---\nnote: 6 # INPUT[slider(maxValue(10))]\n---\n\nTexte\n\n---\nbas: 1 # INPUT[number]\n---\n';
    const html = renderProperties(text);
    assert.match(html, /md-property-component[^]*<code>INPUT\[slider\(maxValue\(10\)\):note\]<\/code>/);
    assert.doesNotMatch(html, /INPUT\[number/, 'un bloc plus bas montre la valeur');
    assert.match(propertiesHtml(docProperties(text)!.properties), /md-prop-number">6</, 'sans composants : la valeur');
  });

  it('ramène une valeur à ce qu’un composant sait montrer', () => {
    assert.equal(componentValue('slider', '7'), 7);
    assert.equal(componentValue('slider', 'abc'), null);
    assert.equal(componentValue('toggle', 'oui'), true);
    assert.deepEqual(componentValue('multiSelect', 'a, b'), ['a', 'b']);
    assert.equal(componentValue('date', '2026-11-30'), '2026-11-30');
    assert.equal(componentValue('date', '30/11/2026'), null);
    assert.equal(componentValue('time', '14:30:00'), '14:30');
    assert.equal(componentValue('text', ['a', 'b']), 'a, b');
  });
});
