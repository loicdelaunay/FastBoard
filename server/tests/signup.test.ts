import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { emailDomainAllowed } from '../../shared/signup.ts';
import { Db } from '../db/database.ts';
import { migrate } from '../db/migrations.ts';
import { bootServer, type TestClient } from './helpers.ts';

type Booted = Awaited<ReturnType<typeof bootServer>>;

describe('création des comptes', () => {
  it('accepte un domaine et ses sous-domaines, rien d’autre', () => {
    assert.equal(emailDomainAllowed('a@exemple.fr', []), true, 'liste vide : toutes les adresses');
    assert.equal(emailDomainAllowed('a@exemple.fr', ['exemple.fr']), true);
    assert.equal(emailDomainAllowed('a@Equipe.Exemple.fr', ['exemple.fr']), true, 'sous-domaine, casse ignorée');
    assert.equal(emailDomainAllowed('a@autreexemple.fr', ['exemple.fr']), false);
    assert.equal(emailDomainAllowed('a@exemple.fr.pirate.com', ['exemple.fr']), false);
  });

  it('migration 41 : un site qui utilisait l’annuaire garde la création à la première connexion', () => {
    const withLdap = new Db(':memory:');
    migrate(withLdap, 40);
    withLdap.run("INSERT INTO app_settings (key, value, updated_at) VALUES ('ldap', ?, '2026-12-01T00:00:00.000Z')", JSON.stringify({ enabled: true, host: 'ldap.test' }));
    migrate(withLdap);
    assert.equal(withLdap.get<{ user_version: number }>('PRAGMA user_version')!.user_version, 41);
    assert.equal(JSON.parse(withLdap.get<{ value: string }>("SELECT value FROM app_settings WHERE key = 'signup'")!.value).mode, 'ldap');
    migrate(withLdap);
    assert.equal(withLdap.get<{ n: number }>("SELECT COUNT(*) AS n FROM app_settings WHERE key = 'signup'")!.n, 1, 'rien de plus au démarrage suivant');
    withLdap.close();

    for (const ldap of [null, JSON.stringify({ enabled: false }), '{illisible']) {
      const db = new Db(':memory:');
      migrate(db, 40);
      if (ldap) db.run("INSERT INTO app_settings (key, value, updated_at) VALUES ('ldap', ?, '2026-12-01T00:00:00.000Z')", ldap);
      migrate(db);
      assert.equal(db.get("SELECT value FROM app_settings WHERE key = 'signup'"), undefined, `sans annuaire actif (${ldap}) : « Non » par défaut`);
      db.close();
    }
  });

  describe('API', () => {
    let app: Booted;
    let admin: TestClient;
    let roles: Array<{ id: number; key: string; permissions: string[] }>;
    const person = (email: string) => ({ name: 'Nina Petit', email, password: 'motdepasse-nina' });
    const setMode = (body: Record<string, unknown>) => admin.request('PUT', '/api/admin/auth/signup', body);

    before(async () => {
      app = await bootServer();
      admin = app.client();
      await admin.login('admin@admin.com', 'admin1234');
      roles = (await admin.get('/api/roles?scope=global')).body.roles;
    });

    beforeEach(() => {
      app.running.ctx.db.run("DELETE FROM app_settings WHERE key = 'signup'");
      app.running.ctx.db.run("DELETE FROM users WHERE email LIKE '%@inscription.test' OR email LIKE '%@autre.test'");
    });

    after(async () => {
      await app.running.close();
    });

    it('« Non » par défaut : pas d’inscription, la page de connexion ne la propose pas', async () => {
      assert.deepEqual((await admin.get('/api/admin/auth')).body.signup, { mode: 'none', roleId: null, domains: [], updatedAt: null });
      assert.equal((await app.client().get('/api/app')).body.signup, false);
      const response = await app.client().post('/api/auth/signup', person('nina@inscription.test'));
      assert.equal(response.status, 403);
      assert.equal(response.body.error.code, 'signup_closed');
      assert.equal(app.running.ctx.db.get("SELECT id FROM users WHERE email = 'nina@inscription.test'"), undefined);
    });

    it('« LDAP seulement » : toujours pas d’inscription par la page de connexion', async () => {
      assert.equal((await setMode({ mode: 'ldap' })).status, 200);
      assert.equal((await app.client().get('/api/app')).body.signup, false);
      assert.equal((await app.client().post('/api/auth/signup', person('nina@inscription.test'))).status, 403);
    });

    it('inscription ouverte : compte local avec le rôle prévu, session ouverte', async () => {
      const guest = roles.find((role) => role.key === 'guest')!;
      const saved = await setMode({ mode: 'open', roleId: guest.id, domains: ['@Inscription.test', 'inscription.test'] });
      assert.equal(saved.status, 200, JSON.stringify(saved.body));
      assert.deepEqual(saved.body.signup.domains, ['inscription.test'], 'sans @, en minuscules, sans doublon');
      assert.equal(saved.body.app.signup, true);
      assert.equal((await app.client().get('/api/app')).body.signup, true);

      const client = app.client();
      const response = await client.post('/api/auth/signup', person('Nina@inscription.test'));
      assert.equal(response.status, 201, JSON.stringify(response.body));
      assert.equal(response.body.user.name, 'Nina Petit');
      assert.equal(response.body.user.roleKey, 'guest');
      assert.equal(response.body.user.authSource, 'local');
      assert.equal((await client.get('/api/me')).body.user.email, 'Nina@inscription.test', 'session ouverte');
      const row = app.running.ctx.db.get<{ password_hash: string }>("SELECT password_hash FROM users WHERE email = 'Nina@inscription.test'")!;
      assert.ok(!row.password_hash.includes('motdepasse-nina'), 'mot de passe haché');
      assert.equal((await app.client().login('nina@inscription.test', 'motdepasse-nina')).status, 200, 'se reconnecte ensuite');

      const twice = await app.client().post('/api/auth/signup', person('NINA@inscription.test'));
      assert.equal(twice.status, 409, 'une adresse, un compte');
    });

    it('vérifie le domaine, le nom et le mot de passe', async () => {
      await setMode({ mode: 'open', domains: ['inscription.test'] });
      const outside = await app.client().post('/api/auth/signup', person('nina@autre.test'));
      assert.equal(outside.status, 403);
      assert.equal(outside.body.error.message, 'Inscription réservée aux adresses @inscription.test.');
      assert.equal((await app.client().post('/api/auth/signup', { ...person('nina@inscription.test'), password: 'court' })).status, 400);
      assert.equal((await app.client().post('/api/auth/signup', { ...person('nina@inscription.test'), name: '  ' })).status, 400);
      assert.equal((await app.client().post('/api/auth/signup', { ...person('pas-une-adresse'), name: 'X' })).status, 400);

      await setMode({ mode: 'open' });
      const member = await app.client().post('/api/auth/signup', person('nina@autre.test'));
      assert.equal(member.status, 201, 'sans domaine fixé : toutes les adresses');
      assert.equal(member.body.user.roleKey, 'member', 'Membre par défaut');
    });

    it('protège le réglage : jamais un rôle qui donne tous les droits, ni sans la permission', async () => {
      const superAdmin = roles.find((role) => role.permissions.includes('*'))!;
      assert.equal((await setMode({ mode: 'open', roleId: superAdmin.id })).status, 400);
      assert.equal((await setMode({ mode: 'open', roleId: 999_999 })).status, 400);
      assert.equal((await setMode({ mode: 'ouvert' })).status, 400);
      assert.equal((await setMode({ mode: 'open', domains: ['*.exemple.fr'] })).status, 400);

      await setMode({ mode: 'open' });
      const nina = app.client();
      await nina.post('/api/auth/signup', person('nina@inscription.test'));
      assert.equal((await nina.get('/api/admin/auth')).status, 403);
      assert.equal((await nina.request('PUT', '/api/admin/auth/signup', { mode: 'none' })).status, 403);
      // Un rôle supprimé ou devenu tout-puissant après coup : l'inscription retombe sur Membre.
      app.running.ctx.db.run("UPDATE app_settings SET value = ? WHERE key = 'signup'", JSON.stringify({ mode: 'open', roleId: superAdmin.id, domains: [] }));
      const fallback = await app.client().post('/api/auth/signup', person('lea@inscription.test'));
      assert.equal(fallback.body.user.roleKey, 'member');
    });
  });
});
