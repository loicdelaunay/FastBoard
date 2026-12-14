import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hiddenDocFolders, inHiddenDocFolder } from '../../shared/docs.ts';

describe('dossiers masqués de l’arbre de la documentation', () => {
  const folders = ['Pictures', 'Guides', 'Guides/Pictures', 'Guides/Install', 'Archives', 'Archives/2023', 'Archives/2024', 'Projets/Archives', 'Attachments', 'Guides/Attachments', 'Guides/Attachments/Anciens'];

  it('un nom masque tous les dossiers de ce nom, où qu’ils soient, sans tenir compte des majuscules', () => {
    assert.deepEqual([...hiddenDocFolders(folders, ['pictures'])].sort(), ['Guides/Pictures', 'Pictures']);
    assert.deepEqual([...hiddenDocFolders(folders, ['Archives'])].sort(), ['Archives', 'Projets/Archives']);
  });

  it('un chemin masque les dossiers dont le chemin se termine ainsi', () => {
    assert.deepEqual([...hiddenDocFolders(folders, ['Archives/2023'])], ['Archives/2023']);
    assert.deepEqual([...hiddenDocFolders(folders, ['Guides/Install'])], ['Guides/Install']);
    assert.deepEqual([...hiddenDocFolders(folders, ['Chives'])], [], 'un nom entier, pas un morceau');
  });

  it('ignore les règles vides ou invalides, et masque le contenu des dossiers', () => {
    assert.equal(hiddenDocFolders(folders, ['', '  ', '../x']).size, 0);
    const hidden = hiddenDocFolders(folders, ['Attachments', 'Pictures']);
    assert.ok(inHiddenDocFolder('Guides/Pictures/capture.webp', hidden));
    assert.ok(inHiddenDocFolder('Guides/Attachments/Anciens/plan.pdf', hidden), 'un sous-dossier d’un dossier masqué');
    assert.ok(inHiddenDocFolder('Attachments', hidden), 'le dossier lui-même');
    assert.ok(!inHiddenDocFolder('Guides/Install/Linux.md', hidden));
    assert.ok(!inHiddenDocFolder('Picturesque.md', hidden));
  });
});
