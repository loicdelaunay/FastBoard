import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { docProperties, parseProperties, propertiesHtml, renderProperties, valueType } from '../../shared/docProperties.ts';

describe('propriétés des notes, comme Obsidian', () => {
  it('lit le YAML d’en-tête : listes, guillemets, commentaires, blocs sur plusieurs lignes', () => {
    const rows = parseProperties(['type: entretien', 'tags: [rh, "recrutement, 2026"]', 'invités:', '  - Léa', '  - "Bob"', '# un commentaire', 'résumé: |', '  Ligne 1', '  Ligne 2', 'vide:', 'nul: null', 'note: 4 # sur 5'].join('\n'));
    assert.deepEqual(rows, [
      { key: 'type', values: ['entretien'], list: false },
      { key: 'tags', values: ['rh', 'recrutement, 2026'], list: true },
      { key: 'invités', values: ['Léa', 'Bob'], list: true },
      { key: 'résumé', values: ['Ligne 1\nLigne 2'], list: false },
      { key: 'vide', values: [], list: false },
      { key: 'nul', values: [], list: false },
      { key: 'note', values: ['4'], list: false },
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
});
