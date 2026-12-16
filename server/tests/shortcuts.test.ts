import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isSearchShortcut, markdownShortcut } from '../../src/utils/shortcuts.ts';

const ctrlK = { key: 'k', code: 'KeyK', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, getModifierState: () => false };
const cmdK = { ...ctrlK, ctrlKey: false, metaKey: true };

describe('raccourcis de recherche et de mise en forme', () => {
  it('réserve Ctrl + K et Cmd + K à la recherche, y compris en majuscules', () => {
    for (const event of [ctrlK, cmdK, { ...ctrlK, key: 'K' }]) {
      assert.equal(isSearchShortcut(event), true);
      assert.equal(markdownShortcut(event), null);
    }
  });

  it('insère un lien avec Ctrl + Alt + K, même si Option change le caractère sur Mac', () => {
    for (const key of ['k', '˚']) {
      const event = { ...ctrlK, key, altKey: true };
      assert.equal(isSearchShortcut(event), false);
      assert.equal(markdownShortcut(event), 'Ctrl+Alt+K');
    }
  });

  it('laisse libres les autres combinaisons et la saisie avec Alt Gr', () => {
    for (const event of [
      { ...ctrlK, ctrlKey: false },
      { ...ctrlK, metaKey: true },
      { ...ctrlK, shiftKey: true, key: 'K' },
      { ...ctrlK, shiftKey: true, altKey: true, key: 'K' },
      { ...cmdK, shiftKey: true, key: 'K' },
      { ...cmdK, altKey: true },
      { ...ctrlK, key: 'x', code: 'KeyX' },
      { ...ctrlK, altKey: true, key: 'ĸ', getModifierState: (key: string) => key === 'AltGraph' },
    ]) {
      assert.equal(isSearchShortcut(event), false);
      assert.equal(markdownShortcut(event), null);
    }
  });

  it('conserve les raccourcis du gras et de l’italique', () => {
    assert.equal(markdownShortcut({ ...ctrlK, code: 'KeyB', key: 'b' }), 'Ctrl+B');
    assert.equal(markdownShortcut({ ...cmdK, code: 'KeyI', key: 'i' }), 'Ctrl+I');
  });
});
