import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import * as Y from 'yjs';
import { findQuote, plainText, quoteFromSource, sourceOffset, type DocCommentDTO } from '../../shared/docComments.ts';
import { expandWikiLinks, extractDocLinks, imageMarkdown, resolveDocLink } from '../../shared/docLinks.ts';
import { base64ToBytes, bytesToBase64, normalizeDocPath, type DocImportEntryDTO, type DocImportPreviewDTO, type DocLinksDTO, type DocNodeDTO, type DocVersionDTO } from '../../shared/docs.ts';
import type { SearchResultDTO, TicketPreviewDTO } from '../../shared/types.ts';
import type { ServerMessage } from '../../shared/realtime.ts';
import { markDifferences, mergeThreeWay } from '../docs/merge.ts';
import { purgeDocs, reindexDocs } from '../docs/store.ts';
import { Db } from '../db/database.ts';
import { migrate } from '../db/migrations.ts';
import { bootServer, type SocketProbe, TestClient } from './helpers.ts';

type Booted = Awaited<ReturnType<typeof bootServer>>;

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const GIF = Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64');

/** Attend qu'une condition devienne vraie (écritures différées, messages en route). */
async function until(check: () => boolean | Promise<boolean>, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('Délai dépassé');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Participant à une salle : un document Yjs relié au serveur, comme dans le navigateur. */
async function joinRoom(client: TestClient, nodeId: number): Promise<{ socket: SocketProbe; doc: Y.Doc; text: Y.Text; sync: Extract<ServerMessage, { t: 'doc.sync' }> }> {
  const socket = await client.connect();
  const doc = new Y.Doc();
  socket.ws.on('message', (raw) => {
    const message = JSON.parse(raw.toString()) as ServerMessage;
    if ((message.t === 'doc.sync' || message.t === 'doc.update') && message.nodeId === nodeId) Y.applyUpdate(doc, base64ToBytes(message.update), 'remote');
  });
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== 'remote') socket.send({ t: 'doc.update', nodeId, update: bytesToBase64(update) });
  });
  socket.send({ t: 'doc.join', nodeId, stateVector: bytesToBase64(Y.encodeStateVector(doc)) });
  const sync = (await socket.waitFor((message) => message.t === 'doc.sync')) as Extract<ServerMessage, { t: 'doc.sync' }>;
  await until(() => doc.getText('content').length >= 0);
  return { socket, doc, text: doc.getText('content'), sync };
}

describe('chemins de la documentation', () => {
  it('n’accepte que des chemins sûrs', () => {
    assert.equal(normalizeDocPath('Guides/Installation.md'), 'Guides/Installation.md');
    assert.equal(normalizeDocPath('/Guides\\Sous dossier/ note.md '), 'Guides/Sous dossier/note.md');
    for (const bad of ['', '/', '..', '../secret.md', 'a/../../b.md', 'a/./b.md', '.obsidian/app.json', 'a/.git/config', 'a:b.md', 'CON', 'con.md', 'nul.txt', 'a|b', 'fin.', 'a//b', `a${String.fromCharCode(0)}b`, 'x/'.repeat(20) + 'y']) {
      assert.equal(normalizeDocPath(bad), null, bad);
    }
  });
});

describe('liens entre les fichiers d’un espace', () => {
  const node = (id: number, path: string, kind: DocNodeDTO['kind'] = 'markdown'): DocNodeDTO => ({ id, spaceId: 1, path, kind, size: 0, updatedAt: '', updatedBy: null, deletedAt: null, memo: '', icon: null, color: null });
  const nodes = [node(1, 'Guides', 'folder'), node(2, 'Guides/Installation.md'), node(3, 'Guides/images/schéma 1.png', 'image'), node(4, 'Accueil.md'), node(5, 'Autre/Installation.md')];

  it('réécrit les liens wiki, sauf dans le code', () => {
    assert.equal(expandWikiLinks('Voir [[Installation]] et [[Guides/Accueil|le début]]'), 'Voir [Installation](Installation) et [le début](Guides/Accueil)');
    assert.equal(expandWikiLinks('[[Note#Section]] ![[schéma 1.png]]'), '[Note › Section](Note#Section) ![schéma 1.png](sch%C3%A9ma%201.png)');
    assert.equal(expandWikiLinks('`[[code]]` et\n```\n[[bloc]]\n```\n[[vrai]]'), '`[[code]]` et\n```\n[[bloc]]\n```\n[vrai](vrai)');
  });

  it('retrouve un fichier à côté de la note, depuis la racine, ou par son nom', () => {
    assert.equal(resolveDocLink(nodes, 'Guides/Note.md', 'Installation')?.id, 2, 'à côté de la note d’abord');
    assert.equal(resolveDocLink(nodes, 'Autre/Note.md', 'Installation.md')?.id, 5);
    assert.equal(resolveDocLink(nodes, 'Guides/Note.md', '../Accueil.md')?.id, 4);
    assert.equal(resolveDocLink(nodes, 'Autre/Note.md', 'Guides/Installation')?.id, 2, 'depuis la racine');
    assert.equal(resolveDocLink(nodes, 'Note.md', 'accueil')?.id, 4, 'sans tenir compte de la casse');
    assert.equal(resolveDocLink(nodes, 'Note.md', 'sch%C3%A9ma%201.png')?.id, 3, 'par son nom seul');
    assert.equal(resolveDocLink(nodes, 'Note.md', 'absent'), undefined);
    assert.equal(resolveDocLink(nodes, 'Note.md', 'Guides'), undefined, 'un dossier n’est pas une cible');
  });

  it('liste ce qu’une note cite, hors du code et des images', () => {
    const text = 'Voir [[Installation|ici]], [doc](../Accueil.md), [site](https://exemple.fr), [ancre](#titre) et ![img](a.png)\n`[[code]]`\n@[DEM-1](ticket:7) @[Note](doc:9) @[Bob](user:3) @[DEM-1](ticket:7) @[Schéma](board:5)';
    assert.deepEqual(extractDocLinks(text), { paths: ['Installation', '../Accueil.md'], docs: [9], tickets: [7], boards: [5] });
  });

  it('écrit le lien d’une image relatif à la note', () => {
    assert.equal(imageMarkdown('Guides/Note.md', 'Guides/images/a b.png'), '![a b.png](images/a%20b.png)');
    assert.equal(imageMarkdown('Note.md', 'images/a.png'), '![a.png](images/a.png)');
  });
});

describe('ancres des commentaires', () => {
  const source = '# Titre\n\nUn mot **important** ici, puis un [lien vers](https://a.fr/b) la suite.\n\nUn mot important là-bas.';

  it('retire la syntaxe pour garder ce que la lecture affiche', () => {
    assert.equal(plainText('## Titre\n- [x] **Gras** et `code`\n@[Bob](user:1) [lien](a.md) snake_case _penché_'), 'Titre\nGras et code\nBob lien snake_case penché');
  });

  it('retrouve un passage rendu dans le source, à travers sa mise en forme', () => {
    const found = findQuote(source, { quote: 'mot important ici', before: 'Un', after: ', puis' }, true)!;
    assert.equal(source.slice(found.from, found.to), 'mot **important** ici');
    const link = findQuote(source, { quote: 'un lien vers la suite', before: '', after: '' }, true)!;
    assert.equal(source.slice(link.from, link.to), 'un [lien vers](https://a.fr/b) la suite');
  });

  it('départage deux occurrences par leur entourage', () => {
    const text = 'Un mot juste ici.\n\nPuis un mot juste là.';
    assert.equal(findQuote(text, { quote: 'mot juste', before: 'Puis un', after: 'là.' }, false)!.from, text.lastIndexOf('mot juste'));
    assert.equal(findQuote(text, { quote: 'mot juste', before: '', after: 'ici.' }, false)!.from, text.indexOf('mot juste'));
    assert.equal(findQuote(text, { quote: 'disparu', before: '', after: '' }, false), null);
  });

  it('une sélection du source donne une ancre retrouvée dans le source et dans le rendu', () => {
    const from = source.indexOf('**important** ici');
    const anchor = quoteFromSource(source, from, from + '**important** ici'.length);
    assert.deepEqual(anchor.quote, 'important ici');
    assert.equal(findQuote(source, anchor, true)!.from, from + 2);
    assert.ok(findQuote('Titre\n\nUn mot important ici, puis un lien vers la suite.\n\nUn mot important là-bas.', anchor, false));
  });

  it('place le curseur dans le source d’après le texte rendu qui le précède', () => {
    const block = 'Un mot **important** ici.';
    assert.equal(block.slice(0, sourceOffset(block, 'Un mot important')), 'Un mot **important');
    assert.equal(sourceOffset(block, ''), 0);
  });
});

describe('fusion des fichiers importés', () => {
  it('combine les changements de chaque côté', () => {
    const merged = mergeThreeWay('un\ndeux serveur\ntrois\nquatre\ncinq', 'un\ndeux\ntrois\nquatre\ncinq', 'un\ndeux\ntrois\nquatre import\ncinq');
    assert.deepEqual(merged, { text: 'un\ndeux serveur\ntrois\nquatre import\ncinq', conflict: false });
  });

  it('signale les lignes changées des deux côtés', () => {
    const { text, conflict } = mergeThreeWay('un\nA\ntrois', 'un\ndeux\ntrois', 'un\nB\ntrois');
    assert.equal(conflict, true);
    assert.equal(text, 'un\n<<<<<<< Serveur\nA\n=======\nB\n>>>>>>> Import\ntrois');
  });

  it('sans version d’origine, marque chaque écart', () => {
    assert.equal(markDifferences('un\nA\ntrois', 'un\nB\ntrois\nquatre'), 'un\n<<<<<<< Serveur\nA\n=======\nB\n>>>>>>> Import\ntrois\n<<<<<<< Serveur\n=======\nquatre\n>>>>>>> Import');
  });
});

describe('documentation', () => {
  let app: Booted;
  let admin: TestClient;
  let bob: TestClient;
  let vera: TestClient;
  let eve: TestClient;
  const ids: Record<string, number> = {};

  const note = async (client: TestClient, spaceId: number, notePath: string, content?: string) => (await client.post(`/api/documentation/spaces/${spaceId}/nodes`, { path: notePath, ...(content === undefined ? {} : { content }) })).body.node as DocNodeDTO;
  const newSpace = async (name: string) => (await bob.post('/api/documentation/spaces', { name })).body.space.id as number;
  const disk = (spaceId: number, ...segments: string[]) => path.join(app.running.ctx.docsDir, String(spaceId), ...segments);
  const contentOf = async (client: TestClient, nodeId: number) => (await client.get(`/api/documentation/nodes/${nodeId}`)).body.content as string;

  before(async () => {
    app = await bootServer();
    admin = app.client();
    await admin.login('admin@admin.com', 'admin1234');
    const roles = (await admin.get('/api/admin/roles')).body.roles as Array<{ id: number; key: string; scope: string }>;
    const member = roles.find((role) => role.key === 'member' && role.scope === 'global')!.id;
    for (const name of ['bob', 'vera', 'eve']) {
      ids[name] = (await admin.post('/api/admin/users', { email: `${name}@t.fr`, name, password: 'motdepasse1', roleId: member })).body.user.id;
    }
    bob = app.client();
    await bob.login('bob@t.fr', 'motdepasse1');
    vera = app.client();
    await vera.login('vera@t.fr', 'motdepasse1');
    eve = app.client();
    await eve.login('eve@t.fr', 'motdepasse1');
    assert.equal((await admin.request('PUT', '/api/admin/documentation', { enabled: true })).status, 200);
  });

  after(async () => {
    await app.running.close();
  });

  it('s’active depuis l’administration, désactivée par défaut', async () => {
    assert.equal((await admin.request('PUT', '/api/admin/documentation', { enabled: false })).status, 200);
    assert.equal((await app.client().get('/api/app')).body.docs, false);
    const refused = await bob.get('/api/documentation/spaces');
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, 'docs_disabled');
    assert.equal((await bob.request('PUT', '/api/admin/documentation', { enabled: true })).status, 403);
    assert.equal((await bob.get('/api/admin/documentation')).status, 403);

    const enabled = await admin.request('PUT', '/api/admin/documentation', { enabled: true });
    assert.equal(enabled.body.app.docs, true);
    assert.equal((await admin.get('/api/admin/documentation')).body.retentionDays, 15);
    assert.equal((await bob.get('/api/documentation/spaces')).status, 200);
  });

  it('range les notes dans un dossier d’espace, en vraie arborescence', async () => {
    const spaceId = await newSpace('Technique');
    assert.ok(fs.existsSync(disk(spaceId)), 'un dossier par espace, nommé par son identifiant');
    const node = await note(bob, spaceId, 'Guides/Backend/Installation');
    assert.equal(node.path, 'Guides/Backend/Installation.md', 'extension ajoutée');
    await bob.request('PUT', `/api/documentation/nodes/${node.id}/content`, { content: '# Installer' });
    assert.equal(fs.readFileSync(disk(spaceId, 'Guides', 'Backend', 'Installation.md'), 'utf8'), '# Installer');

    const tree = (await bob.get(`/api/documentation/spaces/${spaceId}`)).body.nodes as DocNodeDTO[];
    assert.deepEqual(tree.map((entry) => [entry.path, entry.kind]), [['Guides', 'folder'], ['Guides/Backend', 'folder'], ['Guides/Backend/Installation.md', 'markdown']]);

    assert.equal((await bob.post(`/api/documentation/spaces/${spaceId}/nodes`, { path: '../../evil' })).status, 400);
    assert.equal((await bob.post(`/api/documentation/spaces/${spaceId}/nodes`, { path: 'Guides/Backend/installation' })).status, 409, 'noms insensibles à la casse');
    assert.equal((await bob.post(`/api/documentation/spaces/${spaceId}/nodes`, { path: 'Guides/Backend/Installation.md/x' })).status, 409, 'pas de dossier sous un fichier');
  });

  it('renomme et déplace, le contenu d’un dossier suivant', async () => {
    const spaceId = await newSpace('Déplacements');
    const child = await note(bob, spaceId, 'A/B/note', 'texte');
    const folder = ((await bob.get(`/api/documentation/spaces/${spaceId}`)).body.nodes as DocNodeDTO[]).find((entry) => entry.path === 'A')!;
    assert.equal((await bob.patch(`/api/documentation/nodes/${folder.id}`, { path: 'A/B/C' })).status, 400, 'pas dans lui-même');

    const moved = await bob.patch(`/api/documentation/nodes/${folder.id}`, { path: 'Z' });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal((await bob.get(`/api/documentation/nodes/${child.id}`)).body.node.path, 'Z/B/note.md', 'même identifiant après le déplacement');
    assert.equal(fs.readFileSync(disk(spaceId, 'Z', 'B', 'note.md'), 'utf8'), 'texte');
    assert.equal(fs.existsSync(disk(spaceId, 'A')), false);
    assert.equal((await bob.patch(`/api/documentation/nodes/${child.id}`, { path: 'Z/B/renommée' })).body.node.path, 'Z/B/renommée.md');
  });

  it('garde des modèles de notes à part, et crée des notes d’après eux', async () => {
    const spaceId = await newSpace('Modèles');
    const create = (body: Record<string, unknown>) => bob.post(`/api/documentation/spaces/${spaceId}/nodes`, body);
    const created = await create({ path: 'Réunion', kind: 'template', content: '# {{title}}\n\nLe {{date:DD/MM/YYYY}} à {{ heure }}, par {{auteur}}. {{inconnue}}\n' });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const template = created.body.node as DocNodeDTO;
    assert.equal(template.kind, 'template');
    assert.equal(template.path, 'Réunion.md');
    assert.ok(fs.existsSync(disk(spaceId, '.templates', 'Réunion.md')), 'rangé à part sur le disque');

    assert.equal((await create({ path: 'Réunion', kind: 'template' })).status, 409, 'un nom par modèle');
    assert.equal((await create({ path: 'Dossier/Réunion', kind: 'template' })).status, 400, 'un modèle se nomme sans dossier');
    const sameName = await note(bob, spaceId, 'Réunion', 'une note');
    assert.equal(sameName.kind, 'markdown', 'les noms des modèles ne gênent pas ceux des notes');

    const space = (await bob.get(`/api/documentation/spaces/${spaceId}`)).body as { nodes: DocNodeDTO[]; templates: DocNodeDTO[] };
    assert.deepEqual(space.templates.map((entry) => entry.id), [template.id]);
    assert.ok(!space.nodes.some((entry) => entry.kind === 'template'), 'hors de l’arbre');

    const before = new Date();
    const fromTemplate = await create({ path: 'Comptes rendus/Point du lundi', fromId: template.id });
    assert.equal(fromTemplate.status, 201, JSON.stringify(fromTemplate.body));
    const text = await contentOf(bob, fromTemplate.body.node.id);
    const day = `${String(before.getDate()).padStart(2, '0')}/${String(before.getMonth() + 1).padStart(2, '0')}/${before.getFullYear()}`;
    assert.match(text, new RegExp(`^# Point du lundi\\n\\nLe ${day} à \\d\\d:\\d\\d, par bob\\. \\{\\{inconnue\\}\\}\\n$`), text);

    const copy = await create({ path: 'Copie', kind: 'template', fromId: sameName.id });
    assert.equal(copy.status, 201);
    assert.equal(await contentOf(bob, copy.body.node.id), 'une note', 'un modèle d’après une note en reprend le texte');
    assert.equal((await create({ path: 'Les deux', fromId: template.id, content: 'x' })).status, 400);
    const elsewhere = await newSpace('Ailleurs');
    assert.equal((await bob.post(`/api/documentation/spaces/${elsewhere}/nodes`, { path: 'Volée', fromId: template.id })).status, 404, 'seulement les modèles de l’espace');
    assert.equal((await eve.post(`/api/documentation/spaces/${spaceId}/nodes`, { path: 'Intrus', kind: 'template' })).status, 404);

    assert.equal((await bob.request('PUT', `/api/documentation/nodes/${template.id}/content`, { content: '# {{title}} v2' })).status, 200);
    assert.equal((await bob.patch(`/api/documentation/nodes/${template.id}`, { path: 'Réunion hebdo' })).body.node.path, 'Réunion hebdo.md');
    assert.equal(fs.readFileSync(disk(spaceId, '.templates', 'Réunion hebdo.md'), 'utf8'), '# {{title}} v2');
    assert.equal((await bob.request('PUT', `/api/documentation/nodes/${template.id}/bookmark`)).status, 400);

    const zip = unzipSync(new Uint8Array((await bob.raw('GET', `/api/documentation/spaces/${spaceId}/export`)).bytes));
    assert.ok(!Object.keys(zip).some((name) => name.includes('templates') || name === 'Copie.md'), 'pas dans l’export de l’espace');

    assert.equal((await bob.request('DELETE', `/api/documentation/nodes/${template.id}`)).status, 200);
    assert.equal(fs.existsSync(disk(spaceId, '.templates', 'Réunion hebdo.md')), false);
    assert.ok(((await bob.get(`/api/documentation/spaces/${spaceId}/trash`)).body.nodes as DocNodeDTO[]).some((entry) => entry.id === template.id), 'dans la corbeille');
    assert.equal((await bob.post(`/api/documentation/nodes/${template.id}/restore`, {})).body.node.kind, 'template');
    assert.equal(await contentOf(bob, template.id), '# {{title}} v2');
  });

  it('applique les rôles de l’espace', async () => {
    const spaceId = await newSpace('Droits');
    const node = await note(bob, spaceId, 'note', 'secret');
    assert.equal((await vera.get(`/api/documentation/spaces/${spaceId}`)).status, 404, 'invisible sans en être membre');
    assert.equal((await vera.get(`/api/documentation/nodes/${node.id}`)).status, 404);
    assert.equal((await admin.get(`/api/documentation/nodes/${node.id}`)).status, 200, 'docs.manage voit tout');

    assert.equal((await bob.post(`/api/documentation/spaces/${spaceId}/members`, { userId: ids.vera, role: 'reader' })).status, 201);
    assert.equal(await contentOf(vera, node.id), 'secret');
    assert.equal((await vera.request('PUT', `/api/documentation/nodes/${node.id}/content`, { content: 'x' })).status, 403);
    assert.equal((await vera.post(`/api/documentation/spaces/${spaceId}/nodes`, { path: 'y' })).status, 403);
    assert.equal((await vera.del(`/api/documentation/nodes/${node.id}`)).status, 403);

    assert.equal((await bob.patch(`/api/documentation/spaces/${spaceId}/members/${ids.vera}`, { role: 'editor' })).status, 200);
    assert.equal((await vera.request('PUT', `/api/documentation/nodes/${node.id}/content`, { content: 'modifié' })).status, 200);
    assert.equal((await vera.post(`/api/documentation/spaces/${spaceId}/members`, { userId: ids.eve, role: 'reader' })).status, 403, 'les membres restent au propriétaire');
    assert.equal((await vera.del(`/api/documentation/spaces/${spaceId}`)).status, 403);

    assert.equal((await bob.del(`/api/documentation/spaces/${spaceId}/members/${ids.bob}`)).status, 409, 'dernier propriétaire');
    assert.equal((await bob.patch(`/api/documentation/spaces/${spaceId}/members/${ids.bob}`, { role: 'reader' })).status, 409);
  });

  it('garde 15 jours d’historique et de corbeille', async () => {
    const spaceId = await newSpace('Historique');
    const node = await note(bob, spaceId, 'journal', 'version 1');
    await bob.request('PUT', `/api/documentation/nodes/${node.id}/content`, { content: 'version 2' });
    await bob.request('PUT', `/api/documentation/nodes/${node.id}/content`, { content: 'version 3' });
    const versions = (await bob.get(`/api/documentation/nodes/${node.id}/versions`)).body.versions as DocVersionDTO[];
    assert.equal(versions.length, 3);
    assert.deepEqual(versions[0]!.authors, ['bob']);
    assert.equal((await bob.get(`/api/documentation/versions/${versions[2]!.id}`)).body.content, 'version 1');
    assert.equal((await vera.get(`/api/documentation/versions/${versions[2]!.id}`)).status, 404, 'même droits que le fichier');

    assert.equal((await bob.post(`/api/documentation/versions/${versions[2]!.id}/restore`, {})).status, 200);
    assert.equal(await contentOf(bob, node.id), 'version 1');

    assert.equal((await bob.del(`/api/documentation/nodes/${node.id}`)).status, 200);
    assert.equal(fs.existsSync(disk(spaceId, 'journal.md')), false);
    assert.deepEqual(((await bob.get(`/api/documentation/spaces/${spaceId}`)).body.nodes as DocNodeDTO[]).map((entry) => entry.path), []);
    assert.deepEqual(((await bob.get(`/api/documentation/spaces/${spaceId}/trash`)).body.nodes as DocNodeDTO[]).map((entry) => entry.path), ['journal.md']);

    await note(bob, spaceId, 'journal', 'nouvelle note au même nom');
    const restored = (await bob.post(`/api/documentation/nodes/${node.id}/restore`, {})).body.node as DocNodeDTO;
    assert.equal(restored.path, 'journal (2).md', 'nom libre si la place est prise');
    assert.equal(await contentOf(bob, node.id), 'version 1');

    const now = Date.now();
    const db = app.running.ctx.db;
    await bob.del(`/api/documentation/nodes/${node.id}`);
    const kept = await note(bob, spaceId, 'récente', 'a');
    purgeDocs(app.running.ctx, now + 14 * 86_400_000);
    assert.equal(((await bob.get(`/api/documentation/spaces/${spaceId}/trash`)).body.nodes as DocNodeDTO[]).length, 1, 'encore là après 14 jours');
    purgeDocs(app.running.ctx, now + 16 * 86_400_000);
    assert.equal(((await bob.get(`/api/documentation/spaces/${spaceId}/trash`)).body.nodes as DocNodeDTO[]).length, 0, 'oublié après 15 jours');
    assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM doc_versions WHERE node_id = ?', kept.id)?.n, 0, 'versions anciennes purgées');
    assert.equal(await contentOf(bob, kept.id), 'a', 'le fichier lui-même reste');
  });

  it('restaure une version entière, ou le résultat choisi bloc par bloc', async () => {
    const spaceId = await newSpace('Versions partielles');
    await bob.post(`/api/documentation/spaces/${spaceId}/members`, { userId: ids.vera, role: 'reader' });
    const { node } = (await bob.post(`/api/documentation/spaces/${spaceId}/nodes`, { path: 'Versions partielles', kind: 'markdown', content: 'A\nB' })).body;
    await bob.request('PUT', `/api/documentation/nodes/${node.id}/content`, { content: 'A2\nB2' });
    const { versions } = (await bob.get(`/api/documentation/nodes/${node.id}/versions`)).body as { versions: DocVersionDTO[] };
    const first = versions.at(-1)!;
    assert.equal((await vera.post(`/api/documentation/versions/${first.id}/restore`, { content: 'pirate' })).status, 403);
    assert.equal((await bob.post(`/api/documentation/versions/${first.id}/restore`, { content: 'A\nB2' })).status, 200);
    assert.equal((await bob.get(`/api/documentation/nodes/${node.id}`)).body.content, 'A\nB2');
    assert.equal((await bob.get(`/api/documentation/nodes/${node.id}/versions`)).body.versions[0].origin, 'restore');
    assert.equal((await bob.post(`/api/documentation/versions/${first.id}/restore`, {})).status, 200);
    assert.equal((await bob.get(`/api/documentation/nodes/${node.id}`)).body.content, 'A\nB');
  });

  it('prévient les membres mentionnés, une seule fois', async () => {
    const spaceId = await newSpace('Mentions');
    await bob.post(`/api/documentation/spaces/${spaceId}/members`, { userId: ids.vera, role: 'reader' });
    const node = await note(bob, spaceId, 'réunion');
    const unread = async (client: TestClient) => ((await client.get('/api/me/notifications?unread=true')).body.notifications as Array<{ doc: { nodeId: number; title: string } | null; excerpt: string | null }>).filter((entry) => entry.doc?.nodeId === node.id);

    await bob.request('PUT', `/api/documentation/nodes/${node.id}/content`, { content: `À relire par @[vera](user:${ids.vera}) et @[eve](user:${ids.eve})` });
    const received = await unread(vera);
    assert.equal(received.length, 1);
    assert.equal(received[0]!.doc?.title, 'réunion');
    assert.ok(received[0]!.excerpt?.includes('@vera'));
    assert.equal((await unread(eve)).length, 0, 'sans accès à l’espace, pas de notification');

    await bob.request('PUT', `/api/documentation/nodes/${node.id}/content`, { content: `À relire par @[vera](user:${ids.vera}) demain` });
    assert.equal((await unread(vera)).length, 1, 'mention déjà connue');
  });

  it('accepte les images, sans jamais exécuter leur contenu', async () => {
    const spaceId = await newSpace('Images');
    const upload = (body: Buffer, name: string, folder = 'Guides') => bob.raw('POST', `/api/documentation/spaces/${spaceId}/images?folder=${folder}`, body, { 'Content-Type': 'application/octet-stream', 'X-File-Name': name });
    const stored = await upload(PNG, 'schéma.png');
    assert.equal(stored.status, 201, JSON.stringify(stored.json));
    assert.equal(stored.json.node.path, 'Guides/Pictures/schéma.png', 'dossier « Pictures » par défaut');
    assert.equal((await upload(PNG, 'schéma.png')).json.node.path, 'Guides/Pictures/schéma (2).png');
    assert.equal((await upload(Buffer.from('<svg onload="alert(1)"/>'), 'x.png')).status, 400, 'contenu vérifié');
    assert.equal((await upload(PNG, 'x.svg')).status, 400, 'extension vérifiée');
    assert.equal((await upload(PNG, 'x.png', '../..')).status, 400);

    const served = await fetch(`${app.base}/api/documentation/nodes/${stored.json.node.id}/raw`, { headers: { Cookie: bob.cookie } });
    assert.equal(served.headers.get('content-type'), 'image/png');
    assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(Buffer.from(await served.arrayBuffer()).equals(PNG));
  });

  it('remplace une image sur place ; l’ancienne reste dans la corbeille', async () => {
    const spaceId = await newSpace('Remplacements');
    await bob.post(`/api/documentation/spaces/${spaceId}/members`, { userId: ids.vera, role: 'reader' });
    const image = (await bob.raw('POST', `/api/documentation/spaces/${spaceId}/images?folder=Guides`, PNG, { 'Content-Type': 'image/png', 'X-File-Name': 'plan.png' })).json.node;
    const note = (await bob.post(`/api/documentation/spaces/${spaceId}/nodes`, { path: 'Guides/Lire', content: '![plan](Pictures/plan.png)' })).body.node;
    const replace = (client: TestClient, id: number, body: Buffer) => client.raw('PUT', `/api/documentation/nodes/${id}/raw`, body, { 'Content-Type': 'application/octet-stream' });

    assert.equal((await replace(vera, image.id, GIF)).status, 403, 'un lecteur ne remplace rien');
    assert.equal((await replace(eve, image.id, GIF)).status, 404, 'hors de l’espace, l’image n’existe pas');
    assert.equal((await replace(bob, image.id, Buffer.from('<svg onload="alert(1)"/>'))).status, 400, 'contenu vérifié');
    assert.equal((await replace(bob, note.id, GIF)).status, 404, 'une note n’est pas une image');

    const replaced = await replace(bob, image.id, GIF);
    assert.equal(replaced.status, 200, JSON.stringify(replaced.json));
    assert.equal(replaced.json.node.id, image.id, 'même fichier');
    assert.equal(replaced.json.node.path, 'Guides/Pictures/plan.png', 'même nom : les notes qui la montrent suivent');
    assert.equal(replaced.json.node.size, GIF.length);
    assert.notEqual(replaced.json.node.updatedAt, image.updatedAt, 'l’adresse de l’image change pour le navigateur');
    const served = await fetch(`${app.base}/api/documentation/nodes/${image.id}/raw`, { headers: { Cookie: bob.cookie } });
    assert.equal(served.headers.get('content-type'), 'image/gif');
    assert.ok(Buffer.from(await served.arrayBuffer()).equals(GIF));
    assert.deepEqual((await bob.get(`/api/documentation/spaces/${spaceId}`)).body.nodes.filter((node: { kind: string }) => node.kind === 'image').map((node: { path: string }) => node.path), ['Guides/Pictures/plan.png'], 'une seule image dans l’arbre');

    // L'ancienne est dans la corbeille, sous le même nom, et se récupère à côté de la nouvelle.
    const trash = (await bob.get(`/api/documentation/spaces/${spaceId}/trash`)).body.nodes as Array<{ id: number; path: string; size: number }>;
    const old = trash.find((node) => node.path === 'Guides/Pictures/plan.png');
    assert.ok(old, JSON.stringify(trash));
    assert.equal(old.size, PNG.length);
    const restored = (await bob.post(`/api/documentation/nodes/${old.id}/restore`)).body.node;
    assert.equal(restored.path, 'Guides/Pictures/plan (2).png');
    const back = await fetch(`${app.base}/api/documentation/nodes/${restored.id}/raw`, { headers: { Cookie: bob.cookie } });
    assert.ok(Buffer.from(await back.arrayBuffer()).equals(PNG), 'l’ancienne image, intacte');
  });

  it('range les images collées dans le dossier de l’espace, sinon celui de l’administration', async (t) => {
    const upload = (spaceId: number, folder = 'Guides') => bob.raw('POST', `/api/documentation/spaces/${spaceId}/images?folder=${folder}`, PNG, { 'Content-Type': 'image/png', 'X-File-Name': 'capture.png' });
    const settings = (await admin.get('/api/admin/documentation')).body;
    assert.equal(settings.imageFolder, 'Pictures');
    assert.equal(settings.defaultImageFolder, 'Pictures');

    const created = (await bob.post('/api/documentation/spaces', { name: 'Captures', imageFolder: ' Médias/Captures ' })).body.space;
    assert.equal(created.imageFolder, 'Médias/Captures', 'nettoyé');
    assert.equal(created.defaultImageFolder, 'Pictures');
    assert.equal((await upload(created.id)).json.node.path, 'Guides/Médias/Captures/capture.png');
    assert.equal((await upload(created.id, '')).json.node.path, 'Médias/Captures/capture.png', 'note à la racine');

    for (const bad of ['../secret', '.cache', 'a/../b', 'fin.', 'a:b']) {
      assert.equal((await bob.patch(`/api/documentation/spaces/${created.id}`, { imageFolder: bad })).status, 400, bad);
    }
    const plain = await newSpace('Sans dossier');
    assert.equal((await bob.get(`/api/documentation/spaces/${plain}`)).body.space.imageFolder, null);

    // L'administrateur change le dossier par défaut : seuls les espaces sans dossier à eux suivent.
    assert.equal((await bob.request('PUT', '/api/admin/documentation', { imageFolder: 'Assets' })).status, 403);
    assert.equal((await admin.request('PUT', '/api/admin/documentation', { imageFolder: '.cache' })).status, 400);
    t.after(() => admin.request('PUT', '/api/admin/documentation', { enabled: true, imageFolder: 'Pictures' }));
    const saved = await admin.request('PUT', '/api/admin/documentation', { imageFolder: 'Assets' });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.imageFolder, 'Assets');
    assert.equal(saved.body.enabled, true, 'la documentation reste activée');
    assert.equal((await bob.get('/api/documentation/spaces')).status, 200);
    assert.equal((await upload(plain)).json.node.path, 'Guides/Assets/capture.png');
    assert.equal((await upload(created.id)).json.node.path, 'Guides/Médias/Captures/capture (2).png');
    assert.equal((await bob.get(`/api/documentation/spaces/${plain}`)).body.space.defaultImageFolder, 'Assets');

    // Vide ou null : l'espace reprend le dossier du site.
    assert.equal((await bob.patch(`/api/documentation/spaces/${created.id}`, { imageFolder: '' })).body.space.imageFolder, null);
    assert.equal((await upload(created.id)).json.node.path, 'Guides/Assets/capture.png');
    assert.equal((await bob.patch(`/api/documentation/spaces/${created.id}`, { imageFolder: 'Img' })).body.space.imageFolder, 'Img');
    assert.equal((await bob.patch(`/api/documentation/spaces/${created.id}`, { name: 'Captures 2' })).body.space.imageFolder, 'Img', 'inchangé si absent');
    assert.equal((await bob.patch(`/api/documentation/spaces/${created.id}`, { imageFolder: null })).body.space.imageFolder, null);

    // Désactiver puis réactiver garde le dossier choisi.
    await admin.request('PUT', '/api/admin/documentation', { enabled: false });
    await admin.request('PUT', '/api/admin/documentation', { enabled: true });
    assert.equal((await admin.get('/api/admin/documentation')).body.imageFolder, 'Assets');
    assert.equal((await admin.request('PUT', '/api/admin/documentation', { imageFolder: 'Pictures' })).body.imageFolder, 'Pictures');
  });

  it('range les pièces jointes glissées, et ne les fait jamais interpréter par le navigateur', async (t) => {
    const spaceId = await newSpace('Pièces jointes');
    await bob.post(`/api/documentation/spaces/${spaceId}/members`, { userId: ids.vera, role: 'reader' });
    const PDF = Buffer.from('%PDF-1.4\n%fin\n');
    const upload = (client: TestClient, body: Buffer, name: string, folder = 'Guides') =>
      client.raw('POST', `/api/documentation/spaces/${spaceId}/attachments?folder=${encodeURIComponent(folder)}`, body, { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(name) });

    const stored = await upload(bob, PDF, 'Contrat signé.pdf');
    assert.equal(stored.status, 201, JSON.stringify(stored.json));
    assert.equal(stored.json.node.kind, 'file');
    assert.equal(stored.json.node.path, 'Guides/Attachments/Contrat signé.pdf', 'dossier « Attachments » par défaut');
    assert.equal((await upload(bob, PDF, 'Contrat signé.pdf')).json.node.path, 'Guides/Attachments/Contrat signé (2).pdf');
    const sheet = (await upload(bob, Buffer.from('a;b\n1;2\n'), 'chiffres.csv', '')).json.node;
    assert.equal(sheet.path, 'Attachments/chiffres.csv', 'note à la racine');
    assert.equal((await upload(vera, PDF, 'x.pdf')).status, 403, 'un lecteur n’ajoute rien');
    assert.equal((await upload(bob, PDF, 'outil.exe')).status, 400, 'format refusé');
    assert.equal((await upload(bob, PNG, 'photo.png')).status, 400, 'les images ont leur propre route');
    assert.equal((await upload(bob, PDF, 'x.pdf', '../..')).status, 400);
    assert.equal((await upload(bob, Buffer.alloc(0), 'x.pdf')).status, 400);

    // Un PDF se télécharge, ou s'ouvre dans le navigateur sur demande ; le reste se télécharge toujours.
    const get = (id: number, query = '') => fetch(`${app.base}/api/documentation/nodes/${id}/raw${query}`, { headers: { Cookie: vera.cookie } });
    const pdf = await get(stored.json.node.id);
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.match(pdf.headers.get('content-disposition') ?? '', /^attachment;.*Contrat%20sign%C3%A9\.pdf/);
    assert.ok(Buffer.from(await pdf.arrayBuffer()).equals(PDF), 'un lecteur la lit');
    const shown = await get(stored.json.node.id, '?inline=1');
    assert.match(shown.headers.get('content-disposition') ?? '', /^inline;/);
    const csv = await get(sheet.id, '?inline=1');
    assert.equal(csv.headers.get('content-type'), 'application/octet-stream');
    assert.match(csv.headers.get('content-disposition') ?? '', /^attachment;/, 'pas d’affichage pour un autre format');
    assert.equal(csv.headers.get('x-content-type-options'), 'nosniff');
    assert.match(csv.headers.get('content-security-policy') ?? '', /sandbox/);
    const fake = (await upload(bob, Buffer.from('<script>alert(1)</script>'), 'faux.pdf')).json.node;
    const served = await get(fake.id, '?inline=1');
    assert.equal(served.headers.get('content-type'), 'application/octet-stream', 'un faux PDF n’est pas montré');
    assert.match(served.headers.get('content-disposition') ?? '', /^attachment;/);
    assert.equal((await fetch(`${app.base}/api/documentation/nodes/${stored.json.node.id}/raw`, { headers: { Cookie: eve.cookie } })).status, 404, 'hors de l’espace');

    // Renommer garde une extension de pièce jointe ; corbeille et restauration gardent le fichier.
    assert.equal((await bob.patch(`/api/documentation/nodes/${sheet.id}`, { path: 'Attachments/chiffres.md' })).status, 400);
    assert.equal((await bob.patch(`/api/documentation/nodes/${sheet.id}`, { path: 'Attachments/données.tsv' })).status, 200);
    await bob.request('DELETE', `/api/documentation/nodes/${stored.json.node.id}`);
    assert.equal((await get(stored.json.node.id)).status, 404);
    assert.ok(((await bob.get(`/api/documentation/spaces/${spaceId}/trash`)).body.nodes as DocNodeDTO[]).some((node) => node.id === stored.json.node.id));
    const restored = (await bob.post(`/api/documentation/nodes/${stored.json.node.id}/restore`)).body.node as DocNodeDTO;
    assert.equal(restored.path, 'Guides/Attachments/Contrat signé.pdf');
    assert.ok(Buffer.from(await (await get(restored.id)).arrayBuffer()).equals(PDF), 'intacte');

    // Dossier de l'espace, sinon celui de l'administration.
    const settings = (await admin.get('/api/admin/documentation')).body;
    assert.deepEqual([settings.attachmentFolder, settings.defaultAttachmentFolder], ['Attachments', 'Attachments']);
    const space = (await bob.patch(`/api/documentation/spaces/${spaceId}`, { attachmentFolder: ' Fichiers/Joints ' })).body.space;
    assert.deepEqual([space.attachmentFolder, space.defaultAttachmentFolder], ['Fichiers/Joints', 'Attachments']);
    assert.equal((await upload(bob, PDF, 'plan.pdf')).json.node.path, 'Guides/Fichiers/Joints/plan.pdf');
    assert.equal((await bob.patch(`/api/documentation/spaces/${spaceId}`, { attachmentFolder: '../x' })).status, 400);
    t.after(() => admin.request('PUT', '/api/admin/documentation', { attachmentFolder: 'Attachments' }));
    assert.equal((await admin.request('PUT', '/api/admin/documentation', { attachmentFolder: 'Docs joints' })).body.attachmentFolder, 'Docs joints');
    assert.equal((await bob.patch(`/api/documentation/spaces/${spaceId}`, { attachmentFolder: null })).body.space.attachmentFolder, null);
    assert.equal((await upload(bob, PDF, 'plan.pdf')).json.node.path, 'Guides/Docs joints/plan.pdf');
    assert.equal((await bob.patch(`/api/documentation/spaces/${spaceId}`, { name: 'Pièces jointes 2' })).body.space.imageFolder, null, 'les images ne bougent pas');

    // Un fichier posé à la main sur le disque entre dans l'arbre comme pièce jointe.
    fs.writeFileSync(disk(spaceId, 'Guides', 'devis.xlsx'), 'xlsx');
    const rescan = await bob.post(`/api/documentation/spaces/${spaceId}/rescan`, {});
    assert.equal(rescan.body.result.added, 1);
    assert.equal((rescan.body.nodes as DocNodeDTO[]).find((node) => node.path === 'Guides/devis.xlsx')?.kind, 'file');
  });

  it('migration 38 : le dossier des pièces jointes s’ajoute aux espaces existants, une seule fois', () => {
    const db = new Db(':memory:');
    migrate(db, 37);
    db.run("INSERT INTO doc_spaces (name, description, image_folder, created_at, updated_at) VALUES ('Ancien', '', 'Img', '2026-11-30T00:00:00.000Z', '2026-11-30T00:00:00.000Z')");
    migrate(db, 38);
    assert.equal(db.get<{ user_version: number }>('PRAGMA user_version')!.user_version, 38);
    assert.deepEqual({ ...db.get<{ image_folder: string | null; attachment_folder: string | null }>('SELECT image_folder, attachment_folder FROM doc_spaces') }, { image_folder: 'Img', attachment_folder: null });
    migrate(db);
    db.close();
  });

  it('s’actualise depuis les fichiers du disque', async () => {
    const spaceId = await newSpace('Disque');
    await bob.post(`/api/documentation/spaces/${spaceId}/members`, { userId: ids.vera, role: 'editor' });
    const guide = await note(bob, spaceId, 'Guide', 'v1');
    const gone = await note(bob, spaceId, 'Disparue', 'à garder');
    // Déposés à la main dans le dossier de l'espace, sur le serveur.
    fs.mkdirSync(disk(spaceId, 'Ajout'), { recursive: true });
    fs.writeFileSync(disk(spaceId, 'Ajout', 'Note ajoutée.md'), '# Ajout\n\nTexte venu du disque');
    fs.writeFileSync(disk(spaceId, 'Ajout', 'logo.png'), PNG);
    fs.writeFileSync(disk(spaceId, 'outil.exe'), 'exe');
    fs.mkdirSync(disk(spaceId, '.obsidian'), { recursive: true });
    fs.writeFileSync(disk(spaceId, '.obsidian', 'app.md'), 'caché');
    fs.mkdirSync(disk(spaceId, '.templates'), { recursive: true });
    fs.writeFileSync(disk(spaceId, '.templates', 'Compte rendu.md'), '# {{title}}');
    // Modifiée et supprimée hors de FastBoard.
    fs.writeFileSync(disk(spaceId, 'Guide.md'), 'v2 écrite à côté');
    const later = new Date(Date.now() + 10_000);
    fs.utimesSync(disk(spaceId, 'Guide.md'), later, later);
    fs.rmSync(disk(spaceId, 'Disparue.md'));

    assert.equal((await vera.post(`/api/documentation/spaces/${spaceId}/rescan`, {})).status, 403, 'réservé aux propriétaires');
    const response = await bob.post(`/api/documentation/spaces/${spaceId}/rescan`, {});
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.deepEqual(response.body.result, { added: 4, updated: 1, removed: 1, skipped: 1 });
    const paths = (response.body.nodes as DocNodeDTO[]).map((node) => node.path).sort();
    assert.deepEqual(paths, ['Ajout', 'Ajout/Note ajoutée.md', 'Ajout/logo.png', 'Guide.md']);
    assert.deepEqual((response.body.templates as DocNodeDTO[]).map((node) => node.path), ['Compte rendu.md']);

    assert.equal(await contentOf(bob, guide.id), 'v2 écrite à côté');
    const versions = (await bob.get(`/api/documentation/nodes/${guide.id}/versions`)).body.versions as Array<{ origin: string }>;
    assert.equal(versions[0]!.origin, 'import', 'une version garde le texte précédent');
    const hits = (await bob.get(`/api/documentation/search?q=${encodeURIComponent('Note ajoutée')}`)).body.files as Array<{ path: string }>;
    assert.ok(hits.some((hit) => hit.path === 'Ajout/Note ajoutée.md'), 'la note ajoutée se trouve');
    assert.equal(await contentOf(bob, (response.body.nodes as DocNodeDTO[]).find((node) => node.path === 'Ajout/Note ajoutée.md')!.id), '# Ajout\n\nTexte venu du disque');

    const trash = (await bob.get(`/api/documentation/spaces/${spaceId}/trash`)).body.nodes as DocNodeDTO[];
    assert.ok(trash.some((node) => node.id === gone.id), 'la note disparue est à la corbeille');
    await bob.post(`/api/documentation/nodes/${gone.id}/restore`, {});
    assert.equal(await contentOf(bob, gone.id), 'à garder', 'et se restaure avec son dernier texte');

    const again = await bob.post(`/api/documentation/spaces/${spaceId}/rescan`, {});
    assert.deepEqual(again.body.result, { added: 0, updated: 0, removed: 0, skipped: 1 }, 'rien de plus la seconde fois');
  });

  describe('export et import', () => {
    const exportZip = async (spaceId: number) => {
      const response = await fetch(`${app.base}/api/documentation/spaces/${spaceId}/export`, { headers: { Cookie: bob.cookie } });
      assert.equal(response.status, 200);
      return unzipSync(new Uint8Array(await response.arrayBuffer()));
    };
    const send = (spaceId: number, files: Record<string, string | Uint8Array>, client = bob) =>
      client.raw('POST', `/api/documentation/spaces/${spaceId}/import`, Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, value]) => [name, typeof value === 'string' ? strToU8(value) : value])))), { 'Content-Type': 'application/zip' });
    const statusOf = (preview: DocImportPreviewDTO, entryPath: string): DocImportEntryDTO | undefined => preview.entries.find((entry) => entry.path === entryPath);

    const raw = async (url: string, client = bob) => {
      const response = await fetch(`${app.base}/api/documentation${url}`, { headers: { Cookie: client.cookie } });
      assert.equal(response.status, 200);
      return { response, bytes: new Uint8Array(await response.arrayBuffer()) };
    };

    it('reproduit exactement l’arbre de l’espace, dossiers vides compris', async () => {
      const spaceId = await newSpace('Export');
      await note(bob, spaceId, 'Dossier/Sous dossier/note', 'contenu');
      await bob.post(`/api/documentation/spaces/${spaceId}/nodes`, { path: 'Vide', kind: 'folder' });
      await bob.raw('POST', `/api/documentation/spaces/${spaceId}/images`, PNG, { 'Content-Type': 'image/png', 'X-File-Name': 'logo.png' });
      const files = await exportZip(spaceId);
      assert.deepEqual(Object.keys(files).sort(), ['Dossier/', 'Dossier/Sous dossier/', 'Dossier/Sous dossier/note.md', 'Pictures/', 'Pictures/logo.png', 'Vide/'], 'rien de plus que l’arbre');
      assert.equal(strFromU8(files['Dossier/Sous dossier/note.md']!), 'contenu');
    });

    it('fusionne à trois au retour de l’archive, et reprend les dossiers vides', async () => {
      const spaceId = await newSpace('Aller-retour');
      const node = await note(bob, spaceId, 'Guides/note', 'un\ndeux\ntrois\nquatre\ncinq');
      await bob.post(`/api/documentation/spaces/${spaceId}/nodes`, { path: 'Guides/Vide', kind: 'folder' });
      const { bytes } = await raw(`/spaces/${spaceId}/export`);
      const untouched = (await bob.raw('POST', `/api/documentation/spaces/${spaceId}/import`, Buffer.from(bytes), { 'Content-Type': 'application/zip' })).json as DocImportPreviewDTO;
      assert.equal(statusOf(untouched, 'Guides/note.md')?.status, 'same', 'le dossier unique de l’espace n’est pas pris pour un dossier englobant');

      await bob.request('PUT', `/api/documentation/nodes/${node.id}/content`, { content: 'un serveur\ndeux\ntrois\nquatre\ncinq' });
      // Archive refaite à la main : son commentaire est perdu, l'export de la personne sert d'origine.
      const edited = (await send(spaceId, { 'Guides/note.md': 'un\ndeux\ntrois\nquatre\ncinq import', 'Neuf/': new Uint8Array(0) })).json as DocImportPreviewDTO;
      assert.equal(statusOf(edited, 'Guides/note.md')?.status, 'merged');
      assert.equal(statusOf(edited, 'Guides/note.md')?.merged, 'un serveur\ndeux\ntrois\nquatre\ncinq import');
      await bob.post(`/api/documentation/spaces/${spaceId}/import/${edited.importId}/apply`, { decisions: [{ path: 'Guides/note.md', action: 'auto' }] });
      assert.equal(await contentOf(bob, node.id), 'un serveur\ndeux\ntrois\nquatre\ncinq import');
      const paths = ((await bob.get(`/api/documentation/spaces/${spaceId}`)).body.nodes as DocNodeDTO[]).map((entry) => entry.path);
      assert.ok(paths.includes('Neuf'), 'un dossier vide de l’archive est repris');
    });

    it('exporte et réimporte un fichier seul, ou un dossier', async () => {
      const spaceId = await newSpace('Par fichier');
      const node = await note(bob, spaceId, 'Guides/é note', 'un\ndeux\ntrois\nquatre\ncinq');
      await note(bob, spaceId, 'Autre/à part', 'x');
      const file = await raw(`/nodes/${node.id}/export`);
      assert.equal(strFromU8(file.bytes), 'un\ndeux\ntrois\nquatre\ncinq');
      assert.match(file.response.headers.get('content-disposition') ?? '', /filename\*=UTF-8''%C3%A9%20note\.md/);
      assert.match(file.response.headers.get('content-type') ?? '', /text\/markdown/);

      await bob.request('PUT', `/api/documentation/nodes/${node.id}/content`, { content: 'un serveur\ndeux\ntrois\nquatre\ncinq' });
      const preview = (await bob.raw('POST', `/api/documentation/nodes/${node.id}/import`, Buffer.from('un\ndeux\ntrois\nquatre\ncinq fichier'), { 'Content-Type': 'text/markdown' })).json as DocImportPreviewDTO;
      assert.equal(preview.entries.length, 1);
      assert.equal(preview.entries[0]!.status, 'merged', 'l’export du fichier sert d’origine');
      assert.equal(preview.entries[0]!.merged, 'un serveur\ndeux\ntrois\nquatre\ncinq fichier');
      await bob.post(`/api/documentation/spaces/${spaceId}/import/${preview.importId}/apply`, { decisions: [{ path: 'Guides/é note.md', action: 'auto' }] });
      assert.equal(await contentOf(bob, node.id), 'un serveur\ndeux\ntrois\nquatre\ncinq fichier');

      const folder = (await bob.get(`/api/documentation/spaces/${spaceId}`)).body.nodes.find((entry: DocNodeDTO) => entry.path === 'Guides') as DocNodeDTO;
      assert.deepEqual(Object.keys(unzipSync((await raw(`/nodes/${folder.id}/export`)).bytes)).sort(), ['Guides/', 'Guides/é note.md'], 'seul le dossier, avec ses chemins dans l’espace');

      const placed = (await bob.raw('POST', `/api/documentation/spaces/${spaceId}/import?folder=Guides`, Buffer.from(zipSync({ 'neuf.md': strToU8('x') })), { 'Content-Type': 'application/zip' })).json as DocImportPreviewDTO;
      assert.deepEqual(placed.entries.map((entry) => entry.path), ['Guides/neuf.md'], 'une archive étrangère se range dans le dossier');
      assert.equal((await bob.raw('POST', `/api/documentation/spaces/${spaceId}/import?folder=Absent`, Buffer.from(zipSync({ 'a.md': strToU8('x') })), { 'Content-Type': 'application/zip' })).status, 404);
      assert.equal((await bob.raw('POST', `/api/documentation/nodes/${folder.id}/import`, Buffer.from('x'), { 'Content-Type': 'text/markdown' })).status, 400, 'un dossier se réimporte par un ZIP');
    });

    it('ne garde pas de texte exporté pour qui ne peut pas réimporter, et oublie les vieux exports', async () => {
      const spaceId = await newSpace('Rétention');
      await bob.post(`/api/documentation/spaces/${spaceId}/members`, { userId: ids.vera, role: 'reader' });
      await note(bob, spaceId, 'note', 'x');
      const count = () => app.running.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM doc_exports WHERE space_id = ?', spaceId)?.n;
      await raw(`/spaces/${spaceId}/export`, vera);
      assert.equal(count(), 0);
      await raw(`/spaces/${spaceId}/export`);
      assert.equal(count(), 1);
      purgeDocs(app.running.ctx, Date.now() + 91 * 86_400_000);
      assert.equal(count(), 0);
    });

    it('classe chaque fichier, fusionne, puis n’écrit qu’après confirmation', async () => {
      const spaceId = await newSpace('Fusion');
      const texts = { same: 'identique', server: 'base', incoming: 'base', both: 'un\ndeux\ntrois\nquatre\ncinq', clash: 'un\ndeux\ntrois', gone: 'à retirer' };
      const nodes = Object.fromEntries(await Promise.all(Object.entries(texts).map(async ([name, content]) => [name, await note(bob, spaceId, name, content)]))) as Record<keyof typeof texts, DocNodeDTO>;
      const archive: Record<string, string | Uint8Array> = { ...(await exportZip(spaceId)) };
      delete archive['gone.md'];
      const write = (nodeId: number, content: string) => bob.request('PUT', `/api/documentation/nodes/${nodeId}/content`, { content });

      await write(nodes.server.id, 'changé sur le serveur');
      await write(nodes.both.id, 'un\ndeux serveur\ntrois\nquatre\ncinq');
      await write(nodes.clash.id, 'un\nserveur\ntrois');
      archive['incoming.md'] = 'changé dans l’import';
      archive['both.md'] = 'un\ndeux\ntrois\nquatre import\ncinq';
      archive['clash.md'] = 'un\nimport\ntrois';
      archive['nouveau/fichier.md'] = 'nouveau';

      const preview = (await send(spaceId, archive)).json as DocImportPreviewDTO;
      assert.equal(statusOf(preview, 'same.md')?.status, 'same');
      assert.equal(statusOf(preview, 'server.md')?.status, 'kept');
      assert.equal(statusOf(preview, 'incoming.md')?.status, 'updated');
      assert.equal(statusOf(preview, 'both.md')?.status, 'merged');
      assert.equal(statusOf(preview, 'both.md')?.merged, 'un\ndeux serveur\ntrois\nquatre import\ncinq');
      assert.equal(statusOf(preview, 'clash.md')?.status, 'conflict');
      assert.ok(statusOf(preview, 'clash.md')?.merged?.includes('<<<<<<< Serveur'));
      assert.equal(statusOf(preview, 'nouveau/fichier.md')?.status, 'new');
      assert.equal(statusOf(preview, 'gone.md')?.status, 'removed');
      assert.equal(await contentOf(bob, nodes.incoming.id), 'base', 'rien n’est écrit avant confirmation');

      const applied = await bob.post(`/api/documentation/spaces/${spaceId}/import/${preview.importId}/apply`, {
        decisions: [
          { path: 'incoming.md', action: 'auto' },
          { path: 'both.md', action: 'auto' },
          { path: 'clash.md', action: 'auto', content: 'un\nrésolu\ntrois' },
          { path: 'nouveau/fichier.md', action: 'auto' },
          { path: 'gone.md', action: 'delete' },
          { path: 'server.md', action: 'keep' },
        ],
      });
      assert.deepEqual(applied.body, { written: 4, deleted: 1 });
      assert.equal(await contentOf(bob, nodes.incoming.id), 'changé dans l’import');
      assert.equal(await contentOf(bob, nodes.both.id), 'un\ndeux serveur\ntrois\nquatre import\ncinq');
      assert.equal(await contentOf(bob, nodes.clash.id), 'un\nrésolu\ntrois');
      assert.equal(await contentOf(bob, nodes.server.id), 'changé sur le serveur');
      assert.equal(fs.readFileSync(disk(spaceId, 'nouveau', 'fichier.md'), 'utf8'), 'nouveau');
      assert.equal(fs.existsSync(disk(spaceId, 'gone.md')), false);
      const history = (await bob.get(`/api/documentation/nodes/${nodes.both.id}/versions`)).body.versions as DocVersionDTO[];
      assert.equal(history[0]!.origin, 'import');
      assert.equal((await bob.post(`/api/documentation/spaces/${spaceId}/import/${preview.importId}/apply`, { decisions: [] })).status, 404, 'un import ne se rejoue pas');
    });

    it('accepte un coffre sans version d’origine, et garde les deux si on le demande', async () => {
      const spaceId = await newSpace('Coffre');
      await note(bob, spaceId, 'note', 'serveur');
      const preview = (await send(spaceId, { 'MonCoffre/note.md': 'obsidian', 'MonCoffre/images/a.png': PNG, 'MonCoffre/.obsidian/app.json': '{}', 'MonCoffre/outil.exe': 'x' })).json as DocImportPreviewDTO;
      assert.equal(statusOf(preview, 'note.md')?.status, 'conflict', 'le dossier englobant est retiré');
      assert.ok(statusOf(preview, 'note.md')?.merged?.includes('=======\nobsidian\n>>>>>>> Import'));
      assert.equal(statusOf(preview, 'images/a.png')?.status, 'new');
      assert.deepEqual(preview.ignored, ['outil.exe'], 'les réglages d’Obsidian sont sautés sans bruit');
      await bob.post(`/api/documentation/spaces/${spaceId}/import/${preview.importId}/apply`, { decisions: [{ path: 'note.md', action: 'both' }, { path: 'images/a.png', action: 'auto' }] });
      const paths = ((await bob.get(`/api/documentation/spaces/${spaceId}`)).body.nodes as DocNodeDTO[]).map((entry) => entry.path);
      assert.deepEqual(paths, ['images', 'images/a.png', 'note (import).md', 'note.md']);
    });

    it('reçoit un .md seul : nouvelle note, ou mise à jour de celle qui porte son nom', async () => {
      const spaceId = await newSpace('Fichier seul');
      await bob.post(`/api/documentation/spaces/${spaceId}/nodes`, { path: 'Dossier', kind: 'folder' });
      const send = (body: string, name: string, folder = 'Dossier') =>
        bob.raw('POST', `/api/documentation/spaces/${spaceId}/import?folder=${folder}`, Buffer.from(body), { 'Content-Type': 'text/markdown', 'X-File-Name': encodeURIComponent(name) });

      const fresh = (await send('Bonjour', 'Déposée.md')).json as DocImportPreviewDTO;
      assert.deepEqual(fresh.entries.map((entry) => [entry.path, entry.status]), [['Dossier/Déposée.md', 'new']]);
      await bob.post(`/api/documentation/spaces/${spaceId}/import/${fresh.importId}/apply`, { decisions: [{ path: 'Dossier/Déposée.md', action: 'auto' }] });

      const other = (await send('Bonjour\net la suite', 'Déposée.md')).json as DocImportPreviewDTO;
      assert.equal(other.entries[0]!.status, 'conflict', 'sans export d’origine, chaque écart se tranche');
      const compare = await bob.get(`/api/documentation/spaces/${spaceId}/import/${other.importId}/compare?path=${encodeURIComponent('Dossier/Déposée.md')}`);
      assert.deepEqual(compare.body, { server: 'Bonjour', incoming: 'Bonjour\net la suite', base: null });
      assert.equal((await eve.get(`/api/documentation/spaces/${spaceId}/import/${other.importId}/compare?path=x`)).status, 404, 'un autre compte ne voit pas cet import');
      assert.equal((await bob.get(`/api/documentation/spaces/${spaceId}/import/${other.importId}/compare?path=Inconnu.md`)).status, 404);

      // Le texte final vient du comparateur.
      await bob.post(`/api/documentation/spaces/${spaceId}/import/${other.importId}/apply`, { decisions: [{ path: 'Dossier/Déposée.md', action: 'auto', content: 'Bonjour\nchoisi à la main' }] });
      const nodes = (await bob.get(`/api/documentation/spaces/${spaceId}`)).body.nodes as DocNodeDTO[];
      const note = nodes.find((node) => node.path === 'Dossier/Déposée.md')!;
      assert.equal((await bob.get(`/api/documentation/nodes/${note.id}`)).body.content, 'Bonjour\nchoisi à la main');

      assert.equal((await send('x', 'script.exe')).status, 400, 'format refusé');
      assert.equal((await send('x', '../../secret.md')).json.entries[0].path, 'Dossier/secret.md', 'le nom ne sort pas du dossier');
    });

    it('ne voit pas de différence dans les fins de ligne Windows', async () => {
      const spaceId = await newSpace('Fins de ligne');
      const { node } = (await bob.post(`/api/documentation/spaces/${spaceId}/nodes`, { path: 'Windows', kind: 'markdown', content: 'un\ndeux\ntrois' })).body;
      const preview = (await bob.raw('POST', `/api/documentation/nodes/${node.id}/import`, Buffer.from('\uFEFFun\r\ndeux\r\ntrois'), { 'Content-Type': 'text/markdown' })).json as DocImportPreviewDTO;
      assert.equal(preview.entries[0]!.status, 'same');
    });

    it('donne au comparateur le texte d’origine de l’export', async () => {
      const spaceId = await newSpace('Origine');
      const { node } = (await bob.post(`/api/documentation/spaces/${spaceId}/nodes`, { path: 'Origine', kind: 'markdown', content: 'un\ndeux\ntrois' })).body;
      await raw(`/nodes/${node.id}/export`);
      await bob.request('PUT', `/api/documentation/nodes/${node.id}/content`, { content: 'UN\ndeux\ntrois' });
      const preview = (await bob.raw('POST', `/api/documentation/nodes/${node.id}/import`, Buffer.from('un\ndeux\nTROIS'), { 'Content-Type': 'text/markdown' })).json as DocImportPreviewDTO;
      assert.equal(preview.entries[0]!.status, 'merged');
      const compare = await bob.get(`/api/documentation/spaces/${spaceId}/import/${preview.importId}/compare?path=Origine.md`);
      assert.deepEqual(compare.body, { server: 'UN\ndeux\ntrois', incoming: 'un\ndeux\nTROIS', base: 'un\ndeux\ntrois' });
    });

    it('refuse les archives piégées', async () => {
      const spaceId = await newSpace('Piège');
      const preview = (await send(spaceId, { '../../evil.md': 'x', 'a/../../evil2.md': 'x', 'ok.md': 'x' })).json as DocImportPreviewDTO;
      assert.deepEqual(preview.entries.map((entry) => entry.path), ['ok.md']);
      assert.equal((await bob.raw('POST', `/api/documentation/spaces/${spaceId}/import`, Buffer.from('pas un zip'), { 'Content-Type': 'application/zip' })).status, 400);
      assert.equal((await send(spaceId, { 'a.md': 'x' }, vera)).status, 404, 'non-membre');
      const other = (await send(spaceId, { 'a.md': 'x' })).json as DocImportPreviewDTO;
      await bob.post(`/api/documentation/spaces/${spaceId}/members`, { userId: ids.vera, role: 'editor' });
      assert.equal((await vera.post(`/api/documentation/spaces/${spaceId}/import/${other.importId}/apply`, { decisions: [] })).status, 404, 'un import reste à celui qui l’a lancé');
    });
  });

  describe('commentaires sur un passage', () => {
    const anchor = { quote: 'mot', before: 'Un', after: 'ici' };
    const space = async (name: string) => {
      const spaceId = await newSpace(name);
      await bob.post(`/api/documentation/spaces/${spaceId}/members`, { userId: ids.vera, role: 'reader' });
      return { spaceId, node: await note(bob, spaceId, 'note', 'Un mot ici') };
    };

    it('ouvert aux lecteurs, prévient les personnes mentionnées qui ont accès, et se répond', async () => {
      const { node } = await space('Commentaires');
      const created = await vera.post(`/api/documentation/nodes/${node.id}/comments`, { ...anchor, body: `Vu ? @[Bob](user:${ids.bob}) @[Eve](user:${ids.eve})` });
      assert.equal(created.status, 201, 'un lecteur peut commenter');
      const comment = created.body.comment as DocCommentDTO;
      assert.equal(comment.quote, 'mot');
      const notifications = (await bob.get('/api/me/notifications')).body.notifications as Array<{ doc: { nodeId: number } | null }>;
      assert.equal(notifications.find((entry) => entry.doc?.nodeId === node.id)?.doc?.nodeId, node.id);
      const others = (await eve.get('/api/me/notifications')).body.notifications as Array<{ doc: { nodeId: number } | null }>;
      assert.equal(others.some((entry) => entry.doc?.nodeId === node.id), false, 'pas de notification sans accès à l’espace');

      const reply = (await bob.post(`/api/documentation/nodes/${node.id}/comments`, { body: 'Oui', parentId: comment.id })).body.comment as DocCommentDTO;
      const nested = (await vera.post(`/api/documentation/nodes/${node.id}/comments`, { body: 'Bien', parentId: reply.id })).body.comment as DocCommentDTO;
      assert.equal(reply.parentId, comment.id);
      assert.equal(reply.quote, '');
      assert.equal(nested.parentId, comment.id, 'une réponse à une réponse reste dans le fil');
      assert.equal(((await bob.get(`/api/documentation/nodes/${node.id}/comments`)).body.comments as DocCommentDTO[]).length, 3);
    });

    it('refuse un commentaire sans passage, ou d’une autre note', async () => {
      const { spaceId, node } = await space('Refus');
      assert.equal((await bob.post(`/api/documentation/nodes/${node.id}/comments`, { body: 'x' })).status, 400);
      const other = await note(bob, spaceId, 'autre', 'y');
      const comment = (await bob.post(`/api/documentation/nodes/${node.id}/comments`, { ...anchor, body: 'x' })).body.comment as DocCommentDTO;
      assert.equal((await bob.post(`/api/documentation/nodes/${other.id}/comments`, { body: 'x', parentId: comment.id })).status, 400);
      assert.equal((await eve.post(`/api/documentation/nodes/${node.id}/comments`, { ...anchor, body: 'x' })).status, 404, 'hors de l’espace');
    });

    it('se résout, et ne se supprime que par son auteur ou un propriétaire', async () => {
      const { node } = await space('Suppression');
      const comment = (await vera.post(`/api/documentation/nodes/${node.id}/comments`, { ...anchor, body: 'À voir' })).body.comment as DocCommentDTO;
      const byOwner = (await bob.post(`/api/documentation/nodes/${node.id}/comments`, { ...anchor, body: 'De Bob' })).body.comment as DocCommentDTO;
      const resolved = (await vera.patch(`/api/documentation/comments/${comment.id}`, { resolved: true })).body.comment as DocCommentDTO;
      assert.ok(resolved.resolvedAt);
      assert.equal(resolved.resolvedBy, ids.vera);
      assert.equal(((await vera.patch(`/api/documentation/comments/${comment.id}`, { resolved: false })).body.comment as DocCommentDTO).resolvedAt, null);
      assert.equal((await vera.del(`/api/documentation/comments/${byOwner.id}`)).status, 403);
      assert.equal((await bob.del(`/api/documentation/comments/${comment.id}`)).status, 200, 'le propriétaire peut');
      assert.equal((await vera.del(`/api/documentation/comments/${comment.id}`)).status, 404);
    });

    it('prévient en direct les personnes qui regardent l’espace', async () => {
      const { spaceId, node } = await space('Direct');
      const watcher = await bob.connect();
      watcher.send({ t: 'docs.watch', spaceId });
      await new Promise((resolve) => setTimeout(resolve, 30));
      const message = watcher.waitFor((entry: ServerMessage) => entry.t === 'docs.comments' && entry.nodeId === node.id);
      await vera.post(`/api/documentation/nodes/${node.id}/comments`, { ...anchor, body: 'Coucou' });
      const received = (await message) as Extract<ServerMessage, { t: 'docs.comments' }>;
      assert.equal(received.comments[0]!.body, 'Coucou');
      watcher.close();
    });
  });

  describe('infos, note et favoris', () => {
    it('donne la taille d’un dossier et les mots d’une note, et garde une note sur chacun', async () => {
      const spaceId = await newSpace('Infos');
      await bob.post(`/api/documentation/spaces/${spaceId}/members`, { userId: ids.vera, role: 'reader' });
      const first = await note(bob, spaceId, 'Guides/Un', 'Deux mots');
      await note(bob, spaceId, 'Guides/Sous/Deux', 'abc');
      const folder = ((await bob.get(`/api/documentation/spaces/${spaceId}`)).body.nodes as DocNodeDTO[]).find((entry) => entry.path === 'Guides')!;

      const info = (await vera.get(`/api/documentation/nodes/${folder.id}/info`)).body;
      assert.deepEqual([info.files, info.folders, info.size], [2, 1, Buffer.byteLength('Deux mots') + 3]);
      const noteInfo = (await vera.get(`/api/documentation/nodes/${first.id}/info`)).body;
      assert.deepEqual([noteInfo.words, noteInfo.chars, noteInfo.lines, noteInfo.updatedByName], [2, 9, 1, 'bob']);

      assert.equal((await vera.request('PUT', `/api/documentation/nodes/${folder.id}/memo`, { memo: 'Non' })).status, 403, 'un lecteur ne l’écrit pas');
      const saved = (await bob.request('PUT', `/api/documentation/nodes/${folder.id}/memo`, { memo: '  Guides pour les nouveaux  ' })).body.node as DocNodeDTO;
      assert.equal(saved.memo, 'Guides pour les nouveaux');
      const tree = (await vera.get(`/api/documentation/spaces/${spaceId}`)).body.nodes as DocNodeDTO[];
      assert.equal(tree.find((entry) => entry.id === folder.id)!.memo, 'Guides pour les nouveaux', 'visible de tous les membres');
    });

    it('garde les favoris de chacun, dans les espaces encore accessibles', async () => {
      const spaceId = await newSpace('Favoris');
      await bob.post(`/api/documentation/spaces/${spaceId}/members`, { userId: ids.vera, role: 'reader' });
      const first = await note(bob, spaceId, 'Favori', 'x');
      assert.equal((await eve.request('PUT', `/api/documentation/nodes/${first.id}/bookmark`)).status, 404, 'pas d’accès, pas de favori');
      const list = (await vera.request('PUT', `/api/documentation/nodes/${first.id}/bookmark`)).body.bookmarks;
      assert.deepEqual(list.map((entry: { path: string; spaceName: string }) => [entry.path, entry.spaceName]), [['Favori.md', 'Favoris']]);
      assert.deepEqual((await bob.get('/api/documentation/bookmarks')).body.bookmarks, [], 'propres à chacun');

      await bob.del(`/api/documentation/spaces/${spaceId}/members/${ids.vera}`);
      assert.deepEqual((await vera.get('/api/documentation/bookmarks')).body.bookmarks, [], 'disparaît avec l’accès');
      await bob.post(`/api/documentation/spaces/${spaceId}/members`, { userId: ids.vera, role: 'reader' });
      assert.equal((await vera.get('/api/documentation/bookmarks')).body.bookmarks.length, 1, 'et revient avec lui');
      await bob.del(`/api/documentation/nodes/${first.id}`);
      assert.deepEqual((await vera.get('/api/documentation/bookmarks')).body.bookmarks, [], 'un fichier à la corbeille n’y est plus');
    });

    it('active ou non le Markdown Obsidian, activé par défaut', async () => {
      const created = (await bob.post('/api/documentation/spaces', { name: 'Obsidian' })).body.space;
      assert.equal(created.obsidian, true);
      const plain = (await bob.post('/api/documentation/spaces', { name: 'Simple', obsidian: false })).body.space;
      assert.equal(plain.obsidian, false);
      assert.equal((await bob.patch(`/api/documentation/spaces/${created.id}`, { obsidian: false })).body.space.obsidian, false);
    });
  });

  describe('site web d’un espace', () => {
    const wiki = (client: TestClient | null, path: string) => (client ? client.get(`/api/wiki/${path}`) : fetch(`${app.base}/api/wiki/${path}`).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null), headers: response.headers })));

    it('ouvre un wiki aux membres, à des personnes choisies, ou à tous', async () => {
      const spaceId = await newSpace('Wiki Équipe');
      await bob.post(`/api/documentation/spaces/${spaceId}/members`, { userId: ids.vera, role: 'reader' });
      const page = await note(bob, spaceId, 'Accueil', '# Bienvenue');
      assert.equal((await vera.request('PUT', `/api/documentation/spaces/${spaceId}/site`, { visibility: 'public' })).status, 403, 'réservé aux propriétaires');

      const site = (await bob.request('PUT', `/api/documentation/spaces/${spaceId}/site`, { visibility: 'members' })).body.site;
      assert.match(site.slug, /^wiki-equipe-[a-f0-9]{10}$/);
      assert.deepEqual((await bob.get(`/api/documentation/spaces/${spaceId}`)).body.space.site, { slug: site.slug, visibility: 'members' });

      assert.equal((await wiki(null, site.slug)).status, 401, 'membres seulement : il faut un compte');
      assert.equal((await wiki(eve, site.slug)).status, 403);
      const tree = (await wiki(vera, site.slug)).body;
      assert.equal(tree.name, 'Wiki Équipe');
      assert.deepEqual(tree.nodes.map((node: { path: string }) => node.path), ['Accueil.md']);
      assert.equal((await wiki(vera, `${site.slug}/pages/${page.id}`)).body.content, '# Bienvenue');

      await bob.request('PUT', `/api/documentation/spaces/${spaceId}/site`, { visibility: 'people', people: [ids.eve] });
      assert.equal((await wiki(eve, site.slug)).status, 200, 'personne choisie, même hors de l’espace');
      assert.equal((await wiki(vera, site.slug)).status, 403, 'un membre non choisi n’y a plus accès');
      assert.equal((await wiki(bob, site.slug)).status, 200, 'les propriétaires toujours');

      await bob.request('PUT', `/api/documentation/spaces/${spaceId}/site`, { visibility: 'public' });
      const anonymous = await wiki(null, `${site.slug}/pages/${page.id}`);
      assert.equal(anonymous.status, 200, 'public : sans compte');
      assert.equal((await fetch(`${app.base}/api/wiki/${site.slug}`)).headers.get('x-robots-tag'), 'noindex, nofollow');
      assert.equal((await bob.get(`/api/documentation/spaces/${spaceId}/site`)).body.site.slug, site.slug, 'l’adresse ne change pas');
      assert.equal((await wiki(bob, site.slug)).body.editSpaceId, spaceId, 'un éditeur peut ouvrir la page dans l’espace');
      assert.equal((await wiki(vera, site.slug)).body.editSpaceId, null, 'pas un lecteur');
      assert.equal((await wiki(null, site.slug)).body.editSpaceId, null, 'ni un visiteur');

      const guide = await note(bob, spaceId, 'Guides/Démarrer', '# Démarrer\n\nLancer le serveur de démonstration.');
      const found = (await wiki(null, `${site.slug}/search?q=${encodeURIComponent('demonstration')}`)).body.results;
      assert.deepEqual(found, [{ id: guide.id, path: 'Guides/Démarrer.md', title: 'Démarrer', excerpt: 'Lancer le serveur de démonstration.' }], 'dans le texte, sans tenir compte des accents');
      assert.deepEqual((await wiki(null, `${site.slug}/search?q=acc`)).body.results.map((hit: { title: string }) => hit.title), ['Accueil'], 'par le titre');

      const other = await note(bob, await newSpace('Ailleurs'), 'Secret', 'non');
      assert.deepEqual((await wiki(null, `${site.slug}/search?q=secret`)).body.results, [], 'jamais hors de l’espace');
      assert.equal((await wiki(null, `${site.slug}/pages/${other.id}`)).status, 404, 'rien hors de l’espace');
      await bob.del(`/api/documentation/nodes/${page.id}`);
      assert.equal((await wiki(null, `${site.slug}/pages/${page.id}`)).status, 404, 'ni dans la corbeille');

      await bob.del(`/api/documentation/spaces/${spaceId}/site`);
      assert.equal((await wiki(null, site.slug)).status, 404, 'désactivé');
    });
  });

  describe('liens et rétroliens', () => {
    it('donne les liens d’une note et ce qui la cite, même renommée', async () => {
      const spaceId = await newSpace('Liens');
      const cible = await note(bob, spaceId, 'Guides/Cible', 'rien');
      const source = await note(bob, spaceId, 'Source', 'Voir [[Cible]] et [[Absente]]');
      const otherSpace = await newSpace('Autre espace');
      const far = await note(bob, otherSpace, 'Loin', `Cf. @[Cible](doc:${cible.id})`);
      const links = async (nodeId: number, client = bob) => (await client.get(`/api/documentation/nodes/${nodeId}/links`)).body as DocLinksDTO;

      const outgoing = await links(source.id);
      assert.deepEqual(outgoing.outgoing.notes.map((entry) => entry.id), [cible.id]);
      assert.deepEqual(outgoing.outgoing.broken, ['Absente']);
      assert.deepEqual((await links(cible.id)).backlinks.notes.map((entry) => entry.id).sort(), [source.id, far.id].sort());
      await bob.request('PUT', `/api/documentation/nodes/${far.id}/content`, { content: `Titre\n\n\`\`\`\n@[Cible](doc:${cible.id})\n\`\`\`\nCf. @[Cible](doc:${cible.id})\nRien\nEncore [[Cible]] ? Non, autre espace.` });
      assert.deepEqual((await links(cible.id)).backlinks.notes.find((entry) => entry.id === far.id)?.lines, [6], 'la ligne qui cite, hors bloc de code');
      assert.deepEqual((await links(cible.id)).backlinks.notes.find((entry) => entry.id === source.id)?.lines, [1]);

      await bob.patch(`/api/documentation/nodes/${cible.id}`, { path: 'Ailleurs/Cible' });
      assert.ok((await links(cible.id)).backlinks.notes.some((entry) => entry.id === source.id), 'un déplacement ne casse rien');

      await bob.post(`/api/documentation/spaces/${spaceId}/members`, { userId: ids.vera, role: 'reader' });
      assert.deepEqual((await links(cible.id, vera)).backlinks.notes.map((entry) => entry.id), [source.id], 'seulement ce que la personne peut voir');
    });

    it('compte les tickets qui mentionnent une note, et ceux qu’elle mentionne', async () => {
      const spaceId = await newSpace('Tickets');
      const node = await note(bob, spaceId, 'Note', '');
      const project = (await bob.post('/api/projects', { name: 'Liens doc', key: 'LID' })).body.project as { id: number; key: string };
      const inDescription = (await bob.post(`/api/projects/${project.id}/tickets`, { title: 'Par la description', description: `Lire @[Note](doc:${node.id})` })).body.ticket as { id: number; number: number };
      const inComment = (await bob.post(`/api/projects/${project.id}/tickets`, { title: 'Par un commentaire' })).body.ticket as { id: number };
      await bob.post(`/api/tickets/${inComment.id}/comments`, { body: `Voir @[Note](doc:${node.id})` });
      await bob.request('PUT', `/api/documentation/nodes/${node.id}/content`, { content: `Suite de @[LID-1](ticket:${inDescription.id})` });

      const links = (await bob.get(`/api/documentation/nodes/${node.id}/links`)).body as DocLinksDTO;
      assert.deepEqual(links.backlinks.tickets.map((entry) => entry.id).sort(), [inDescription.id, inComment.id].sort());
      assert.deepEqual(links.outgoing.tickets, [{ id: inDescription.id, projectId: project.id, key: `LID-${inDescription.number}`, title: 'Par la description' }]);
      await bob.post(`/api/documentation/spaces/${spaceId}/members`, { userId: ids.vera, role: 'reader' });
      const hidden = (await vera.get(`/api/documentation/nodes/${node.id}/links`)).body as DocLinksDTO;
      assert.deepEqual([hidden.backlinks.tickets, hidden.outgoing.tickets], [[], []], 'projet hors de portée');
    });
  });

  describe('recherche générale', () => {
    it('trouve les notes par leur titre puis leur texte, sans accent ni casse, dans les seuls espaces accessibles', async () => {
      const spaceId = await newSpace('Recherche');
      await note(bob, spaceId, 'Déploiement', 'rien à voir');
      const inText = await note(bob, spaceId, 'Autre', 'Introduction\n\nLe DÉPLOIEMENT se fait la nuit par @[Bob](user:1).');
      const search = async (client: TestClient, q: string) => (await client.get(`/api/search?q=${encodeURIComponent(q)}`)).body as SearchResultDTO;
      const result = await search(bob, 'deploiement');
      assert.deepEqual(result.docs.items.map((entry) => entry.title), ['Déploiement', 'Autre'], 'le titre d’abord');
      assert.equal(result.docs.items[1]!.excerpt, 'Le DÉPLOIEMENT se fait la nuit par Bob.');
      assert.equal(result.docs.items[0]!.excerpt, '');
      assert.equal(result.docs.items[1]!.spaceName, 'Recherche');
      assert.equal((await search(vera, 'deploiement')).docs.total, 0, 'hors de l’espace');
      await bob.del(`/api/documentation/nodes/${inText.id}`);
      assert.equal((await search(bob, 'deploiement')).docs.total, 1, 'pas la corbeille');
      assert.equal(((await bob.get('/api/search?q=deploiement&type=tickets')).body as SearchResultDTO).docs.total, 0);
    });

    it('rattrape l’index des notes écrites avant lui', async () => {
      const spaceId = await newSpace('Index');
      const node = await note(bob, spaceId, 'Ancienne', 'Un texte retrouvable @[Cible](doc:123)');
      app.running.ctx.db.run('UPDATE doc_nodes SET search_text = NULL, links = NULL WHERE id = ?', node.id);
      reindexDocs(app.running.ctx);
      assert.equal(((await bob.get('/api/search?q=retrouvable')).body as SearchResultDTO).docs.total, 1);
      assert.equal(app.running.ctx.db.get<{ links: string }>('SELECT links FROM doc_nodes WHERE id = ?', node.id)?.links, JSON.stringify({ paths: [], docs: [123], tickets: [], boards: [] }));
    });
  });

  describe('aperçu d’un ticket', () => {
    it('résume un ticket pour qui voit son projet', async () => {
      const project = (await bob.post('/api/projects', { name: 'Aperçu', key: 'APE' })).body.project as { id: number };
      const ticket = (await bob.post(`/api/projects/${project.id}/tickets`, { title: 'Un ticket', description: '**Important** : lire [ceci](a.md)' })).body.ticket as { id: number; number: number };
      const preview = (await bob.get(`/api/tickets/${ticket.id}/preview`)).body.preview as TicketPreviewDTO;
      assert.equal(preview.key, `APE-${ticket.number}`);
      assert.equal(preview.projectName, 'Aperçu');
      assert.equal(preview.excerpt, 'Important : lire ceci');
      assert.ok(preview.statusLabel);
      assert.equal((await vera.get(`/api/tickets/${ticket.id}/preview`)).status, 404, 'hors du projet');
    });
  });

  describe('collaboration en temps réel', () => {
    it('fusionne les écritures simultanées et les écrit sur le disque', async () => {
      const spaceId = await newSpace('Collaboration');
      await bob.post(`/api/documentation/spaces/${spaceId}/members`, { userId: ids.vera, role: 'editor' });
      const node = await note(bob, spaceId, 'partagé', 'Bonjour');
      const first = await joinRoom(bob, node.id);
      const second = await joinRoom(vera, node.id);
      assert.equal(first.text.toString(), 'Bonjour');
      assert.equal(second.text.toString(), 'Bonjour');
      assert.equal(first.sync.canWrite, true);

      // Écritures au même instant, chacun sur sa copie.
      first.text.insert(0, 'A ');
      second.text.insert(second.text.length, ' B');
      await until(() => first.text.toString() === 'A Bonjour B' && second.text.toString() === 'A Bonjour B');
      await until(() => fs.readFileSync(disk(spaceId, 'partagé.md'), 'utf8') === 'A Bonjour B');
      assert.equal(await contentOf(bob, node.id), 'A Bonjour B');

      // L'API passe par la salle : les personnes connectées voient le changement.
      await bob.request('PUT', `/api/documentation/nodes/${node.id}/content`, { content: 'A Bonjour B et API' });
      await until(() => first.text.toString() === 'A Bonjour B et API' && second.text.toString() === 'A Bonjour B et API');

      first.socket.close();
      second.socket.close();
      await until(async () => ((await bob.get(`/api/documentation/nodes/${node.id}/versions`)).body.versions as DocVersionDTO[]).length >= 2);
    });

    it('garde dans l’historique ce qui était tapé avant un remplacement', async () => {
      const spaceId = await newSpace('Remplacement');
      const { node } = (await bob.post(`/api/documentation/spaces/${spaceId}/nodes`, { path: 'Remplacée', kind: 'markdown', content: 'Départ' })).body;
      const { socket, doc, text } = await joinRoom(bob, node.id);
      doc.transact(() => text.insert(text.length, ' et la suite tapée'));
      await until(async () => (await bob.get(`/api/documentation/nodes/${node.id}`)).body.content === 'Départ et la suite tapée');
      await bob.request('PUT', `/api/documentation/nodes/${node.id}/content`, { content: 'Tout neuf' });
      const { versions } = (await bob.get(`/api/documentation/nodes/${node.id}/versions`)).body as { versions: DocVersionDTO[] };
      const texts = await Promise.all(versions.map(async (version) => (await bob.get(`/api/documentation/versions/${version.id}`)).body.content as string));
      assert.ok(texts.includes('Départ et la suite tapée'));
      socket.close();
    });

    it('note les auteurs dans l’historique à la fin de l’édition', async () => {
      const spaceId = await newSpace('Auteurs');
      const node = await note(bob, spaceId, 'texte', '');
      const session = await joinRoom(bob, node.id);
      session.text.insert(0, 'écrit à plusieurs');
      await until(() => fs.readFileSync(disk(spaceId, 'texte.md'), 'utf8') === 'écrit à plusieurs');
      session.socket.close();
      await until(async () => ((await bob.get(`/api/documentation/nodes/${node.id}/versions`)).body.versions as DocVersionDTO[])[0]?.origin === 'edit');
      const [latest] = (await bob.get(`/api/documentation/nodes/${node.id}/versions`)).body.versions as DocVersionDTO[];
      assert.deepEqual(latest!.authors, ['bob']);
    });

    it('un lecteur suit en direct mais ne peut rien écrire', async () => {
      const spaceId = await newSpace('Lecture');
      await bob.post(`/api/documentation/spaces/${spaceId}/members`, { userId: ids.vera, role: 'reader' });
      const node = await note(bob, spaceId, 'public', 'texte');
      const writer = await joinRoom(bob, node.id);
      const reader = await joinRoom(vera, node.id);
      assert.equal(reader.sync.canWrite, false);

      writer.text.insert(0, 'nouveau ');
      await until(() => reader.text.toString() === 'nouveau texte');

      reader.text.insert(0, 'pirate ');
      await reader.socket.waitFor((message) => message.t === 'doc.closed');
      assert.equal(writer.text.toString(), 'nouveau texte', 'le serveur refuse l’écriture');
      writer.socket.close();
      reader.socket.close();
    });

    it('refuse l’accès sans droits, et coupe ceux qui les perdent', async () => {
      const spaceId = await newSpace('Accès');
      const node = await note(bob, spaceId, 'privé', 'secret');
      const outsider = await eve.connect();
      outsider.send({ t: 'doc.join', nodeId: node.id, stateVector: bytesToBase64(new Y.Doc().transact(() => Y.encodeStateVector(new Y.Doc()))) });
      assert.equal(((await outsider.waitFor((message) => message.t === 'doc.closed')) as { reason: string }).reason, 'revoked');
      assert.ok(!outsider.messages.some((message) => message.t === 'doc.sync'), 'aucun contenu envoyé');
      outsider.close();

      await bob.post(`/api/documentation/spaces/${spaceId}/members`, { userId: ids.vera, role: 'editor' });
      const session = await joinRoom(vera, node.id);
      session.socket.send({ t: 'docs.watch', spaceId });
      await bob.del(`/api/documentation/spaces/${spaceId}/members/${ids.vera}`);
      await session.socket.waitFor((message) => message.t === 'docs.revoked');
      session.text.insert(0, 'trop tard ');
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(await contentOf(bob, node.id), 'secret');
      session.socket.close();
    });

    it('prévient quand l’arbre change, et quand un fichier ouvert est supprimé', async () => {
      const spaceId = await newSpace('Arbre');
      const node = await note(bob, spaceId, 'ouverte', 'x');
      const session = await joinRoom(bob, node.id);
      session.socket.send({ t: 'docs.watch', spaceId });
      await new Promise((resolve) => setTimeout(resolve, 30));
      await note(bob, spaceId, 'autre');
      const tree = (await session.socket.waitFor((message) => message.t === 'docs.tree')) as { nodes: DocNodeDTO[] };
      assert.deepEqual(tree.nodes.map((entry) => entry.path), ['autre.md', 'ouverte.md']);
      await bob.del(`/api/documentation/nodes/${node.id}`);
      assert.equal(((await session.socket.waitFor((message) => message.t === 'doc.closed')) as { reason: string }).reason, 'deleted');
      session.socket.close();
    });

    it('un client revenu après une coupure se raccorde sans dupliquer le texte', async () => {
      const spaceId = await newSpace('Reprise');
      const node = await note(bob, spaceId, 'reprise', 'base');
      const session = await joinRoom(bob, node.id);
      session.text.insert(4, ' un');
      await until(() => fs.readFileSync(disk(spaceId, 'reprise.md'), 'utf8') === 'base un');
      session.socket.close();
      await until(() => app.running.ctx.docRooms.currentText(node.id) === null);

      // Hors ligne : le document local garde ses modifications, puis repart avec son vecteur d'état.
      session.text.insert(session.text.length, ' deux');
      const again = await bob.connect();
      const offline = Y.encodeStateAsUpdate(session.doc);
      again.send({ t: 'doc.join', nodeId: node.id, stateVector: bytesToBase64(Y.encodeStateVector(session.doc)) });
      await again.waitFor((message) => message.t === 'doc.sync');
      again.send({ t: 'doc.update', nodeId: node.id, update: bytesToBase64(offline) });
      await until(() => fs.readFileSync(disk(spaceId, 'reprise.md'), 'utf8') === 'base un deux');
      again.close();
    });
  });
});
