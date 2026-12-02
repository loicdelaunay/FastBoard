import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { BoardElement } from '../../shared/boards.ts';
import type { GraphDTO } from '../../shared/graph.ts';
import { bootServer, TestClient } from './helpers.ts';

type Booted = Awaited<ReturnType<typeof bootServer>>;

describe('vue en graphe', () => {
  let app: Booted;
  let admin: TestClient;
  let bob: TestClient;
  let vera: TestClient;
  const ids: Record<string, number> = {};

  before(async () => {
    app = await bootServer();
    admin = app.client();
    await admin.login('admin@admin.com', 'admin1234');
    const roles = (await admin.get('/api/admin/roles')).body.roles as Array<{ id: number; key: string; scope: string }>;
    const member = roles.find((role) => role.key === 'member' && role.scope === 'global')!.id;
    for (const name of ['bob', 'vera']) {
      ids[name] = (await admin.post('/api/admin/users', { email: `${name}@g.fr`, name, password: 'motdepasse1', roleId: member })).body.user.id;
    }
    bob = app.client();
    await bob.login('bob@g.fr', 'motdepasse1');
    vera = app.client();
    await vera.login('vera@g.fr', 'motdepasse1');
    assert.equal((await admin.request('PUT', '/api/admin/documentation', { enabled: true })).status, 200);

    // Un projet, un espace de documentation et un espace de tableaux, reliés entre eux.
    ids.project = (await bob.post('/api/projects', { name: 'Graphe', key: 'GRA' })).body.project.id;
    ids.epic = (await bob.post(`/api/projects/${ids.project}/tickets`, { title: 'Refonte' })).body.ticket.id;
    ids.child = (await bob.post(`/api/projects/${ids.project}/tickets`, { title: 'Écran de connexion', parentId: ids.epic })).body.ticket.id;
    ids.blocker = (await bob.post(`/api/projects/${ids.project}/tickets`, { title: 'Serveur d’identité' })).body.ticket.id;
    ids.lonely = (await bob.post(`/api/projects/${ids.project}/tickets`, { title: 'Sans lien' })).body.ticket.id;
    await bob.post(`/api/tickets/${ids.child}/links`, { targetId: ids.blocker, reason: 'Bloqué par' });
    ids.docSpace = (await bob.post('/api/documentation/spaces', { name: 'Conception' })).body.space.id;
    ids.guide = (await bob.post(`/api/documentation/spaces/${ids.docSpace}/nodes`, { path: 'Guide', content: `Voir [[Annexe]] et @[Refonte](ticket:${ids.epic}).` })).body.node.id;
    ids.annex = (await bob.post(`/api/documentation/spaces/${ids.docSpace}/nodes`, { path: 'Annexe', content: 'Détails.' })).body.node.id;
    ids.alone = (await bob.post(`/api/documentation/spaces/${ids.docSpace}/nodes`, { path: 'Brouillon', content: 'Rien.' })).body.node.id;
    await bob.post(`/api/tickets/${ids.blocker}/comments`, { body: `Spécification : @[Annexe](doc:${ids.annex})` });
    ids.boardSpace = (await bob.post('/api/boards/spaces', { name: 'Ateliers' })).body.space.id;
    const fast = (id: string, kind: string, refId: number): BoardElement => ({ id, type: 'fast', z: 1, x: 0, y: 0, w: 280, h: 160, ref: { kind, id: refId }, label: id }) as BoardElement;
    ids.board = (await bob.post(`/api/boards/spaces/${ids.boardSpace}/nodes`, { path: 'Parcours', elements: [fast('f1', 'note', ids.guide), fast('f2', 'ticket', ids.child)] })).body.node.id;
  });

  after(async () => {
    await app.running.close();
  });

  const graph = async (client: TestClient, query: string): Promise<GraphDTO> => {
    const response = await client.get(`/api/graph?${query}`);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.graph as GraphDTO;
  };
  const edgeSet = (result: GraphDTO) => new Set(result.edges.map((edge) => `${edge.source}>${edge.target}:${edge.kind}`));

  it('graphe local d’une note : ses voisins, à un pas puis à deux', async () => {
    const near = await graph(bob, `scope=doc&id=${ids.guide}`);
    assert.equal(near.rootId, `doc:${ids.guide}`);
    assert.equal(near.title, 'Guide');
    assert.deepEqual(near.nodes.map((node) => node.id).sort(), [`board:${ids.board}`, `doc:${ids.annex}`, `doc:${ids.guide}`, `ticket:${ids.epic}`].sort());
    const edges = edgeSet(near);
    assert.ok(edges.has(`doc:${ids.guide}>doc:${ids.annex}:link`), 'lien [[wiki]]');
    assert.ok(edges.has(`doc:${ids.guide}>ticket:${ids.epic}:mention`), 'mention d’un ticket');
    assert.ok(edges.has(`board:${ids.board}>doc:${ids.guide}:embed`), 'Fast Element d’un tableau');
    const ticket = near.nodes.find((node) => node.kind === 'ticket')!;
    assert.equal(ticket.key, 'GRA-1');
    assert.equal(ticket.group, 'Graphe');

    const far = await graph(bob, `scope=doc&id=${ids.guide}&depth=2`);
    const ids2 = new Set(far.nodes.map((node) => node.id));
    assert.ok(ids2.has(`ticket:${ids.child}`), 'le sous-ticket, par le parent et par le tableau');
    assert.ok(ids2.has(`ticket:${ids.blocker}`), 'le ticket qui cite l’annexe');
    assert.ok(!ids2.has(`ticket:${ids.lonely}`) && !ids2.has(`doc:${ids.alone}`), 'rien de ce qui n’est pas relié');
    assert.ok(edgeSet(far).has(`ticket:${ids.child}>ticket:${ids.epic}:parent`));
    assert.ok(edgeSet(far).has(`ticket:${ids.blocker}>doc:${ids.annex}:mention`), 'mention dans un commentaire');
  });

  it('graphe d’un espace : tout son contenu, orphelins compris, et ses voisins du dehors', async () => {
    const space = await graph(bob, `scope=docSpace&id=${ids.docSpace}`);
    assert.equal(space.title, 'Conception');
    const inside = space.nodes.filter((node) => node.inScope).map((node) => node.id).sort();
    assert.deepEqual(inside, [`doc:${ids.alone}`, `doc:${ids.annex}`, `doc:${ids.guide}`].sort());
    const outside = space.nodes.filter((node) => !node.inScope).map((node) => node.id).sort();
    assert.deepEqual(outside, [`board:${ids.board}`, `ticket:${ids.blocker}`, `ticket:${ids.epic}`].sort());

    const project = await graph(bob, `scope=project&id=${ids.project}`);
    assert.equal(project.nodes.filter((node) => node.inScope).length, 4, 'les quatre tickets, même celui sans lien');
    assert.ok(edgeSet(project).has(`ticket:${ids.child}>ticket:${ids.blocker}:dependency`), 'dépendance');
    const boards = await graph(bob, `scope=boardSpace&id=${ids.boardSpace}`);
    assert.deepEqual(boards.nodes.filter((node) => node.inScope).map((node) => node.id), [`board:${ids.board}`]);
  });

  it('ne montre rien de ce que la personne ne peut pas voir', async () => {
    assert.equal((await vera.get(`/api/graph?scope=doc&id=${ids.guide}`)).status, 404);
    assert.equal((await vera.get(`/api/graph?scope=project&id=${ids.project}`)).status, 404);
    assert.equal((await vera.get(`/api/graph?scope=ticket&id=${ids.epic}`)).status, 404);
    assert.equal((await vera.get(`/api/graph?scope=boardSpace&id=${ids.boardSpace}`)).status, 404);
    // Lectrice de l'espace de documentation seulement : ni tickets ni tableaux autour des notes.
    await bob.post(`/api/documentation/spaces/${ids.docSpace}/members`, { userId: ids.vera, role: 'reader' });
    const seen = await graph(vera, `scope=docSpace&id=${ids.docSpace}`);
    assert.deepEqual(seen.nodes.map((node) => node.kind).sort(), ['doc', 'doc', 'doc']);
    assert.ok(seen.edges.every((edge) => edge.source.startsWith('doc:') && edge.target.startsWith('doc:')));
    const local = await graph(vera, `scope=doc&id=${ids.guide}&depth=3`);
    assert.deepEqual(local.nodes.map((node) => node.id).sort(), [`doc:${ids.annex}`, `doc:${ids.guide}`].sort(), 'pas de détour par un ticket invisible');

    assert.equal((await bob.get('/api/graph?scope=doc&id=0')).status, 400);
    assert.equal((await bob.get(`/api/graph?scope=doc&id=${ids.guide}&depth=9`)).status, 400);
    assert.equal((await bob.get(`/api/graph?scope=space&id=${ids.guide}`)).status, 400);
  });
});
