import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { changedPassage, replacePassage } from '../../shared/docDiff.ts';
import type { DocImportPreviewDTO, DocNodeDTO } from '../../shared/docs.ts';
import { countEmbeddedImages, elideEmbeddedImages, ELIDED_IMAGE, extractEmbeddedImages, hasEmbeddedImages } from '../../shared/embeddedImages.ts';
import { bootServer, TestClient } from './helpers.ts';

type Booted = Awaited<ReturnType<typeof bootServer>>;

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const GIF = 'R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';
const SVG = 'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=';

/** Export Markdown de Google Docs : `![][imageN]` dans le texte, les images en base64 à la fin. */
const GOOGLE_DOCS = [
  '# Procédure de recette',
  '',
  'Ouvrir l’écran de connexion :',
  '',
  '![][image1]',
  '',
  'Puis le tableau de bord ![][image2] et la légende ![Écran d’accueil](data:image/png;base64,' + PNG + ' "accueil").',
  '',
  '[image1]: <data:image/png;base64,' + PNG + '>',
  '',
  '[image2]: <data:image/gif;base64,' + GIF + '>',
  '',
].join('\n');

describe('images intégrées aux notes (base64)', () => {
  it('les repère, les abrège pour l’assistant sans changer les lignes', () => {
    assert.equal(hasEmbeddedImages(GOOGLE_DOCS), true);
    assert.equal(hasEmbeddedImages('Une adresse data:image/png;base64,AA dans une phrase.'), false, 'un exemple trop court ne compte pas');
    assert.equal(countEmbeddedImages(GOOGLE_DOCS), 2, 'une image reprise deux fois compte une fois');
    const elided = elideEmbeddedImages(GOOGLE_DOCS);
    assert.ok(!elided.includes(PNG) && !elided.includes(GIF));
    assert.ok(elided.includes('[image1]: <data:image/png;base64,⟦1 Ko, image abrégée⟧>'));
    assert.match(elided, ELIDED_IMAGE);
    assert.equal(elided.split('\n').length, GOOGLE_DOCS.split('\n').length, 'les numéros de ligne restent justes');
  });

  it('les remplace par des liens, dans l’ordre de lecture, et retire les définitions devenues inutiles', () => {
    const stored: Array<{ mime: string; alt: string; label: string | null; index: number }> = [];
    const result = extractEmbeddedImages(GOOGLE_DOCS, ({ mime, alt, label, index }) => {
      stored.push({ mime, alt, label, index });
      return `Pictures/Recette%20${index}.${mime.split('/')[1]}`;
    });
    assert.deepEqual(stored, [
      { mime: 'image/png', alt: '', label: 'image1', index: 1 },
      { mime: 'image/gif', alt: '', label: 'image2', index: 2 },
    ]);
    assert.equal(
      result.text,
      [
        '# Procédure de recette',
        '',
        'Ouvrir l’écran de connexion :',
        '',
        '![](Pictures/Recette%201.png)',
        '',
        'Puis le tableau de bord ![](Pictures/Recette%202.gif) et la légende ![Écran d’accueil](Pictures/Recette%201.png "accueil").',
        '',
      ].join('\n'),
    );
    assert.equal(result.extracted, 2);
    assert.equal(result.kept, 0);
  });

  it('garde ce qui ne se range pas, montre une image définie mais jamais citée, et traite le HTML', () => {
    const text = `![image3]\n\n<img width="200" src="data:image/png;base64,${PNG}">\n\n[Image3]: <data:image/svg+xml;base64,${SVG}>\n[orpheline]: <data:image/gif;base64,${GIF}>\n`;
    const result = extractEmbeddedImages(text, ({ mime, index }) => (mime === 'image/svg+xml' ? null : `img-${index}`));
    assert.equal(result.text, `![image3]\n\n<img width="200" src="img-2">\n\n[Image3]: <data:image/svg+xml;base64,${SVG}>\n![](img-3)\n`, 'le SVG reste, avec sa définition');
    assert.equal(result.extracted, 2);
    assert.equal(result.kept, 1);
    const untouched = 'Rien à ranger : ![schéma](Pictures/schema.png)\n';
    assert.deepEqual(extractEmbeddedImages(untouched, () => 'x'), { text: untouched, extracted: 0, kept: 0 });
  });

  describe('dans un espace', () => {
    let app: Booted;
    let bob: TestClient;
    let vera: TestClient;
    let spaceId = 0;

    const nodes = async () => (await bob.get(`/api/documentation/spaces/${spaceId}`)).body.nodes as DocNodeDTO[];
    const text = async (id: number) => (await bob.get(`/api/documentation/nodes/${id}`)).body.content as string;
    const raw = async (path: string) => {
      const node = (await nodes()).find((entry) => entry.path === path);
      assert.ok(node, `${path} existe`);
      const response = await fetch(`${app.base}/api/documentation/nodes/${node.id}/raw`, { headers: { Cookie: bob.cookie } });
      return Buffer.from(await response.arrayBuffer());
    };

    before(async () => {
      app = await bootServer();
      const admin = app.client();
      await admin.login('admin@admin.com', 'admin1234');
      const roles = (await admin.get('/api/admin/roles')).body.roles as Array<{ id: number; key: string; scope: string }>;
      const member = roles.find((role) => role.key === 'member' && role.scope === 'global')!.id;
      const ids: Record<string, number> = {};
      for (const name of ['bob', 'vera']) ids[name] = (await admin.post('/api/admin/users', { email: `${name}@t.fr`, name, password: 'motdepasse1', roleId: member })).body.user.id;
      bob = app.client();
      await bob.login('bob@t.fr', 'motdepasse1');
      vera = app.client();
      await vera.login('vera@t.fr', 'motdepasse1');
      await admin.request('PUT', '/api/admin/documentation', { enabled: true });
      spaceId = (await bob.post('/api/documentation/spaces', { name: 'Recette' })).body.space.id;
      await bob.post(`/api/documentation/spaces/${spaceId}/members`, { userId: ids.vera, role: 'reader' });
    });

    after(async () => {
      await app.running.close();
    });

    it('range les images d’une note dans le dossier des images, à côté d’elle, avec de quoi revenir en arrière', async () => {
      const note = (await bob.post(`/api/documentation/spaces/${spaceId}/nodes`, { path: 'Guides/Recette', kind: 'markdown', content: GOOGLE_DOCS })).body.node as DocNodeDTO;
      assert.equal((await vera.post(`/api/documentation/nodes/${note.id}/extract-images`, {})).status, 403, 'un lecteur ne modifie pas');

      const response = await bob.post(`/api/documentation/nodes/${note.id}/extract-images`, {});
      assert.equal(response.status, 200, JSON.stringify(response.body));
      const { images, kept, before: beforeId, after: afterId } = response.body as { images: DocNodeDTO[]; kept: number; before: number; after: number };
      assert.deepEqual(images.map((image) => image.path), ['Guides/Pictures/Recette 1.png', 'Guides/Pictures/Recette 2.gif']);
      assert.equal(kept, 0);
      assert.deepEqual(await raw('Guides/Pictures/Recette 1.png'), Buffer.from(PNG, 'base64'));
      assert.deepEqual(await raw('Guides/Pictures/Recette 2.gif'), Buffer.from(GIF, 'base64'));

      const now = await text(note.id);
      assert.ok(!hasEmbeddedImages(now));
      assert.ok(now.includes('![](Pictures/Recette%201.png)') && now.includes('![Écran d’accueil](Pictures/Recette%201.png "accueil")'), 'liens relatifs à la note');
      assert.ok(!now.includes('[image1]:'), 'définitions retirées');

      // Les deux versions permettent d'annuler (ce que fait le panneau de l'assistant) sans toucher au reste.
      const previous = (await bob.get(`/api/documentation/versions/${beforeId}`)).body.content as string;
      const next = (await bob.get(`/api/documentation/versions/${afterId}`)).body.content as string;
      assert.equal(previous, GOOGLE_DOCS);
      assert.equal(next, now);
      const passage = changedPassage(next, previous);
      assert.equal(replacePassage(now, passage.before, passage.after), GOOGLE_DOCS);

      const again = (await bob.post(`/api/documentation/nodes/${note.id}/extract-images`, {})).body;
      assert.deepEqual(again, { images: [], kept: 0, before: null, after: null }, 'plus rien à ranger');
    });

    it('range les images d’un fichier Markdown importé (export Google Docs)', async () => {
      const preview = (await bob.raw('POST', `/api/documentation/spaces/${spaceId}/import?folder=Guides`, Buffer.from(GOOGLE_DOCS), { 'Content-Type': 'text/markdown', 'X-File-Name': encodeURIComponent('Procédure.md') })).json as DocImportPreviewDTO;
      assert.deepEqual(preview.entries.map((entry) => entry.path), ['Guides/Procédure.md']);
      const applied = await bob.post(`/api/documentation/spaces/${spaceId}/import/${preview.importId}/apply`, { decisions: [{ path: 'Guides/Procédure.md', action: 'auto' }] });
      assert.equal(applied.status, 200, JSON.stringify(applied.body));
      const note = (await nodes()).find((node) => node.path === 'Guides/Procédure.md')!;
      const imported = await text(note.id);
      assert.ok(!hasEmbeddedImages(imported), 'plus de base64 dans la note');
      assert.ok(imported.includes('![](Pictures/Proc%C3%A9dure%201.png)'));
      assert.deepEqual(await raw('Guides/Pictures/Procédure 2.gif'), Buffer.from(GIF, 'base64'));
    });
  });
});
