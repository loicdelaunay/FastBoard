import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { contrast } from '../ai/theme.ts';
import { startFakeProvider } from './fakeAi.ts';
import { bootServer, type TestClient } from './helpers.ts';

type Booted = Awaited<ReturnType<typeof bootServer>>;

describe("thème demandé à l'IA", () => {
  let app: Booted;
  let admin: TestClient;
  let provider: Awaited<ReturnType<typeof startFakeProvider>>;

  before(async () => {
    provider = await startFakeProvider();
    app = await bootServer();
    admin = app.client();
    await admin.login('admin@admin.com', 'admin1234');
  });

  after(async () => {
    await app.running.close();
    await provider.close();
  });

  it("refuse tant que l'assistant n'est pas activé", async () => {
    const response = await admin.post('/api/ai/theme', { description: 'Sombre, tons forêt' });
    assert.equal(response.status, 409);
  });

  it('propose un thème valide, sans rien enregistrer', async () => {
    await admin.request('PUT', '/api/admin/ai', {
      enabled: true,
      maxSteps: 6,
      maxTurns: 10,
      providers: [{ name: 'Test', baseUrl: provider.url, timeoutSeconds: 30, models: [{ id: 'modele', vision: false, contextWindow: 32000, reasoning: false }] }],
      defaultModel: 'new0:modele',
    });
    const before = (await admin.get('/api/me')).body.user.appearance.customThemes.length;
    const response = await admin.post('/api/ai/theme', { description: 'Sombre, tons forêt, titres à empattement' });
    assert.equal(response.status, 200);
    const theme = response.body.theme;
    assert.match(theme.id, /^custom-[a-z0-9]{12}$/);
    assert.equal(theme.label, 'Forêt');
    assert.equal(theme.mode, 'dark');
    assert.equal(theme.primary, '#22c55e');
    assert.equal(theme.surface, '#14532d');
    assert.deepEqual(theme.colors, { background: '#0b1f14', panel: '#11291b', text: '#e2f5e9' }, 'les clés inconnues sont écartées');
    assert.equal(theme.fonts.heading, "Georgia, 'Times New Roman', serif");
    assert.equal(theme.fonts.body, '', 'une police douteuse est écartée');
    assert.equal((await admin.get('/api/me')).body.user.appearance.customThemes.length, before, 'rien n’est enregistré');
    const sent = provider.chats.at(-1)!;
    assert.deepEqual(sent.tools, [], 'aucun outil : une seule réponse');
    assert.match(String(sent.messages[1]!.content), /tons forêt/);
  });

  it('retouche le thème en cours en gardant le reste', async () => {
    const current = { id: 'custom-abcdef123456', label: 'Le mien', mode: 'light', preset: 'nora', primary: '#3b82f6', surface: 'stone', colors: { mdH1: '#7c3aed' }, fonts: { body: '', heading: '', mono: '', doc: '' } };
    const response = await admin.post('/api/ai/theme', { description: 'Couleur principale orange', theme: current });
    assert.equal(response.status, 200);
    const theme = response.body.theme;
    assert.equal(theme.primary, '#f97316');
    assert.equal(theme.label, 'Le mien');
    assert.equal(theme.preset, 'nora');
    assert.deepEqual(theme.colors, { mdH1: '#7c3aed' });
    assert.match(String(provider.chats.at(-1)!.messages[1]!.content), /"primary":"#3b82f6"/, 'le thème actuel est transmis');
  });

  it('corrige un texte illisible et le mode qui ne suit pas le fond', async () => {
    const theme = (await admin.post('/api/ai/theme', { description: 'Un thème illisible' })).body.theme;
    assert.equal(theme.mode, 'dark', 'fond sombre : mode sombre');
    assert.ok(contrast(theme.colors.text, theme.colors.background) >= 4.5, 'le texte redevient lisible');
  });

  it("signale une réponse sans thème, et vérifie la demande", async () => {
    const response = await admin.post('/api/ai/theme', { description: 'pas de json' });
    assert.equal(response.status, 502);
    assert.match(response.body.error.message, /pas renvoyé de thème/);
    assert.equal((await admin.post('/api/ai/theme', { description: '   ' })).status, 400);
    assert.equal((await admin.post('/api/ai/theme', { description: 'x'.repeat(1001) })).status, 400);
  });
});
