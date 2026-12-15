import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { isReactionEmoji, REACTION_LIMITS, type ReactionDTO } from '../../shared/reactions.ts';
import type { ServerMessage } from '../../shared/realtime.ts';
import { Db } from '../db/database.ts';
import { migrate } from '../db/migrations.ts';
import { bootServer, TestClient } from './helpers.ts';

type Booted = Awaited<ReturnType<typeof bootServer>>;

describe('réactions emoji', () => {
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
    const role = (key: string, scope: string) => roles.find((entry) => entry.key === key && entry.scope === scope)!.id;
    ids.viewer = role('viewer', 'project');
    ids.contributor = role('contributor', 'project');
    for (const name of ['bob', 'vera', 'eve']) {
      ids[name] = (await admin.post('/api/admin/users', { email: `${name}@r.fr`, name, password: 'motdepasse1', roleId: role('member', 'global') })).body.user.id;
    }
    bob = app.client();
    await bob.login('bob@r.fr', 'motdepasse1');
    vera = app.client();
    await vera.login('vera@r.fr', 'motdepasse1');
    eve = app.client();
    await eve.login('eve@r.fr', 'motdepasse1');
    assert.equal((await admin.request('PUT', '/api/admin/documentation', { enabled: true })).status, 200);
  });

  after(async () => {
    await app.running.close();
  });

  const summary = (reactions: ReactionDTO[]) => reactions.map((entry) => `${entry.emoji}:${entry.userIds.join(',')}`);

  it('ne prennent que des emoji', () => {
    for (const emoji of ['👍', '❤️', '👍🏽', '👨‍👩‍👧', '🇫🇷', '1️⃣', '🛠️']) assert.ok(isReactionEmoji(emoji), emoji);
    for (const text of ['', 'ok', '<b>', '👍👍', '👍 ', '👍123', '🇫']) assert.ok(!isReactionEmoji(text), JSON.stringify(text));
  });

  it('sur un ticket : bascule, compte de chacun, droits du projet et temps réel', async () => {
    const project = (await bob.post('/api/projects', { name: 'Réactions', key: 'RCT' })).body.project.id as number;
    const ticket = (await bob.post(`/api/projects/${project}/tickets`, { title: 'Bravo' })).body.ticket.id as number;
    await bob.post(`/api/projects/${project}/members`, { userId: ids.vera, roleId: ids.viewer });
    const probe = await vera.connect();
    probe.send({ t: 'subscribe', projectId: project });
    await probe.waitFor((message) => message.t === 'subscribed');

    const path = `/api/tickets/${ticket}/reactions`;
    assert.deepEqual((await bob.get(path)).body.reactions, []);
    assert.deepEqual(summary((await bob.request('PUT', path, { emoji: '👍' })).body.reactions), [`👍:${ids.bob}`]);
    const event = (await probe.waitFor((message) => message.t === 'event' && message.event.type === 'reactions.changed')) as Extract<ServerMessage, { t: 'event' }>;
    assert.deepEqual(event.event, { type: 'reactions.changed', ticketId: ticket, reactions: [{ emoji: '👍', userIds: [ids.bob] }] });

    // Un lecteur voit les réactions sans pouvoir en donner ; un contributeur peut.
    assert.deepEqual(summary((await vera.get(path)).body.reactions), [`👍:${ids.bob}`]);
    assert.equal((await vera.request('PUT', path, { emoji: '👍' })).status, 403);
    await bob.request('PATCH', `/api/projects/${project}/members/${ids.vera}`, { roleId: ids.contributor });
    assert.deepEqual(summary((await vera.request('PUT', path, { emoji: '👍' })).body.reactions), [`👍:${ids.bob},${ids.vera}`]);
    assert.deepEqual(summary((await vera.request('PUT', path, { emoji: '🎉' })).body.reactions), [`👍:${ids.bob},${ids.vera}`, `🎉:${ids.vera}`]);
    // Un second clic retire la sienne, pas celle des autres.
    assert.deepEqual(summary((await bob.request('PUT', path, { emoji: '👍' })).body.reactions), [`👍:${ids.vera}`, `🎉:${ids.vera}`]);

    // Le ticket les porte, pour les montrer sur sa carte du Kanban.
    assert.deepEqual(summary((await bob.get(`/api/tickets/${ticket}`)).body.ticket.reactions), [`👍:${ids.vera}`, `🎉:${ids.vera}`]);
    const listed = (await bob.get(`/api/projects/${project}/tickets`)).body.tickets.find((entry: { id: number }) => entry.id === ticket);
    assert.deepEqual(summary(listed.reactions), [`👍:${ids.vera}`, `🎉:${ids.vera}`]);
    assert.equal((await bob.request('PUT', path, { emoji: 'bravo' })).status, 400, 'du texte n’est pas une réaction');
    assert.equal((await eve.get(path)).status, 404, 'hors du projet : introuvable');
    assert.equal((await eve.request('PUT', path, { emoji: '👍' })).status, 404);
    probe.close();

    // Le ticket supprimé emporte ses réactions.
    assert.equal((await bob.del(`/api/tickets/${ticket}`)).status, 200);
    assert.equal(app.running.ctx.db.get<{ count: number }>("SELECT COUNT(*) AS count FROM reactions WHERE target_kind = 'ticket' AND target_id = ?", ticket)!.count, 0);
  });

  it(`limitent à ${REACTION_LIMITS.perTarget} emoji différents par élément`, async () => {
    const project = (await bob.post('/api/projects', { name: 'Limite', key: 'LIM' })).body.project.id as number;
    const ticket = (await bob.post(`/api/projects/${project}/tickets`, { title: 'Beaucoup' })).body.ticket.id as number;
    const emojis = ['😀', '😃', '😄', '😁', '😆', '😅', '😂', '🙂', '🙃', '😉', '😊', '😇', '🥰', '😍', '🤩', '😘', '😗', '😚', '😙', '🥲', '😋'];
    for (const emoji of emojis.slice(0, REACTION_LIMITS.perTarget)) assert.equal((await bob.request('PUT', `/api/tickets/${ticket}/reactions`, { emoji })).status, 200);
    assert.equal((await bob.request('PUT', `/api/tickets/${ticket}/reactions`, { emoji: emojis[REACTION_LIMITS.perTarget] })).status, 409);
  });

  it('sur une note et un tableau blanc : il suffit de pouvoir les lire', async () => {
    const docSpace = (await bob.post('/api/documentation/spaces', { name: 'Notes à réagir' })).body.space.id as number;
    await bob.post(`/api/documentation/spaces/${docSpace}/members`, { userId: ids.vera, role: 'reader' });
    const note = (await bob.post(`/api/documentation/spaces/${docSpace}/nodes`, { path: 'Annonce', content: 'Nouvelle version' })).body.node.id as number;
    const folder = (await bob.post(`/api/documentation/spaces/${docSpace}/nodes`, { path: 'Dossier', kind: 'folder' })).body.node.id as number;

    const docProbe = await vera.connect();
    docProbe.send({ t: 'docs.watch', spaceId: docSpace });
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(summary((await vera.request('PUT', `/api/documentation/nodes/${note}/reactions`, { emoji: '🚀' })).body.reactions), [`🚀:${ids.vera}`]);
    const docMessage = (await docProbe.waitFor((message) => message.t === 'docs.reactions')) as Extract<ServerMessage, { t: 'docs.reactions' }>;
    assert.deepEqual({ ...docMessage }, { t: 'docs.reactions', spaceId: docSpace, nodeId: note, reactions: [{ emoji: '🚀', userIds: [ids.vera] }] });
    docProbe.close();
    assert.equal((await eve.get(`/api/documentation/nodes/${note}/reactions`)).status, 404, 'hors de l’espace');
    assert.equal((await eve.request('PUT', `/api/documentation/nodes/${note}/reactions`, { emoji: '🚀' })).status, 404);
    assert.equal((await bob.request('PUT', `/api/documentation/nodes/${folder}/reactions`, { emoji: '🚀' })).status, 404, 'un dossier ne prend pas de réaction');

    const boardSpace = (await bob.post('/api/boards/spaces', { name: 'Tableaux à réagir' })).body.space.id as number;
    await bob.post(`/api/boards/spaces/${boardSpace}/members`, { userId: ids.vera, role: 'reader' });
    const board = (await bob.post(`/api/boards/spaces/${boardSpace}/nodes`, { path: 'Atelier' })).body.node.id as number;
    const boardProbe = await bob.connect();
    boardProbe.send({ t: 'boards.watch', spaceId: boardSpace });
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(summary((await vera.request('PUT', `/api/boards/nodes/${board}/reactions`, { emoji: '👀' })).body.reactions), [`👀:${ids.vera}`]);
    const boardMessage = (await boardProbe.waitFor((message) => message.t === 'boards.reactions')) as Extract<ServerMessage, { t: 'boards.reactions' }>;
    assert.deepEqual(boardMessage.reactions, [{ emoji: '👀', userIds: [ids.vera] }]);
    assert.equal(boardMessage.boardId, board);
    boardProbe.close();
    assert.equal((await eve.get(`/api/boards/nodes/${board}/reactions`)).status, 404);
    assert.deepEqual(summary((await bob.get(`/api/boards/nodes/${board}/reactions`)).body.reactions), [`👀:${ids.vera}`]);
  });

  it('sur les commentaires des tickets et des notes, joints à chaque commentaire', async () => {
    const project = (await bob.post('/api/projects', { name: 'Commentaires', key: 'CMT' })).body.project.id as number;
    const ticket = (await bob.post(`/api/projects/${project}/tickets`, { title: 'Discussion' })).body.ticket.id as number;
    await bob.post(`/api/projects/${project}/members`, { userId: ids.vera, roleId: ids.viewer });
    const comment = (await bob.post(`/api/tickets/${ticket}/comments`, { body: 'Prêt pour la recette' })).body.comment.id as number;
    const probe = await vera.connect();
    probe.send({ t: 'subscribe', projectId: project });
    await probe.waitFor((message) => message.t === 'subscribed');

    assert.deepEqual(summary((await bob.request('PUT', `/api/comments/${comment}/reactions`, { emoji: '✅' })).body.reactions), [`✅:${ids.bob}`]);
    const event = (await probe.waitFor((message) => message.t === 'event' && message.event.type === 'comment.updated')) as Extract<ServerMessage, { t: 'event' }>;
    assert.deepEqual((event.event as { comment: { reactions: ReactionDTO[] } }).comment.reactions, [{ emoji: '✅', userIds: [ids.bob] }], 'diffusé avec le commentaire');
    probe.close();
    const listed = (await vera.get(`/api/tickets/${ticket}/comments`)).body.comments as Array<{ id: number; reactions: ReactionDTO[] }>;
    assert.deepEqual(summary(listed.find((entry) => entry.id === comment)!.reactions), [`✅:${ids.bob}`]);
    assert.equal((await vera.request('PUT', `/api/comments/${comment}/reactions`, { emoji: '👍' })).status, 403, 'un lecteur ne réagit pas');
    assert.equal((await eve.get(`/api/comments/${comment}/reactions`)).status, 404, 'hors du projet');
    // Un commentaire supprimé ne montre plus ses réactions et n'en prend plus.
    assert.equal((await bob.del(`/api/comments/${comment}`)).status, 200);
    assert.deepEqual((await bob.get(`/api/tickets/${ticket}/comments`)).body.comments[0].reactions, []);
    assert.equal((await bob.request('PUT', `/api/comments/${comment}/reactions`, { emoji: '👍' })).status, 404);

    const docSpace = (await bob.post('/api/documentation/spaces', { name: 'Relecture' })).body.space.id as number;
    await bob.post(`/api/documentation/spaces/${docSpace}/members`, { userId: ids.vera, role: 'reader' });
    const note = (await bob.post(`/api/documentation/spaces/${docSpace}/nodes`, { path: 'Spécification', content: 'Le passage à relire.' })).body.node.id as number;
    const docComment = (await bob.post(`/api/documentation/nodes/${note}/comments`, { quote: 'passage', before: 'Le ', after: ' à relire', body: 'À préciser' })).body.comment.id as number;
    const watcher = await bob.connect();
    watcher.send({ t: 'docs.watch', spaceId: docSpace });
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(summary((await vera.request('PUT', `/api/documentation/comments/${docComment}/reactions`, { emoji: '👀' })).body.reactions), [`👀:${ids.vera}`], 'un lecteur de la note réagit');
    const pushed = (await watcher.waitFor((message) => message.t === 'docs.comments' && message.nodeId === note)) as Extract<ServerMessage, { t: 'docs.comments' }>;
    assert.deepEqual(pushed.comments[0]!.reactions, [{ emoji: '👀', userIds: [ids.vera] }]);
    watcher.close();
    assert.deepEqual(summary((await bob.get(`/api/documentation/nodes/${note}/comments`)).body.comments[0].reactions), [`👀:${ids.vera}`]);
    assert.equal((await eve.request('PUT', `/api/documentation/comments/${docComment}/reactions`, { emoji: '👀' })).status, 404, 'hors de l’espace');
    // Le commentaire supprimé emporte ses réactions.
    assert.equal((await bob.del(`/api/documentation/comments/${docComment}`)).status, 200);
    assert.equal(app.running.ctx.db.get<{ count: number }>("SELECT COUNT(*) AS count FROM reactions WHERE target_kind = 'docComment' AND target_id = ?", docComment)!.count, 0);
  });

  it('migration 40 : les commentaires deviennent des cibles, les réactions existantes sont gardées', () => {
    const db = new Db(':memory:');
    migrate(db, 39);
    db.run('PRAGMA foreign_keys = OFF');
    db.run("INSERT INTO reactions (target_kind, target_id, user_id, emoji, created_at) VALUES ('ticket', 3, 1, '🎉', '2026-12-01T00:00:00.000Z')");
    assert.throws(() => db.run("INSERT INTO reactions (target_kind, target_id, user_id, emoji, created_at) VALUES ('comment', 1, 1, '👍', '2026-12-01T00:00:00.000Z')"), 'refusé avant la 40');
    migrate(db);
    assert.equal(db.get<{ user_version: number }>('PRAGMA user_version')!.user_version, 44);
    db.run("INSERT INTO reactions (target_kind, target_id, user_id, emoji, created_at) VALUES ('comment', 1, 1, '👍', '2026-12-01T00:00:01.000Z')");
    db.run("INSERT INTO reactions (target_kind, target_id, user_id, emoji, created_at) VALUES ('docComment', 2, 1, '👀', '2026-12-01T00:00:02.000Z')");
    assert.deepEqual(db.all<{ target_kind: string }>('SELECT target_kind FROM reactions ORDER BY created_at').map((row) => row.target_kind), ['ticket', 'comment', 'docComment']);
    const triggers = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'reactions_%' ORDER BY name").map((row) => row.name);
    assert.deepEqual(triggers, ['reactions_board_gone', 'reactions_comment_gone', 'reactions_doc_comment_gone', 'reactions_doc_gone', 'reactions_test_comment_gone', 'reactions_test_gone', 'reactions_ticket_gone']);
    migrate(db);
    assert.equal(db.get<{ count: number }>('SELECT COUNT(*) AS count FROM reactions')!.count, 3, 'rien de rejoué');
    db.close();
  });

  it('migration 39 : la table des réactions s’ajoute une seule fois', () => {
    const db = new Db(':memory:');
    migrate(db, 38);
    assert.equal(db.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'reactions'"), undefined);
    migrate(db, 39);
    assert.equal(db.get<{ user_version: number }>('PRAGMA user_version')!.user_version, 39);
    // Une réaction déjà là (sans les tableaux et personnes qu'elle vise : seule la table compte ici).
    db.run('PRAGMA foreign_keys = OFF');
    db.run("INSERT INTO reactions (target_kind, target_id, user_id, emoji, created_at) VALUES ('board', 7, 1, '👍', '2026-12-01T00:00:00.000Z')");
    migrate(db);
    assert.equal(db.get<{ count: number }>('SELECT COUNT(*) AS count FROM reactions')!.count, 1, 'rien de rejoué');
    db.close();
  });
});
