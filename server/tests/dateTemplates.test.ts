import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dateField, formatWith, fromPicker, isDateTemplate, pickerValue } from '../../shared/dateTemplates.ts';
import { valueType } from '../../shared/docProperties.ts';

describe('dates des propriétés selon un format', () => {
  it('reconnaît un gabarit à remplir et son genre de sélecteur', () => {
    assert.deepEqual(dateField('YYYY-MM'), { format: 'YYYY-MM', kind: 'month', parts: null });
    assert.deepEqual(dateField('DD/MM/YYYY'), { format: 'DD/MM/YYYY', kind: 'date', parts: null });
    assert.deepEqual(dateField('DD/MM/YYYY HH:mm'), { format: 'DD/MM/YYYY HH:mm', kind: 'datetime', parts: null });
    assert.deepEqual(dateField('HH:mm'), { format: 'HH:mm', kind: 'time', parts: null });
    for (const text of ['YYYY', 'MM', 'entretien', 'HH', 'Date: YYYY']) assert.equal(isDateTemplate(text), false, text);
  });

  it('lit une valeur dans un format connu, et refuse une date impossible', () => {
    assert.deepEqual(dateField('30/11/2026'), { format: 'DD/MM/YYYY', kind: 'date', parts: { day: 30, month: 11, year: 2026 } });
    assert.deepEqual(dateField('14:05'), { format: 'HH:mm', kind: 'time', parts: { hour: 14, minute: 5 } });
    assert.equal(dateField('2026-11')?.kind, 'month');
    assert.equal(dateField('32/13/2026'), null);
    assert.equal(dateField('4/5'), null, 'une note, pas une date');
  });

  it('remplit le format demandé avec la valeur du sélecteur', () => {
    const parts = fromPicker('datetime', '2026-12-03T09:30')!;
    assert.equal(formatWith(parts, 'DD/MM/YYYY HH:mm'), '03/12/2026 09:30');
    assert.equal(formatWith(fromPicker('month', '2026-02')!, 'YYYY-MM'), '2026-02');
    assert.equal(formatWith(fromPicker('date', '2026-02-07')!, 'DD.MM.YYYY'), '07.02.2026');
    assert.equal(pickerValue('date', dateField('07/02/2026')!.parts), '2026-02-07');
    assert.equal(pickerValue('time', dateField('HH:mm')!.parts), '', 'gabarit vide');
  });

  it('donne leur type aux propriétés : gabarits et dates d’autres formats', () => {
    assert.equal(valueType('YYYY-MM'), 'month');
    assert.equal(valueType('DD/MM/YYYY'), 'date');
    assert.equal(valueType('30/11/2026'), 'date');
    assert.equal(valueType('14:30'), 'time');
    assert.equal(valueType('4/5'), 'rating');
    assert.equal(valueType('2026-11-30'), 'date');
  });
});
