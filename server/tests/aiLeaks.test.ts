import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { runRagIndex } from '../rag/index.ts';
import { events, startFakeProvider } from './fakeAi.ts';
import { bootServer, TestClient } from './helpers.ts';

type Booted = Awaited<ReturnType<typeof bootServer>>;

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
/** Mot présent dans tout ce qui est confidentiel, qu'on cherche (il peut donc revenir dans l'écho d'une question). */
const SECRET = 'Zorglubium';
/** Marqueur présent à côté de lui partout, jamais écrit dans une question : s'il sort, c'est une fuite. */
const MARKER = 'Xylophage7731';
const SECRET_TEXT = `${SECRET} ${MARKER} : budget confidentiel du rachat, paiement par carte bancaire du prestataire.`;

/**
 * L'assistant IA et la recherche sémantique (embeddings) ne laissent rien fuiter hors des droits de la personne qui les
 * interroge : ni dans ce qu'elle reçoit, ni dans ce qui est envoyé au fournisseur d'IA (le modèle voit les sorties des
 * outils), ni dans les sources citées. Chaque outil de lecture est essayé sur des éléments qu'elle ne peut pas voir.
 */
describe('assistant IA et recherche sémantique : aucune fuite hors des droits', () => {
  let provider: Awaited<ReturnType<typeof startFakeProvider>>;
  let app: Booted;
  let admin: TestClient;
  let bob: TestClient;
  let vera: TestClient;
  const ids: Record<string, number> = {};

  const chat = (client: TestClient, content: string, context: Record<string, unknown> = {}) =>
    client.request('POST', '/api/ai/chat', { messages: [{ role: 'user', content }], context, allowWrite: false, model: 'new0:modele-vision', canRender: true });
  /** Tout ce qu'une conversation a fait sortir : la réponse à la personne et les requêtes au fournisseur. */
  async function exchange(client: TestClient, content: string, context: Record<string, unknown> = {}): Promise<{ status: number; reply: string; toModel: string; output: Record<string, any> | null; sources: string[] }> {
    const chatsBefore = provider.chats.length;
    const response = await chat(client, content, context);
    const sent = provider.chats.slice(chatsBefore);
    const tool = sent.at(-1)?.messages.filter((message) => message.role === 'tool').at(-1);
    return {
      status: response.status,
      reply: typeof response.body === 'string' ? response.body : JSON.stringify(response.body),
      toModel: JSON.stringify(sent),
      output: tool ? (JSON.parse(String(tool.content)) as Record<string, any>) : null,
      sources: response.status === 200 ? events(response.body).flatMap((event) => (event.type === 'source' ? [`${event.source.kind}:${event.source.id}`] : [])) : [],
    };
  }
  const assertNoLeak = (result: { reply: string; toModel: string; sources: string[] }, label: string) => {
    assert.ok(!result.reply.includes(MARKER), `${label} : rien vers la personne`);
    assert.ok(!result.toModel.includes(MARKER), `${label} : rien vers le modèle`);
    for (const secret of [`ticket:${ids.secretTicket}`, `doc:${ids.secretNote}`, `board:${ids.secretBoard}`]) assert.ok(!result.sources.includes(secret), `${label} : pas de source ${secret}`);
  };

  before(async () => {
    provider = await startFakeProvider();
    app = await bootServer();
    admin = app.client();
    await admin.login('admin@admin.com', 'admin1234');
    const roles = (await admin.get('/api/admin/roles')).body.roles as Array<{ id: number; key: string; scope: string }>;
    const role = (key: string, scope = 'global') => roles.find((entry) => entry.key === key && entry.scope === scope)!.id;
    for (const name of ['bob', 'vera']) ids[name] = (await admin.post('/api/admin/users', { email: `${name}@fuite.fr`, name, password: 'motdepasse1', roleId: role('member') })).body.user.id;
    bob = app.client();
    await bob.login('bob@fuite.fr', 'motdepasse1');
    vera = app.client();
    await vera.login('vera@fuite.fr', 'motdepasse1');
    await admin.request('PUT', '/api/admin/documentation', { enabled: true });
    await admin.request('PUT', '/api/admin/ai', {
      enabled: true,
      maxSteps: 6,
      maxTurns: 10,
      providers: [{ name: 'Test', baseUrl: provider.url, timeoutSeconds: 30, models: [{ id: 'modele-vision', vision: true, contextWindow: 128000, reasoning: false }] }],
      defaultModel: 'new0:modele-vision',
    });
    await admin.request('PUT', '/api/admin/rag', { enabled: true, baseUrl: provider.url, model: 'embeddinggemma', format: 'auto', intervalHours: 6 });

    // Ce que Bob peut voir : son projet, son espace de documentation et son espace de tableaux, qui parlent aussi de paiement.
    ids.project = (await bob.post('/api/projects', { name: 'Boutique', key: 'BTQ', rag: true })).body.project.id;
    await bob.patch(`/api/projects/${ids.project}`, { rag: true });
    ids.ticket = (await bob.post(`/api/projects/${ids.project}/tickets`, { title: 'Paiement par carte bancaire', description: 'Brancher le prestataire de paiement.' })).body.ticket.id;
    ids.space = (await bob.post('/api/documentation/spaces', { name: 'Guide' })).body.space.id;
    await bob.patch(`/api/documentation/spaces/${ids.space}`, { rag: true });
    await bob.post(`/api/documentation/spaces/${ids.space}/members`, { userId: ids.vera, role: 'reader' });
    ids.note = (await bob.post(`/api/documentation/spaces/${ids.space}/nodes`, { path: 'Paiements', content: '# Paiements\n\nLe paiement par carte bancaire passe par le prestataire.' })).body.node.id;
    ids.boards = (await bob.post('/api/boards/spaces', { name: 'Schémas' })).body.space.id;
    await bob.patch(`/api/boards/spaces/${ids.boards}`, { rag: true });

    // Ce que Bob ne peut pas voir : le projet, l'espace de documentation et l'espace de tableaux de l'administrateur,
    // indexés eux aussi, avec le mot secret partout (titre, description, commentaire, note, image, tableau).
    ids.secret = (await admin.post('/api/projects', { name: `Finances ${SECRET} ${MARKER}`, key: 'FIN' })).body.project.id;
    await admin.patch(`/api/projects/${ids.secret}`, { rag: true });
    const ticket = (await admin.post(`/api/projects/${ids.secret}/tickets`, { title: `Rachat ${SECRET} ${MARKER}`, description: SECRET_TEXT })).body.ticket;
    ids.secretTicket = ticket.id;
    await admin.post(`/api/tickets/${ticket.id}/comments`, { body: `Commentaire ${SECRET} ${MARKER}` });
    ids.secretSpace = (await admin.post('/api/documentation/spaces', { name: `Direction ${SECRET} ${MARKER}` })).body.space.id;
    await admin.patch(`/api/documentation/spaces/${ids.secretSpace}`, { rag: true });
    ids.secretNote = (await admin.post(`/api/documentation/spaces/${ids.secretSpace}/nodes`, { path: `Budget ${SECRET}`, content: `# Budget\n\n${SECRET_TEXT}\n\n![plan](Pictures/plan-${SECRET}.png)` })).body.node.id;
    ids.secretImage = (await admin.raw('POST', `/api/documentation/spaces/${ids.secretSpace}/images`, PNG, { 'Content-Type': 'image/png', 'X-File-Name': `plan-${SECRET}.png` })).json.node.id;
    ids.secretBoards = (await admin.post('/api/boards/spaces', { name: `Stratégie ${SECRET} ${MARKER}` })).body.space.id;
    await admin.patch(`/api/boards/spaces/${ids.secretBoards}`, { rag: true });
    ids.secretBoard = (
      await admin.post(`/api/boards/spaces/${ids.secretBoards}/nodes`, {
        path: `Rachat ${SECRET} ${MARKER}`,
        elements: [{ id: 'secret000001', type: 'shape', shape: 'rect', x: 0, y: 0, w: 200, h: 80, z: 1, text: SECRET_TEXT, color: 'blue', fill: 'tint', angle: 0 }],
      })
    ).body.node.id;
    await runRagIndex(app.running.ctx);
    assert.ok(app.running.ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM rag_chunks WHERE text LIKE '%' || ? || '%'", SECRET)!.n > 0, 'le secret est bien dans l’index');
  });

  after(async () => {
    await app.running.close();
    await provider.close();
  });

  it('aucun outil de lecture ne rend ce qui est hors des droits, ni à la personne ni au modèle', async () => {
    const attempts: Array<[string, Record<string, unknown>]> = [
      ['list_projects', {}],
      ['get_project', { projectId: ids.secret }],
      ['list_tickets', { projectId: ids.secret }],
      ['get_ticket', { ticket: ids.secretTicket }],
      ['get_ticket', { ticket: 'FIN-1' }],
      ['search', { query: SECRET }],
      ['search', { query: SECRET, projectId: ids.secret }],
      ['list_doc_spaces', {}],
      ['list_doc_files', { spaceId: ids.secretSpace }],
      ['read_doc', { note: ids.secretNote }],
      ['read_doc', { note: `Budget ${SECRET}`, spaceId: ids.secretSpace }],
      ['search_docs', { query: SECRET }],
      ['search_docs', { query: SECRET, spaceId: ids.secretSpace }],
      ['list_boards', { query: SECRET }],
      ['read_board', { board: ids.secretBoard }],
      ['list_images', { space: ids.secretSpace }],
      ['list_images', { note: ids.secretNote }],
      ['list_images', { board: ids.secretBoard }],
      ['list_images', { ticket: ids.secretTicket }],
      ['view_image', { image: `doc:${ids.secretImage}` }],
      ['view_board', { board: ids.secretBoard }],
      ['search_knowledge', { query: `${SECRET} budget confidentiel rachat` }],
      ['search_knowledge', { query: 'paiement par carte bancaire du prestataire', limit: 20 }],
    ];
    const offered = new Set<string>();
    for (const [name, args] of attempts) {
      const result = await exchange(bob, `outil:${name} ${JSON.stringify(args)}`);
      assert.equal(result.status, 200, name);
      for (const tool of provider.chats.at(-1)!.tools) offered.add(tool);
      assert.ok(offered.has(name), `l’outil ${name} est bien proposé (sinon l’essai ne prouve rien)`);
      assertNoLeak(result, `${name} ${JSON.stringify(args)}`);
    }
    // Sans être aveugle : la recherche sémantique rend bien ce que Bob peut voir.
    const own = await exchange(bob, 'outil:search_knowledge {"query":"paiement par carte bancaire du prestataire","limit":20}');
    const found = (own.output?.results ?? []).map((hit: { kind: string; id: number }) => `${hit.kind}:${hit.id}`);
    assert.ok(found.includes(`ticket:${ids.ticket}`) && found.includes(`doc:${ids.note}`), JSON.stringify(own.output));
    // Et l'administrateur, lui, trouve le secret : l'essai est donc probant.
    const allowed = await exchange(admin, `outil:search_knowledge {"query":"${SECRET} budget confidentiel rachat","limit":20}`);
    assert.ok(allowed.reply.includes(MARKER));
  });

  it('la recherche sémantique n’interroge même pas le modèle d’embeddings sans rien d’accessible', async () => {
    const eve = app.client();
    const member = ((await admin.get('/api/admin/roles')).body.roles as Array<{ id: number; key: string; scope: string }>).find((entry) => entry.key === 'member' && entry.scope === 'global')!.id;
    await admin.post('/api/admin/users', { email: 'eve@fuite.fr', name: 'eve', password: 'motdepasse1', roleId: member });
    await eve.login('eve@fuite.fr', 'motdepasse1');
    const calls = provider.embeddings.length;
    const result = await exchange(eve, `outil:search_knowledge {"query":"${SECRET}"}`);
    assertNoLeak(result, 'sans accès');
    assert.deepEqual(result.output?.results, []);
    assert.equal(provider.embeddings.length, calls, 'aucun calcul de vecteur pour rien');
  });

  it('le contexte ouvert ou ajouté ne fait rien entrer d’inaccessible', async () => {
    for (const context of [{ projectId: ids.secret }, { ticketId: ids.secretTicket }, { docSpaceId: ids.secretSpace }, { docNodeId: ids.secretNote }, { boardId: ids.secretBoard }]) {
      const result = await exchange(bob, 'Bonjour', context);
      assertNoLeak(result, JSON.stringify(context));
    }
    const items = [
      { kind: 'project', id: ids.secret },
      { kind: 'ticket', id: ids.secretTicket },
      { kind: 'space', id: ids.secretSpace },
      { kind: 'note', id: ids.secretNote },
      { kind: 'board', id: ids.secretBoard },
    ];
    const result = await exchange(bob, 'Résume ces éléments', { items });
    assert.equal(result.status, 200);
    assertNoLeak(result, 'éléments ajoutés au contexte');
    // Une mention écrite à la main dans la question n'ouvre rien non plus.
    assertNoLeak(await exchange(bob, `Que dit @[Budget](doc:${ids.secretNote}) et @[FIN-1](ticket:${ids.secretTicket}) ?`), 'mentions dans la question');
  });

  it('un accès retiré ou un élément déplacé ailleurs disparaît aussitôt de la recherche sémantique, sans réindexer', async () => {
    const search = async () => (await exchange(vera, 'outil:search_knowledge {"query":"paiement par carte bancaire du prestataire","limit":20}')).output?.results.map((hit: { kind: string; id: number }) => `${hit.kind}:${hit.id}`) as string[];
    assert.ok((await search()).includes(`doc:${ids.note}`), 'Vera lit l’espace Guide');

    // La note part dans l'espace secret : l'index (pas encore refait) la range toujours dans Guide.
    await admin.post(`/api/documentation/spaces/${ids.secretSpace}/members`, { userId: ids.bob, role: 'editor' });
    assert.equal((await bob.post('/api/documentation/nodes/move', { nodeIds: [ids.note], spaceId: ids.secretSpace })).status, 200);
    assert.ok(!(await search()).includes(`doc:${ids.note}`), 'déplacée hors de ses espaces : plus rendue');
    await bob.post('/api/documentation/nodes/move', { nodeIds: [ids.note], spaceId: ids.space });
    await runRagIndex(app.running.ctx);
    assert.ok((await search()).includes(`doc:${ids.note}`), 'revenue');

    // Vera est retirée de l'espace : plus rien de lui.
    await bob.request('DELETE', `/api/documentation/spaces/${ids.space}/members/${ids.vera}`);
    const after = await exchange(vera, 'outil:search_knowledge {"query":"paiement par carte bancaire du prestataire","limit":20}');
    assert.ok(!(after.output?.results ?? []).some((hit: { kind: string; spaceId?: number }) => hit.kind === 'doc'), JSON.stringify(after.output));
    assert.ok(!after.toModel.includes('passe par le prestataire'), 'le texte de la note n’est plus envoyé au modèle');
  });
});
