import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { docOutline } from '../../shared/docOutline.ts';
import { docProperties, parseProperties, propertiesHtml, propertyBlocks, propertyYaml, renderProperties, typedProperty, valueType } from '../../shared/docProperties.ts';

describe('propriétés des notes, comme Obsidian', () => {
  it('lit le YAML d’en-tête : listes, guillemets, commentaires, blocs sur plusieurs lignes', () => {
    const rows = parseProperties(['type: entretien', 'tags: [rh, "recrutement, 2026"]', 'invités:', '  - Léa', '  - "Bob"', '# un commentaire', 'résumé: |', '  Ligne 1', '  Ligne 2', 'vide:', 'nul: null', 'note: 4 # sur 5'].join('\n'));
    assert.deepEqual(rows, [
      { key: 'type', values: ['entretien'], list: false, start: 0, end: 0 },
      { key: 'tags', values: ['rh', 'recrutement, 2026'], list: true, start: 1, end: 1 },
      { key: 'invités', values: ['Léa', 'Bob'], list: true, start: 2, end: 4 },
      { key: 'résumé', values: ['Ligne 1\nLigne 2'], list: false, start: 6, end: 8 },
      { key: 'vide', values: [], list: false, start: 9, end: 9 },
      { key: 'nul', values: [], list: false, start: 10, end: 10 },
      { key: 'note', values: ['4'], list: false, start: 11, end: 11 },
    ]);
  });

  it('donne à chaque valeur son type, comme Obsidian, et quelques-uns en plus', () => {
    assert.equal(valueType('true'), 'checkbox');
    assert.equal(valueType('12.5'), 'number');
    assert.equal(valueType('2026-11-30'), 'date');
    assert.equal(valueType('2026-11-30T14:05'), 'datetime');
    assert.equal(valueType('2026-11'), 'month');
    assert.equal(valueType('4/5'), 'rating');
    assert.equal(valueType('/5'), 'rating', 'barème à remplir');
    assert.equal(valueType('https://exemple.fr/a'), 'url');
    assert.equal(valueType('[[Compte rendu]]'), 'link');
    assert.equal(valueType('entretien'), 'text');
  });

  it('reconnaît le bloc de l’exemple, et les propriétés réservées tags, aliases, cssclasses', () => {
    const found = docProperties('---\ntype: entretien\ndate: 2026-11\nScore: /5\ntags: rh, "#recrutement"\naliases: [Entretien Léa]\ncssclasses: large\n---\n\n# Entretien');
    assert.ok(found);
    assert.deepEqual(
      found.properties.map((property) => [property.key, property.type, property.values]),
      [
        ['type', 'text', ['entretien']],
        ['date', 'month', ['2026-11']],
        ['Score', 'rating', ['/5']],
        ['tags', 'tags', ['rh', 'recrutement']],
        ['aliases', 'aliases', ['Entretien Léa']],
        ['cssclasses', 'cssclasses', ['large']],
      ],
    );
    assert.equal(docProperties('Texte\n---\na: 1\n---'), null, 'seulement en tête de note');
  });

  it('présente chaque type : case, étoiles, date, liens, valeurs vides, sans HTML injecté', () => {
    const html = propertiesHtml(docProperties('---\nfait: true\nscore: 3/5\nle: 2026-11-30\nlien: "[[Guide|le guide]]"\nsite: https://exemple.fr\nvide:\nx: <b>\n---\n')!.properties);
    assert.match(html, /<details class="md-properties" open>/);
    assert.match(html, /<input type="checkbox" checked/);
    assert.equal((html.match(/pi-star-fill/g) ?? []).length, 3, 'trois étoiles pleines sur cinq');
    assert.match(html, /<time class="md-prop-date" datetime="2026-11-30" data-kind="date">/);
    assert.match(html, /<a href="Guide" class="md-prop-link">le guide<\/a>/);
    assert.match(html, /<a href="https:\/\/exemple.fr" target="_blank"/);
    assert.match(html, /md-prop-empty/);
    assert.ok(!html.includes('<b>'));
    assert.ok(renderProperties('---\na: 1\n---\nSuite').endsWith('\n\nSuite'));
  });

  it('lit plusieurs blocs de propriétés dans une page, sans prendre un trait ni un titre souligné pour un bloc', () => {
    const text = [
      '---',
      'type: compte rendu',
      '---',
      '',
      '# Entretien 1',
      '',
      '---',
      'candidat: Léa',
      'score: 4/5',
      'présents:',
      '  - Bob',
      '---',
      '',
      'Texte.',
      '',
      '---',
      '',
      'Un trait, puis un titre souligné :',
      'Titre: sous-titre',
      '---',
      '',
      '```yaml',
      '',
      '---',
      'clé: dans du code',
      '---',
      '```',
      '',
      '---',
      'candidat: Max',
      'retenu: false',
      '---',
    ].join('\n');
    const blocks = propertyBlocks(text);
    assert.deepEqual(blocks.map((block) => [block.head, block.yaml]), [
      [true, 'type: compte rendu'],
      [false, 'candidat: Léa\nscore: 4/5\nprésents:\n  - Bob'],
      [false, 'candidat: Max\nretenu: false'],
    ]);
    assert.equal(text.slice(blocks[1]!.from, blocks[1]!.to), '---\ncandidat: Léa\nscore: 4/5\nprésents:\n  - Bob\n---');
    assert.equal(blocks[2]!.to, text.length);
    assert.equal(propertyBlocks('Texte\n\n---\nhttps://exemple.fr\n---').length, 0, 'une adresse n’est pas une propriété');
    assert.equal(propertyBlocks('Texte\n---\nclé: valeur\n---').length, 0, 'sans ligne vide avant, « --- » souligne un titre');

    // Rendus en tableaux ; un bloc placé plus bas garde son nombre de lignes.
    const html = renderProperties(text);
    assert.equal((html.match(/class="md-properties"/g) ?? []).length, 3);
    assert.ok(html.includes('clé: dans du code'), 'le code reste du code');
    assert.equal(html.split('\n').length, text.split('\n').length - 1, 'seul le bloc de tête change de hauteur');
    const titles = docOutline(text).map((heading) => heading.title);
    assert.ok(titles.includes('Entretien 1') && !titles.some((title) => /présents|Bob|retenu|Max/.test(title)), JSON.stringify(titles));
  });

  it('réécrit une propriété en YAML, comme Obsidian, et la relit à l’identique', () => {
    const cases: Array<[string, Parameters<typeof propertyYaml>[1], string[]]> = [
      ['type', 'text', ['entretien']],
      ['note', 'link', ['[[Compte rendu]]']],
      ['titre', 'text', ['Rendez-vous: 14 h # salle 2']],
      ['citation', 'text', ['Il a dit "oui" \\o/']],
      ['retenu', 'checkbox', ['true']],
      ['date', 'date', ['2026-12-03']],
      ['score', 'rating', ['4/5']],
      ['tags', 'tags', ['rh', 'recrutement']],
      ['présents', 'list', ['Léa', '- Bob', 'Max: chef']],
      ['résumé', 'text', ['Ligne 1\nLigne 2']],
      ['clé : spéciale', 'text', ['x']],
    ];
    for (const [key, type, values] of cases) {
      const yaml = propertyYaml(key, type, values).join('\n');
      const [row] = parseProperties(yaml);
      const property = typedProperty(row!);
      assert.deepEqual([property.key, property.values], [key, values], yaml);
      assert.equal(property.type, type, yaml);
    }
    assert.deepEqual(propertyYaml('tags', 'tags', []), ['tags:'], 'liste vide');
    assert.deepEqual(propertyYaml('vide', 'text', ['']), ['vide:']);
    assert.deepEqual(propertyYaml('présents', 'list', ['Léa', 'Bob']), ['présents:', '  - Léa', '  - Bob'], 'listes en « - élément »');
  });
});
