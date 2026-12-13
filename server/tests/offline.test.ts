import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { isPinnableFile, offlineCacheable, serverUnreachable } from '../../shared/offline.ts';
import { bootServer, TestClient } from './helpers.ts';

type Booted = Awaited<ReturnType<typeof bootServer>>;

describe('lecture seule hors ligne', () => {
  it('garde les lectures de l’application, pas l’administration, la connexion, l’IA, les exports ni les recherches', () => {
    for (const path of ['/me', '/projects', '/projects/3/tickets', '/documentation/spaces/2', '/boards/nodes/7', '/notifications?limit=20', '/app'])
      assert.equal(offlineCacheable(path), true, path);
    for (const path of ['/admin/ai', '/admin', '/auth/providers', '/ai/conversations', '/backups', '/tokens', '/me/tokens', '/documentation/spaces/2/export', '/search?q=abc', '/documentation/search?q=x', '/documentation/tags?q=v1', '/users?q=al', '/tests/search?q=connexion', '/tests/spaces/2/export', '/tests/nodes/5/export', '/admin/tests'])
      assert.equal(offlineCacheable(path), false, path);
  });

  it('un espace gardé hors ligne : ses lectures se gardent, ses fichiers joints sont servis par le service worker', () => {
    // Ce que lit la copie d'un espace gardé (src/offline/pinned.ts) doit pouvoir se garder.
    for (const path of ['/me', '/users', '/projects', '/documentation/spaces', '/boards/spaces', '/documentation/spaces/2', '/documentation/nodes/5', '/documentation/nodes/5/comments', '/boards/spaces/3', '/boards/nodes/8', '/projects/4', '/tickets/9/comments', '/tickets/9/history', '/tickets/9/attachments', '/tests/spaces', '/tests/my-runs', '/tests/spaces/2', '/tests/nodes/5', '/tests/nodes/5/comments', '/tests/spaces/2/campaigns', '/tests/campaigns/3', '/tests/runs/4'])
      assert.equal(offlineCacheable(path), true, path);
    assert.equal(isPinnableFile('/api/attachments/12/download'), true);
    assert.equal(isPinnableFile('/api/documentation/nodes/7/raw'), true, 'pièce jointe d’une note');
    for (const path of ['/api/attachments/12', '/api/attachments/x/download', '/api/documentation/version-files/3', '/attachments/12/download']) assert.equal(isPinnableFile(path), false, path);
    // Le service worker (JavaScript à part) reprend le même motif.
    assert.ok(readFileSync(new URL('../../src/pwa/sw.template.js', import.meta.url), 'utf8').includes('/^\\/api\\/(attachments\\/\\d+\\/download|documentation\\/nodes\\/\\d+\\/raw)$/'));
  });

  it('reconnaît un serveur absent : réseau coupé, ou 502 / 503 / 504 d’un intermédiaire sans message de FastBoard', () => {
    assert.equal(serverUnreachable(0, false), true);
    assert.equal(serverUnreachable(502, false), true);
    assert.equal(serverUnreachable(504, false), true);
    assert.equal(serverUnreachable(503, true), false, 'l’annuaire injoignable : une erreur de FastBoard');
    assert.equal(serverUnreachable(502, true), false, 'le fournisseur d’IA en erreur : une erreur de FastBoard');
    assert.equal(serverUnreachable(500, false), false);
    assert.equal(serverUnreachable(404, true), false);
  });

  describe('images des notes', () => {
    let app: Booted;
    let admin: TestClient;

    before(async () => {
      app = await bootServer();
      admin = app.client();
      await admin.login('admin@admin.com', 'admin1234');
      await admin.request('PUT', '/api/admin/documentation', { enabled: true });
    });

    after(async () => {
      await app.running.close();
    });

    it('une image demandée avec sa version se garde dans le navigateur (lisible hors ligne), sans elle 5 minutes', async () => {
      const space = (await admin.post('/api/documentation/spaces', { name: 'Hors ligne' })).body.space.id as number;
      const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
      const node = (await admin.raw('POST', `/api/documentation/spaces/${space}/images`, png, { 'Content-Type': 'application/octet-stream', 'X-File-Name': 'a.png', 'X-Requested-With': 'fetch' })).json.node as { id: number; updatedAt: string };
      const versioned = await admin.raw('GET', `/api/documentation/nodes/${node.id}/raw?v=${encodeURIComponent(node.updatedAt)}`);
      assert.equal(versioned.headers.get('cache-control'), 'private, max-age=31536000, immutable');
      const plain = await admin.raw('GET', `/api/documentation/nodes/${node.id}/raw`);
      assert.equal(plain.headers.get('cache-control'), 'private, max-age=300');
    });
  });
});
