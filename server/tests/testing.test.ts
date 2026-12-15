import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  testAttachmentLink,
  applyOps,
  countResults,
  emptyProcedure,
  itemNumbers,
  procedureMarkdown,
  runStatusOf,
  sanitizeOp,
  sanitizeProcedure,
  type TestChapter,
  type TestExportFile,
  type TestItem,
  type TestProcedure,
} from '../../shared/testing.ts';
import { strFromU8, unzipSync } from 'fflate';
import { Db } from '../db/database.ts';
import { migrate } from '../db/migrations.ts';
import { bootServer, type TestClient } from './helpers.ts';
import { formatDocTarget, mapLines, parseDocTarget, zoneLines, type TestDocZone } from '../../shared/testDocTargets.ts';

type Booted = Awaited<ReturnType<typeof bootServer>>;

const item = (id: string, action = `Faire ${id}`, expected = `Voir ${id}`): TestItem => ({ id, type: 'item', action, expected, media: [], expectedMedia: [], notes: [] });
const chapter = (id: string, title: string, steps: TestChapter['steps']): TestChapter => ({ id, title, intro: '', steps });

/** Une image PNG de 2 × 1 pixels. */
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000002000000010806000000f478d4fa0000000d49444154789c63f8cfc0f01f0005fe02fe0d8f6b3a0000000049454e44ae426082', 'hex');

async function until(check: () => boolean | Promise<boolean>, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('Délai dépassé');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('procédures de test : document et opérations', () => {
  it('nettoie une procédure quelconque : champs complétés, identifiants uniques, annotations bornées', () => {
    const doc = sanitizeProcedure({
      status: 'inconnu',
      chapters: [
        { id: 'c1', title: 'Connexion', steps: [{ type: 'item', id: 'i1', action: 'Ouvrir', media: [{ asset: 'a'.repeat(24), annotations: [{ type: 'arrow', x1: -1, y1: 0.5, x2: 2, y2: 0.25 }, { type: 'nope' }] }] }, { type: 'item', id: 'i1' }, { type: 'note', kind: 'warning', text: 'Attention' }] },
        'pas un chapitre',
      ],
    });
    assert.equal(doc.status, 'draft');
    assert.equal(doc.chapters.length, 1);
    const [first, second, note] = doc.chapters[0]!.steps;
    assert.equal(first!.id, 'i1');
    assert.notEqual(second!.id, 'i1', 'un identifiant en double est remplacé');
    assert.equal(note!.type, 'note');
    const media = (first as TestItem).media[0]!;
    assert.deepEqual(media.annotations, [{ id: media.annotations[0]!.id, type: 'arrow', x1: 0, y1: 0.5, x2: 1, y2: 0.25, color: 'red' }], 'coordonnées ramenées entre 0 et 1, annotation inconnue écartée');
  });

  it('applique les opérations sans toucher au reste, et de façon idempotente', () => {
    const base: TestProcedure = { ...emptyProcedure(), chapters: [chapter('c1', 'Un', [item('a'), item('b')]), chapter('c2', 'Deux', [item('c')])] };
    const ops = [
      sanitizeOp({ op: 'step.update', id: 'a', patch: { action: 'Cliquer sur Valider' } })!,
      sanitizeOp({ op: 'step.add', chapterId: 'c2', index: 0, step: item('d') })!,
      sanitizeOp({ op: 'step.move', id: 'b', chapterId: 'c2', index: 99 })!,
      sanitizeOp({ op: 'chapter.update', id: 'c2', patch: { title: 'Deuxième' } })!,
    ];
    const once = applyOps(base, ops);
    assert.deepEqual(applyOps(once, ops), once, 'rejouées, les mêmes opérations ne changent plus rien');
    assert.deepEqual(once.chapters.map((entry) => entry.steps.map((step) => step.id)), [['a'], ['d', 'c', 'b']]);
    assert.equal((once.chapters[0]!.steps[0] as TestItem).action, 'Cliquer sur Valider');
    assert.equal((once.chapters[0]!.steps[0] as TestItem).expected, 'Voir a', 'le reste de l’item est gardé');
    assert.equal(once.chapters[1]!.title, 'Deuxième');
    // Une cible disparue est ignorée.
    const removed = applyOps(once, [sanitizeOp({ op: 'step.remove', id: 'd' })!, sanitizeOp({ op: 'step.update', id: 'd', patch: { action: 'x' } })!]);
    assert.deepEqual(removed.chapters[1]!.steps.map((step) => step.id), ['c', 'b']);
    assert.equal(sanitizeOp({ op: 'step.update', id: '../x', patch: {} }), null, 'identifiant invalide refusé');
    assert.equal(sanitizeOp({ op: 'drop.table' }), null);
    assert.equal(base.chapters[0]!.steps.length, 2, 'la procédure de départ n’est pas modifiée');
  });

  it('numérote les items, compte les résultats et tire l’état d’une exécution', () => {
    const doc: TestProcedure = { ...emptyProcedure(), chapters: [chapter('c1', 'Un', [item('a'), { id: 'n', type: 'note', kind: 'info', text: 'Info' }, item('b')]), chapter('c2', 'Deux', [item('c')])] };
    assert.deepEqual([...itemNumbers(doc)], [['a', '1.1'], ['b', '1.2'], ['c', '2.1']], 'les notes ne comptent pas');
    const { counts, total } = countResults(doc, [{ itemId: 'a', status: 'passed' }, { itemId: 'b', status: 'skipped' }]);
    assert.equal(total, 3);
    assert.equal(runStatusOf(counts, total), 'running');
    assert.equal(runStatusOf(countResults(doc, [{ itemId: 'a', status: 'passed' }, { itemId: 'b', status: 'skipped' }, { itemId: 'c', status: 'passed' }]).counts, 3), 'passed');
    assert.equal(runStatusOf(countResults(doc, [{ itemId: 'a', status: 'blocked' }]).counts, 3), 'blocked');
    assert.equal(runStatusOf(countResults(doc, [{ itemId: 'a', status: 'blocked' }, { itemId: 'c', status: 'failed' }]).counts, 3), 'failed');
    assert.match(procedureMarkdown('Connexion', doc), /### 1\.2\n\n\*\*Action\*\* : Faire b/);
  });

  it('migration 43 : refait favoris, étiquettes d’espace et réactions sans rien perdre, une seule fois', () => {
    const db = new Db(':memory:');
    migrate(db, 42);
    const now = new Date().toISOString();
    db.run("INSERT INTO roles (scope, key, name, created_at) VALUES ('global', 'essai', 'Essai', ?)", now);
    const roleId = db.get<{ id: number }>("SELECT id FROM roles WHERE key = 'essai'")!.id;
    db.run("INSERT INTO users (email, name, password_hash, role_id, created_at, updated_at) VALUES ('a@a.fr', 'A', 'x', ?, ?, ?)", roleId, now, now);
    const userId = db.get<{ id: number }>("SELECT id FROM users WHERE email = 'a@a.fr'")!.id;
    db.run("INSERT INTO frozen_files (hash, mime, size, created_at) VALUES ('h1', 'application/json', 3, ?)", now);
    db.run("INSERT INTO space_snapshots (kind, space_id, name, space_name, manifest, created_at) VALUES ('docs', 1, 'v1', 'S', 'h1', ?)", now);
    db.run("INSERT INTO space_snapshot_files (snapshot_id, hash, ref, name) VALUES (1, 'h1', 'r', 'n')");
    db.run("INSERT INTO space_favorites (user_id, kind, space_id, created_at) VALUES (?, 'boards', 3, ?)", userId, now);
    db.run("INSERT INTO reactions (target_kind, target_id, user_id, emoji, created_at) VALUES ('doc', 5, ?, '👍', ?)", userId, now);
    assert.throws(() => db.run("INSERT INTO space_favorites (user_id, kind, space_id, created_at) VALUES (?, 'tests', 3, ?)", userId, now), /CHECK/);

    migrate(db);
    assert.equal(db.get<{ user_version: number }>('PRAGMA user_version')!.user_version, 44);
    assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM space_snapshot_files')!.n, 1, 'les fichiers des étiquettes sont gardés');
    assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM space_favorites')!.n, 1);
    assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM reactions')!.n, 1);
    db.run("INSERT INTO space_favorites (user_id, kind, space_id, created_at) VALUES (?, 'tests', 3, ?)", userId, now);
    db.run("INSERT INTO reactions (target_kind, target_id, user_id, emoji, created_at) VALUES ('test', 7, ?, '🎉', ?)", userId, now);
    db.run('DELETE FROM space_snapshots WHERE id = 1');
    assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM space_snapshot_files')!.n, 0, 'la suppression en cascade marche toujours');
    migrate(db);
    assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM space_favorites')!.n, 2, 'un second passage ne fait rien');
    db.close();
  });

  it('migration 44 : réglages des espaces (latest non, bouton « Créer un ticket » oui), une seule fois', () => {
    const db = new Db(':memory:');
    migrate(db, 43);
    const now = new Date().toISOString();
    db.run("INSERT INTO test_spaces (name, description, created_at, updated_at) VALUES ('Recette', '', ?, ?)", now, now);
    migrate(db);
    assert.equal(db.get<{ user_version: number }>('PRAGMA user_version')!.user_version, 44);
    assert.deepEqual({ ...db.get<{ allow_latest: number; failure_tickets: number }>('SELECT allow_latest, failure_tickets FROM test_spaces') }, { allow_latest: 0, failure_tickets: 1 }, 'l’espace existant garde son bouton');
    // Une base qui aurait déjà ces colonnes (branche de développement) passe sans erreur.
    db.exec('PRAGMA user_version = 43');
    migrate(db);
    assert.equal(db.get<{ user_version: number }>('PRAGMA user_version')!.user_version, 44);
    db.close();
  });
});

describe('module Tests (API)', () => {
  let app: Booted;
  let admin: TestClient;
  let bob: TestClient;
  let vera: TestClient;
  let eve: TestClient;
  const ids: Record<string, number> = {};

  before(async () => {
    app = await bootServer();
    admin = app.client();
    await admin.login('admin@admin.com', 'admin1234');
    const roles = (await admin.get('/api/admin/roles')).body.roles as Array<{ id: number; key: string; scope: string }>;
    const member = roles.find((role) => role.key === 'member' && role.scope === 'global')!.id;
    for (const name of ['bob', 'vera', 'eve']) ids[name] = (await admin.post('/api/admin/users', { email: `${name}@q.fr`, name, password: 'motdepasse1', roleId: member })).body.user.id;
    bob = app.client();
    await bob.login('bob@q.fr', 'motdepasse1');
    vera = app.client();
    await vera.login('vera@q.fr', 'motdepasse1');
    eve = app.client();
    await eve.login('eve@q.fr', 'motdepasse1');
  });

  after(async () => {
    await app.running.close();
  });

  it('crée un espace, ses membres et ses procédures, visibles des seuls membres', async () => {
    assert.equal((await bob.get('/api/app')).body.tests, true, 'module activé d’office');
    const created = await bob.post('/api/tests/spaces', { name: 'Recette', description: 'Recette du site' });
    assert.equal(created.status, 201);
    ids.space = created.body.space.id;
    assert.equal((await bob.post(`/api/tests/spaces/${ids.space}/members`, { userId: ids.vera, role: 'reader' })).status, 200);
    const node = await bob.post(`/api/tests/spaces/${ids.space}/nodes`, { path: 'Compte/Connexion', kind: 'procedure' });
    assert.equal(node.status, 201);
    ids.proc = node.body.node.id;
    const space = (await vera.get(`/api/tests/spaces/${ids.space}`)).body;
    assert.deepEqual(space.nodes.map((entry: { path: string; kind: string }) => `${entry.kind}:${entry.path}`), ['folder:Compte', 'procedure:Compte/Connexion']);
    assert.equal((await eve.get(`/api/tests/spaces/${ids.space}`)).status, 404, 'non-membre');
    assert.equal((await eve.get(`/api/tests/nodes/${ids.proc}`)).status, 404);
    assert.equal((await vera.post(`/api/tests/nodes/${ids.proc}/ops`, { ops: [{ op: 'meta', patch: { status: 'review' } }] })).status, 403, 'une lectrice ne modifie pas');
  });

  it('modifie la procédure item par item : deux personnes sur deux items, rien ne se perd', async () => {
    await bob.put(`/api/tests/spaces/${ids.space}/members/${ids.vera}`, { role: 'editor' });
    const first = await bob.post(`/api/tests/nodes/${ids.proc}/ops`, {
      ops: [
        { op: 'chapter.add', index: 0, chapter: { id: 'ch1', title: 'Se connecter', intro: '', steps: [item('it1'), item('it2')] } },
        { op: 'meta', patch: { description: 'Vérifier la connexion', priority: 'high' } },
      ],
    });
    assert.equal(first.status, 200);
    const revision = first.body.revision as number;
    const [a, b] = await Promise.all([
      bob.post(`/api/tests/nodes/${ids.proc}/ops`, { ops: [{ op: 'step.update', id: 'it1', patch: { action: 'Saisir l’adresse @[vera](user:2)' } }] }),
      vera.post(`/api/tests/nodes/${ids.proc}/ops`, { ops: [{ op: 'step.update', id: 'it2', patch: { expected: 'Le tableau de bord s’affiche' } }] }),
    ]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    const read = (await bob.get(`/api/tests/nodes/${ids.proc}`)).body;
    assert.equal(read.revision, revision + 2);
    const steps = read.procedure.chapters[0].steps as TestItem[];
    assert.equal(steps[0]!.action, 'Saisir l’adresse @[vera](user:2)');
    assert.equal(steps[1]!.expected, 'Le tableau de bord s’affiche');
    assert.equal(read.node.priority, 'high');
    assert.equal(read.node.itemCount, 2);
    assert.equal((await bob.post(`/api/tests/nodes/${ids.proc}/ops`, { ops: [{ op: 'nimporte' }] })).status, 400);
  });

  it('diffuse les opérations et dit qui modifie quoi', async () => {
    const socket = await vera.connect();
    socket.send({ t: 'tests.watch', spaceId: ids.space });
    await until(() => socket.messages.some((message) => message.t === 'tests.presence'));
    const bobSocket = await bob.connect();
    bobSocket.send({ t: 'tests.watch', spaceId: ids.space });
    await until(() => bobSocket.messages.some((message) => message.t === 'tests.presence'));
    bobSocket.send({ t: 'tests.focus', nodeId: ids.proc, target: 'it1' });
    await until(() => socket.messages.some((message) => message.t === 'tests.presence' && message.editors.some((editor) => editor.userId === ids.bob && editor.target === 'it1')));
    await bob.post(`/api/tests/nodes/${ids.proc}/ops`, { ops: [{ op: 'step.update', id: 'it1', patch: { expected: 'Connecté' } }] });
    await until(() => socket.messages.some((message) => message.t === 'tests.ops' && message.nodeId === ids.proc && message.ops.length === 1));
    const ops = socket.messages.find((message) => message.t === 'tests.ops' && message.nodeId === ids.proc);
    assert.equal(ops?.t === 'tests.ops' ? ops.actorId : null, ids.bob);
    bobSocket.close();
    await until(() => socket.messages.some((message) => message.t === 'tests.presence' && message.editors.length === 0));
    socket.close();
  });

  it('garde un historique, étiquette une version et y revient', async () => {
    const history = (await bob.get(`/api/tests/nodes/${ids.proc}/versions`)).body;
    assert.ok(history.versions.length >= 1);
    const tagged = await bob.post(`/api/tests/nodes/${ids.proc}/tags`, { name: 'Validée v1' });
    assert.equal(tagged.status, 201);
    assert.equal(tagged.body.version.tag, 'Validée v1');
    await bob.post(`/api/tests/nodes/${ids.proc}/ops`, { ops: [{ op: 'chapter.remove', id: 'ch1' }] });
    assert.equal((await bob.get(`/api/tests/nodes/${ids.proc}`)).body.procedure.chapters.length, 0);
    const restored = await bob.post(`/api/tests/nodes/${ids.proc}/versions/${tagged.body.version.id}/restore`);
    assert.equal(restored.status, 200);
    assert.equal(restored.body.procedure.chapters[0].steps.length, 2);
    assert.equal((await bob.post(`/api/tests/nodes/${ids.proc}/tags`, { name: 'validée V1' })).status, 409, 'nom déjà pris (sans tenir compte de la casse)');
  });

  it('range les images de l’espace, lisibles par ses seuls membres', async () => {
    const sent = await bob.raw('POST', `/api/tests/spaces/${ids.space}/assets`, PNG, { 'Content-Type': 'image/png', 'X-File-Name': encodeURIComponent('écran.png') });
    assert.equal(sent.status, 201);
    assert.equal(sent.json.asset.width, 2);
    assert.equal(sent.json.asset.height, 1);
    const key = sent.json.asset.key as string;
    assert.equal((await vera.raw('GET', `/api/test-assets/${key}`)).status, 200);
    assert.equal((await eve.raw('GET', `/api/test-assets/${key}`)).status, 404);
    assert.equal((await bob.raw('POST', `/api/tests/spaces/${ids.space}/assets`, Buffer.from('pas une image'), { 'Content-Type': 'text/plain' })).status, 400);
    const ops = await bob.post(`/api/tests/nodes/${ids.proc}/ops`, {
      ops: [{ op: 'step.update', id: 'it1', patch: { media: [{ id: 'm1', asset: key, name: 'écran.png', mime: 'image/png', width: 2, height: 1, caption: 'Le bouton', annotations: [{ id: 'z1', type: 'rect', x: 0.1, y: 0.1, w: 0.5, h: 0.5, color: 'red' }] }] } }],
    });
    assert.equal(ops.status, 200);
    const media = (await bob.get(`/api/tests/nodes/${ids.proc}`)).body.procedure.chapters[0].steps[0].media;
    assert.equal(media[0].annotations[0].type, 'rect');
  });

  it('commente un item, notifie la personne mentionnée et réagit', async () => {
    const comment = await vera.post(`/api/tests/nodes/${ids.proc}/comments`, { body: `À revoir @[bob](user:${ids.bob})`, target: 'it2' });
    assert.equal(comment.status, 201);
    const notes = (await bob.get('/api/me/notifications')).body.notifications as Array<{ test: { nodeId: number } | null }>;
    assert.ok(notes.some((note) => note.test?.nodeId === ids.proc), 'bob est notifié');
    const reply = await bob.post(`/api/tests/nodes/${ids.proc}/comments`, { body: 'Corrigé', parentId: comment.body.comment.id });
    assert.equal(reply.body.comment.target, 'it2', 'une réponse suit sa cible');
    assert.equal((await bob.patch(`/api/tests/comments/${comment.body.comment.id}`, { resolved: true })).body.comment.resolvedBy, ids.bob);
    assert.equal((await eve.post(`/api/tests/nodes/${ids.proc}/comments`, { body: 'Intrus' })).status, 404);
    const reactions = await vera.put(`/api/tests/nodes/${ids.proc}/reactions`, { emoji: '🧪' });
    assert.deepEqual(reactions.body.reactions, [{ emoji: '🧪', userIds: [ids.vera] }]);
    assert.equal((await vera.put(`/api/tests/comments/${reply.body.comment.id}`, {})).status, 404, 'route inconnue');
  });

  it('crée une campagne liée à une livraison, la passe et suit les résultats', async () => {
    const project = (await bob.post('/api/projects', { name: 'Site', key: 'QA' })).body.project.id as number;
    const delivery = (await bob.post(`/api/projects/${project}/deliveries`, { name: 'v2.3', startDate: '2026-12-01', endDate: '2026-12-20' })).body.delivery.id as number;
    assert.equal((await vera.post(`/api/tests/spaces/${ids.space}/campaigns`, { name: 'Recette v2.3', deliveryId: delivery })).status, 400, 'vera ne voit pas le projet');
    const created = await bob.post(`/api/tests/spaces/${ids.space}/campaigns`, { name: 'Recette v2.3', version: '2.3.0', deliveryId: delivery, nodeIds: [ids.proc], assigneeId: ids.vera });
    assert.equal(created.status, 201);
    assert.equal(created.body.campaign.delivery.name, 'v2.3');
    assert.equal(created.body.runs.length, 1);
    const run = created.body.runs[0];
    assert.equal(run.total, 2);
    assert.equal(run.status, 'todo');
    // Vera, lectrice mais testeuse assignée, pose ses résultats.
    await bob.put(`/api/tests/spaces/${ids.space}/members/${ids.vera}`, { role: 'reader' });
    const passed = await vera.put(`/api/tests/runs/${run.id}/results/it1`, { status: 'passed' });
    assert.equal(passed.status, 200);
    assert.equal(passed.body.run.status, 'running');
    assert.ok(passed.body.run.startedAt);
    const failed = await vera.put(`/api/tests/runs/${run.id}/results/it2`, { status: 'failed', comment: 'Erreur 500' });
    assert.equal(failed.body.run.status, 'failed');
    assert.ok(failed.body.run.finishedAt, 'plus rien à passer');
    assert.equal((await vera.put(`/api/tests/runs/${run.id}/results/inconnu`, { status: 'passed' })).status, 404);
    const campaign = (await bob.get(`/api/tests/campaigns/${created.body.campaign.id}`)).body.campaign;
    assert.equal(campaign.status, 'running', 'la campagne a démarré');
    assert.deepEqual([campaign.counts.passed, campaign.counts.failed, campaign.total], [1, 1, 2]);
    assert.equal((await bob.get(`/api/tests/deliveries/${delivery}/campaigns`)).body.campaigns.length, 1);
    assert.equal((await eve.get(`/api/tests/deliveries/${delivery}/campaigns`)).body.campaigns.length, 0);
    const tree = (await bob.get(`/api/tests/spaces/${ids.space}`)).body.nodes.find((node: { id: number }) => node.id === ids.proc);
    assert.equal(tree.lastRun.status, 'failed', 'l’arbre montre le dernier passage');
    // Une autre personne non assignée et lectrice ne pose rien.
    await bob.post(`/api/tests/spaces/${ids.space}/members`, { userId: ids.eve, role: 'reader' });
    assert.equal((await eve.put(`/api/tests/runs/${run.id}/results/it1`, { status: 'failed' })).status, 403);

    // Réglage de l'espace : sans le bouton « Créer un ticket », un résultat ne prend plus de nouveau ticket.
    const ticket = (await bob.post(`/api/projects/${project}/tickets`, { title: 'Erreur 500' })).body.ticket.id as number;
    const space = (await bob.patch(`/api/tests/spaces/${ids.space}`, { failureTickets: false })).body.space;
    assert.deepEqual([space.failureTickets, space.allowLatest], [false, false]);
    assert.equal((await vera.put(`/api/tests/runs/${run.id}/results/it2`, { ticketIds: [ticket] })).status, 403);
    assert.equal((await vera.patch(`/api/tests/spaces/${ids.space}`, { failureTickets: true })).status, 403, 'réglage du propriétaire');
    await bob.patch(`/api/tests/spaces/${ids.space}`, { failureTickets: true });
    assert.deepEqual((await vera.put(`/api/tests/runs/${run.id}/results/it2`, { ticketIds: [ticket] })).body.result.ticketIds, [ticket]);
    ids.run = run.id;
  });

  it('reprend la dernière version d’une procédure dans une exécution, en gardant les résultats restés', async () => {
    await bob.post(`/api/tests/nodes/${ids.proc}/ops`, { ops: [{ op: 'step.remove', id: 'it2' }, { op: 'step.add', chapterId: 'ch1', index: 1, step: item('it3') }] });
    const refreshed = await bob.post(`/api/tests/runs/${ids.run}/refresh`);
    assert.equal(refreshed.status, 200);
    assert.deepEqual(refreshed.body.results.map((result: { itemId: string }) => result.itemId), ['it1']);
    assert.equal(refreshed.body.run.status, 'running');
    assert.equal(refreshed.body.run.total, 2);
  });

  it('relie procédures, notes et tickets dans les deux sens, jusque dans le graphe', async () => {
    const project = (await bob.get('/api/projects')).body.projects.find((entry: { key: string }) => entry.key === 'QA').id as number;
    const ticket = (await bob.post(`/api/projects/${project}/tickets`, { title: 'Connexion par lien magique' })).body.ticket;
    await admin.put('/api/admin/documentation', { enabled: true });
    const docSpace = (await bob.post('/api/documentation/spaces', { name: 'Spécifications' })).body.space.id as number;
    const note = (await bob.post(`/api/documentation/spaces/${docSpace}/nodes`, { path: 'Connexion', content: `# Connexion\n\nÀ vérifier par @[Connexion](test:${ids.proc}#i:it1).` })).body.node.id as number;
    // La procédure cite la note et couvre le ticket.
    await bob.post(`/api/tests/nodes/${ids.proc}/ops`, { ops: [{ op: 'meta', patch: { requirements: [ticket.id], description: `Selon @[Connexion](doc:${note})` } }] });

    const links = (await bob.get(`/api/tests/nodes/${ids.proc}/links`)).body;
    assert.deepEqual(links.backlinks.notes.map((entry: { id: number }) => entry.id), [note], 'la note qui cite la procédure');
    assert.deepEqual(links.outgoing.notes.map((entry: { id: number }) => entry.id), [note]);
    assert.deepEqual(links.outgoing.tickets.map((entry: { id: number }) => entry.id), [ticket.id], 'l’exigence couverte');

    const noteLinks = (await bob.get(`/api/documentation/nodes/${note}/links`)).body;
    assert.deepEqual(noteLinks.outgoing.tests.map((entry: { id: number }) => entry.id), [ids.proc], 'la note cite la procédure');
    assert.deepEqual(noteLinks.backlinks.tests.map((entry: { id: number }) => entry.id), [ids.proc]);
    const ticketLinks = (await bob.get(`/api/tickets/${ticket.id}/links`)).body;
    assert.deepEqual(ticketLinks.backlinks.tests.map((entry: { id: number; covers?: boolean }) => [entry.id, entry.covers]), [[ids.proc, true]], 'le ticket montre le test qui le couvre');

    const graph = (await bob.get(`/api/graph?scope=test&id=${ids.proc}`)).body.graph;
    const edges = graph.edges.map((edge: { source: string; target: string; kind: string }) => `${edge.source}>${edge.target}:${edge.kind}`);
    assert.ok(edges.includes(`test:${ids.proc}>ticket:${ticket.id}:covers`));
    assert.ok(edges.includes(`test:${ids.proc}>doc:${note}:mention`));
    assert.ok(edges.includes(`doc:${note}>test:${ids.proc}:mention`));
    const space = (await bob.get(`/api/graph?scope=testSpace&id=${ids.space}`)).body.graph;
    assert.ok(space.nodes.some((node: { id: string; inScope: boolean; testStatus?: string }) => node.id === `test:${ids.proc}` && node.inScope && node.testStatus));
    // Vera ne voit pas la note ni le ticket : ni lien, ni point.
    const hidden = (await vera.get(`/api/tests/nodes/${ids.proc}/links`)).body;
    assert.deepEqual([hidden.backlinks.notes.length, hidden.outgoing.tickets.length], [0, 0]);
    assert.deepEqual((await vera.get(`/api/graph?scope=test&id=${ids.proc}`)).body.graph.edges, []);
  });

  it('couvre une note à une version étiquetée, sur des zones ; latest seulement si l’espace le permet', async () => {
    const docSpace = (await bob.get('/api/documentation/spaces')).body.spaces.find((entry: { name: string }) => entry.name === 'Spécifications').id as number;
    const spec = `# Spec\n\nIntro\n\n## Connexion\n\nLigne A\n\n<div id="EX-12">\nExigence douze\n</div>\n\n## Paiement\n\nFin`;
    const note = (await bob.post(`/api/documentation/spaces/${docSpace}/nodes`, { path: 'spec', content: spec })).body.node.id as number;
    const tagged = await bob.post(`/api/documentation/nodes/${note}/tags`, { name: 'v1' });
    assert.equal(tagged.status, 201, JSON.stringify(tagged.body));
    const versionId = tagged.body.version.id as number;
    const ops = (docRequirements: unknown[]) => bob.post(`/api/tests/nodes/${ids.proc}/ops`, { ops: [{ op: 'meta', patch: { docRequirements } }] });

    const zones: TestDocZone[] = [{ kind: 'lines', from: 3, to: 5 }, { kind: 'heading', level: 2, title: 'Connexion' }, { kind: 'element', id: 'EX-12' }];
    assert.equal((await ops([{ id: 'dr1', nodeId: note, versionId, zones }])).status, 200);
    const stored = (await bob.get(`/api/tests/nodes/${ids.proc}`)).body.procedure.docRequirements;
    assert.deepEqual(stored, [{ id: 'dr1', nodeId: note, versionId, zones }]);
    // Les zones se retrouvent dans le texte de la version : lignes, chapitre (jusqu'au suivant), balise.
    assert.equal(formatDocTarget('spec', 'v1', zones), 'spec:v1:l3-5,##Connexion,<EX-12>');
    assert.deepEqual(parseDocTarget('spec:v1:l3-5, ##Connexion ,<EX-12>'), { name: 'spec', tag: 'v1', zones });
    assert.deepEqual(zoneLines(spec, zones[1] as TestDocZone), { from: 5, to: 11 });
    assert.deepEqual(zoneLines(spec, zones[2] as TestDocZone), { from: 9, to: 11 });
    assert.equal(zoneLines(spec, { kind: 'heading', level: null, title: 'Absent' }), null);

    // Une version non étiquetée, ou latest dans un espace qui l'interdit : refusé.
    const plain = (await bob.get(`/api/documentation/nodes/${note}/versions`)).body.versions.find((entry: { id: number; tag: string | null }) => !entry.tag);
    if (plain) assert.equal((await ops([...stored, { id: 'dr2', nodeId: note, versionId: plain.id, zones: [] }])).status, 400);
    const latest = await ops([...stored, { id: 'dr3', nodeId: note, versionId: null, zones: [] }]);
    assert.equal(latest.status, 400);
    assert.match(latest.body.error.message, /latest/);
    await bob.patch(`/api/tests/spaces/${ids.space}`, { allowLatest: true });
    assert.equal((await ops([...stored, { id: 'dr3', nodeId: note, versionId: null, zones: [] }])).status, 200);
    // Le réglage repasse à non : l'exigence déjà là reste, les autres modifications passent.
    await bob.patch(`/api/tests/spaces/${ids.space}`, { allowLatest: false });
    assert.equal((await bob.post(`/api/tests/nodes/${ids.proc}/ops`, { ops: [{ op: 'meta', patch: { description: 'Toujours là' } }] })).status, 200);
    // Une note qu'on ne peut pas lire : refusée.
    const hidden = (await admin.post('/api/documentation/spaces', { name: 'Privé' })).body.space.id as number;
    const secret = (await admin.post(`/api/documentation/spaces/${hidden}/nodes`, { path: 'secret', content: 'x' })).body.node.id as number;
    assert.equal((await ops([{ id: 'dr4', nodeId: secret, versionId: null, zones: [] }])).status, 400);

    // Vue couverture de la note : la procédure, son dernier passage, et ses exigences sur la note (version, zones).
    const coverage = (await bob.get(`/api/documentation/nodes/${note}/coverage`)).body.procedures;
    assert.deepEqual(
      coverage.map((entry: { id: number; requirements: unknown }) => [entry.id, entry.requirements]),
      [[ids.proc, [{ versionId, tag: 'v1', zones }, { versionId: null, tag: null, zones: [] }]]],
    );
    assert.deepEqual((await eve.get(`/api/documentation/nodes/${note}/coverage`)).status, 404, 'note hors de portée');
    // Les lignes d'une version suivent le texte qui a changé depuis.
    const edited = spec.replace('Intro', 'Intro\nNouvelle ligne');
    assert.deepEqual(mapLines(spec, edited, { from: 5, to: 7 }), { from: 6, to: 8 });
    assert.equal(mapLines(spec, spec.split('\n').filter((_line, index) => index !== 2).join('\n'), { from: 3, to: 3 }), null, 'une ligne retirée ne se retrouve pas');

    // La note montre le test qui la couvre ; le graphe aussi.
    const noteLinks = (await bob.get(`/api/documentation/nodes/${note}/links`)).body;
    assert.deepEqual(noteLinks.backlinks.tests.map((entry: { id: number; covers?: boolean }) => [entry.id, entry.covers]), [[ids.proc, true]]);
    const edges = (await bob.get(`/api/graph?scope=test&id=${ids.proc}`)).body.graph.edges.map((edge: { source: string; target: string; kind: string }) => `${edge.source}>${edge.target}:${edge.kind}`);
    assert.ok(edges.includes(`test:${ids.proc}>doc:${note}:covers`));
    await ops([]);
  });

  it('joint des fichiers à une procédure et sépare les images de l’action et du résultat attendu', async () => {
    // Un espace à part : les tests suivants comptent les fichiers et procédures de l'espace principal.
    const spaceId = (await bob.post('/api/tests/spaces', { name: 'Pièces jointes' })).body.space.id as number;
    await bob.post(`/api/tests/spaces/${spaceId}/members`, { userId: ids.vera, role: 'reader' });
    const procedure = { ...emptyProcedure(), chapters: [chapter('ch1', 'Import', [item('it1')])] };
    const proc = (await bob.post(`/api/tests/spaces/${spaceId}/nodes`, { path: 'Import', kind: 'procedure', procedure })).body.node.id as number;
    const csv = Buffer.from('nom;valeur\nA;1\n');
    assert.equal((await vera.raw('POST', `/api/tests/spaces/${spaceId}/assets?kind=file`, csv, { 'Content-Type': 'application/octet-stream', 'X-File-Name': 'jeu.csv' })).status, 403, 'un lecteur ne joint pas de fichier');
    const file = (await bob.raw('POST', `/api/tests/spaces/${spaceId}/assets?kind=file`, csv, { 'Content-Type': 'application/octet-stream', 'X-File-Name': 'jeu.csv' })).json.asset;
    assert.equal(file.mime, 'application/octet-stream');
    assert.equal((await bob.raw('POST', `/api/tests/spaces/${spaceId}/assets`, csv, { 'Content-Type': 'application/octet-stream', 'X-File-Name': 'jeu.csv' })).status, 400, 'sans kind=file, une image seulement');
    const pdf = (await bob.raw('POST', `/api/tests/spaces/${spaceId}/assets?kind=file`, Buffer.from('%PDF-1.4\n%%EOF'), { 'Content-Type': 'application/pdf', 'X-File-Name': 'plan.pdf' })).json.asset;
    assert.equal(pdf.mime, 'application/pdf');
    const download = await bob.raw('GET', `/api/test-assets/${file.key}`);
    assert.equal(download.headers.get('content-type'), 'application/octet-stream');
    assert.match(download.headers.get('content-disposition') ?? '', /^attachment/);
    const opened = await bob.raw('GET', `/api/test-assets/${pdf.key}`);
    assert.match(opened.headers.get('content-disposition') ?? '', /^inline/);
    assert.equal(opened.headers.get('content-security-policy'), null, 'le lecteur PDF du navigateur marche');

    const image = (await bob.raw('POST', `/api/tests/spaces/${spaceId}/assets`, PNG, { 'Content-Type': 'image/png', 'X-File-Name': 'ok.png' })).json.asset;
    const shot = { id: 'm9', asset: image.key, name: 'ok.png', mime: 'image/png', width: 2, height: 1, caption: 'Écran attendu', annotations: [] };
    const link = testAttachmentLink({ asset: file.key, name: 'jeu.csv' });
    const saved = await bob.post(`/api/tests/nodes/${proc}/ops`, {
      ops: [
        { op: 'meta', patch: { attachments: [{ id: 'f1', asset: file.key, name: 'jeu.csv', mime: file.mime, size: file.size }, { id: 'f2', asset: pdf.key, name: 'plan.pdf', mime: pdf.mime, size: pdf.size }] } },
        { op: 'step.update', id: 'it1', patch: { action: `Importer ${link}`, expectedMedia: [shot] } },
      ],
    });
    assert.equal(saved.status, 200);
    const doc = (await bob.get(`/api/tests/nodes/${proc}`)).body.procedure;
    assert.deepEqual(doc.attachments.map((entry: { name: string }) => entry.name), ['jeu.csv', 'plan.pdf']);
    const step = doc.chapters[0].steps.find((entry: { id: string }) => entry.id === 'it1');
    assert.deepEqual([step.media.length, step.expectedMedia.length, step.expectedMedia[0].caption], [0, 1, 'Écran attendu'], 'l’image va au résultat attendu');

    // Export puis import : fichiers rangés sous de nouvelles clés, et les liens des textes les suivent.
    const exported = await bob.raw('GET', `/api/tests/nodes/${proc}/export`);
    const files = unzipSync(new Uint8Array(exported.bytes));
    assert.ok(Object.keys(files).some((name) => name.startsWith('files/') && name.endsWith('.csv')), 'la pièce jointe est dans l’archive');
    const imported = await bob.raw('POST', `/api/tests/spaces/${spaceId}/import?folder=Copie`, Buffer.from(exported.bytes), { 'Content-Type': 'application/zip' });
    assert.equal(imported.status, 200, JSON.stringify(imported.json));
    const copyId = (imported.json as { nodes: Array<{ id: number; kind: string }> }).nodes.find((entry) => entry.kind === 'procedure')!.id;
    const copy = (await bob.get(`/api/tests/nodes/${copyId}`)).body.procedure;
    const newKey = copy.attachments.find((entry: { name: string }) => entry.name === 'jeu.csv').asset as string;
    assert.notEqual(newKey, file.key);
    assert.equal(copy.chapters[0].steps[0].action, `Importer [jeu.csv](/api/test-assets/${newKey})`);
    assert.equal(copy.chapters[0].steps[0].expectedMedia.length, 1);
    assert.equal(step.action, `Importer [jeu.csv](/api/test-assets/${file.key})`);
  });

  it('exporte en .zip (JSON lisible, images, Markdown) et réimporte dans un espace ou un nouvel espace', async () => {
    const exported = await bob.raw('GET', `/api/tests/spaces/${ids.space}/export`);
    assert.equal(exported.status, 200);
    assert.equal(exported.headers.get('content-type'), 'application/zip');
    const files = unzipSync(new Uint8Array(exported.bytes));
    const content = JSON.parse(strFromU8(files['fastboard-tests.json']!)) as TestExportFile;
    assert.equal(content.format, 'fastboard-tests');
    assert.equal(content.scope, 'space');
    assert.deepEqual(content.nodes.map((node) => `${node.kind}:${node.path}`), ['folder:Compte', 'procedure:Compte/Connexion']);
    const media = (content.nodes[1]!.procedure!.chapters[0]!.steps[0] as TestItem).media[0]!;
    const asset = content.assets.find((entry) => entry.key === media.asset)!;
    assert.deepEqual(Buffer.from(files[asset.file]!), PNG, 'l’image est dans l’archive');
    assert.equal(content.campaigns?.[0]?.name, 'Recette v2.3', 'les campagnes sont gardées pour mémoire');
    assert.equal(content.campaigns?.[0]?.runs[0]?.results[0]?.status, 'passed');
    assert.ok(strFromU8(files['procedures/Compte/Connexion.md']!).startsWith('# Connexion'), 'la procédure se lit aussi en Markdown');
    assert.equal((await eve.raw('GET', `/api/tests/nodes/${ids.proc}/export`)).status, 200, 'une lectrice exporte');

    // Réimport dans le même espace : un nouveau nom, une nouvelle image, le reste identique.
    assert.equal((await vera.raw('POST', `/api/tests/spaces/${ids.space}/import`, exported.bytes, { 'Content-Type': 'application/zip' })).status, 403);
    const imported = await bob.raw('POST', `/api/tests/spaces/${ids.space}/import?folder=Import`, exported.bytes, { 'Content-Type': 'application/zip' });
    assert.equal(imported.status, 200);
    assert.deepEqual(imported.json.nodes.map((node: { kind: string; path: string }) => `${node.kind}:${node.path}`), ['folder:Import/Compte', 'procedure:Import/Compte/Connexion']);
    assert.equal(imported.json.assets, 1);
    const copy = (await bob.get(`/api/tests/nodes/${imported.json.nodes[1].id}`)).body.procedure;
    const copied = copy.chapters[0].steps[0].media[0];
    assert.notEqual(copied.asset, media.asset, 'l’image a sa propre clé');
    assert.deepEqual(copied.annotations, media.annotations, 'avec ses annotations');
    assert.equal((await bob.raw('GET', `/api/test-assets/${copied.asset}`)).status, 200);

    // Une procédure seule, deux fois : « (2) ».
    const single = await bob.raw('GET', `/api/tests/nodes/${ids.proc}/export`);
    const again = await bob.raw('POST', `/api/tests/spaces/${ids.space}/import`, single.bytes, { 'Content-Type': 'application/zip' });
    assert.deepEqual(again.json.nodes.map((node: { path: string }) => node.path), ['Compte/Connexion (2)']);

    // Nouvel espace tiré de l'archive.
    const eveSpace = await eve.raw('POST', '/api/tests/import', exported.bytes, { 'Content-Type': 'application/zip' });
    assert.equal(eveSpace.status, 201, 'tests.create : tout membre crée un espace');
    assert.equal(eveSpace.json.space.name, 'Recette', 'le nom de l’export');
    assert.equal((await eve.del(`/api/tests/spaces/${eveSpace.json.space.id}`)).status, 200);
    const created = await bob.raw('POST', '/api/tests/import?name=Copie', exported.bytes, { 'Content-Type': 'application/zip' });
    assert.equal(created.status, 201);
    assert.equal(created.json.space.name, 'Copie');
    assert.equal(created.json.nodes.length, 2);
    await bob.del(`/api/tests/spaces/${created.json.space.id}`);
    assert.equal((await bob.raw('POST', '/api/tests/import', Buffer.from('pas un zip'), { 'Content-Type': 'application/zip' })).status, 400);
    for (const node of [...imported.json.nodes.slice().reverse(), ...again.json.nodes]) await bob.del(`/api/tests/nodes/${node.id}`);
  });

  it('pose une étiquette d’espace, la télécharge et en tire un nouvel espace', async () => {
    const created = await bob.post('/api/snapshots', { kind: 'tests', spaceId: ids.space, name: 'Recette v2.3' });
    assert.equal(created.status, 201);
    const snapshot = created.body.snapshot;
    assert.equal(snapshot.items, 1, 'une procédure');
    assert.equal((await vera.post('/api/snapshots', { kind: 'tests', spaceId: ids.space, name: 'Autre' })).status, 403, 'une lectrice n’étiquette pas');
    assert.equal((await app.client().get(`/api/snapshots/${snapshot.id}`)).status, 401);
    const read = (await vera.get(`/api/snapshots/${snapshot.id}`)).body.content;
    assert.equal(read.kind, 'tests');
    assert.equal(read.files.length, 1, 'l’image est figée');
    const frozen = (await vera.get(`/api/snapshots/${snapshot.id}/files/${read.file}`)).body as TestExportFile;
    assert.equal(frozen.nodes.find((node) => node.kind === 'procedure')?.path, 'Compte/Connexion');

    // L'espace change ensuite : l'étiquette, non.
    await bob.post(`/api/tests/nodes/${ids.proc}/ops`, { ops: [{ op: 'step.update', id: 'it1', patch: { action: 'Changée après l’étiquette' } }] });
    const again = (await vera.get(`/api/snapshots/${snapshot.id}/files/${read.file}`)).body as TestExportFile;
    assert.notEqual((again.nodes.find((node) => node.kind === 'procedure')!.procedure!.chapters[0]!.steps[0] as TestItem).action, 'Changée après l’étiquette');

    const archive = await vera.raw('GET', `/api/snapshots/${snapshot.id}/download`);
    const files = unzipSync(new Uint8Array(archive.bytes));
    assert.ok(files['fastboard-tests.json'] && files['etiquette.json']);
    assert.ok(Object.keys(files).some((name) => name.startsWith('images/')));

    const restored = await bob.post(`/api/snapshots/${snapshot.id}/restore`, { name: 'Recette figée' });
    assert.equal(restored.status, 201);
    assert.equal(restored.body.kind, 'tests');
    const space = (await bob.get(`/api/tests/spaces/${restored.body.spaceId}`)).body;
    assert.equal(space.space.name, 'Recette figée');
    const copy = space.nodes.find((node: { kind: string }) => node.kind === 'procedure');
    const media = (await bob.get(`/api/tests/nodes/${copy.id}`)).body.procedure.chapters[0].steps[0].media[0];
    assert.equal((await bob.raw('GET', `/api/test-assets/${media.asset}`)).status, 200, 'l’image revient dans le nouvel espace');
    await bob.del(`/api/tests/spaces/${restored.body.spaceId}`);
    assert.equal((await bob.del(`/api/snapshots/${snapshot.id}`)).status, 200);
  });

  it('cherche, met à la corbeille, restaure et coupe le module', async () => {
    const hits = (await vera.get('/api/tests/search?q=connexion')).body.procedures;
    assert.equal(hits[0].id, ids.proc);
    assert.equal((await eve.get('/api/tests/search?q=connexion')).body.procedures.length, 1, 'eve est membre désormais');
    await bob.del(`/api/tests/nodes/${ids.proc}`);
    assert.ok((await bob.get(`/api/tests/spaces/${ids.space}/trash`)).body.nodes.some((node: { id: number }) => node.id === ids.proc));
    assert.equal((await bob.get(`/api/tests/nodes/${ids.proc}`)).status, 404);
    assert.equal((await bob.post(`/api/tests/nodes/${ids.proc}/restore`)).status, 200);
    assert.equal((await bob.put('/api/admin/tests', { enabled: false })).status, 403, 'réservé à l’administration');
    assert.equal((await admin.put('/api/admin/tests', { enabled: false })).body.app.tests, false);
    assert.equal((await bob.get('/api/tests/spaces')).status, 409);
    await admin.put('/api/admin/tests', { enabled: true });
    assert.equal((await bob.get('/api/tests/spaces')).status, 200);
  });
});
