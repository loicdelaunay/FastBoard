import { gzipSync } from 'node:zlib';
import { DEFAULT_PRIORITIES } from '../../shared/constants.ts';
import type { Db } from './database.ts';

/** Migrations ordonnées ; `PRAGMA user_version` mémorise la dernière appliquée. */
const MIGRATIONS: ReadonlyArray<(db: Db) => void> = [
  (db) => {
    db.exec(`
      CREATE TABLE roles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        scope TEXT NOT NULL CHECK (scope IN ('global', 'project')),
        key TEXT,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        permissions TEXT NOT NULL DEFAULT '[]',
        is_system INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        UNIQUE (scope, name)
      );
      CREATE UNIQUE INDEX idx_roles_key ON roles (scope, key) WHERE key IS NOT NULL;

      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role_id INTEGER NOT NULL REFERENCES roles (id) ON DELETE RESTRICT,
        is_active INTEGER NOT NULL DEFAULT 1,
        theme TEXT NOT NULL DEFAULT 'aura-indigo-light',
        avatar BLOB,
        avatar_mime TEXT,
        avatar_version INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_login_at TEXT
      );

      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        user_agent TEXT
      );
      CREATE INDEX idx_sessions_user ON sessions (user_id);

      CREATE TABLE projects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        key TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        archived INTEGER NOT NULL DEFAULT 0,
        owner_id INTEGER REFERENCES users (id) ON DELETE SET NULL,
        ticket_seq INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE project_members (
        project_id INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        role_id INTEGER NOT NULL REFERENCES roles (id) ON DELETE RESTRICT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (project_id, user_id)
      );
      CREATE INDEX idx_members_user ON project_members (user_id);

      CREATE TABLE categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '#6366f1',
        position INTEGER NOT NULL DEFAULT 0,
        UNIQUE (project_id, name)
      );

      CREATE TABLE deliveries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '#0ea5e9',
        position INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX idx_deliveries_project ON deliveries (project_id);

      CREATE TABLE tickets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        number INTEGER NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'backlog',
        category_id INTEGER REFERENCES categories (id) ON DELETE SET NULL,
        delivery_id INTEGER REFERENCES deliveries (id) ON DELETE SET NULL,
        initial_delivery_id INTEGER REFERENCES deliveries (id) ON DELETE SET NULL,
        start_date TEXT,
        end_date TEXT,
        progress INTEGER NOT NULL DEFAULT 0,
        position REAL NOT NULL DEFAULT 0,
        created_by INTEGER REFERENCES users (id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT,
        UNIQUE (project_id, number)
      );
      CREATE INDEX idx_tickets_board ON tickets (project_id, status, position);
      CREATE INDEX idx_tickets_delivery ON tickets (delivery_id);

      CREATE TABLE ticket_assignees (
        ticket_id INTEGER NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        done INTEGER NOT NULL DEFAULT 0,
        progress INTEGER NOT NULL DEFAULT 0,
        done_at TEXT,
        assigned_at TEXT NOT NULL,
        PRIMARY KEY (ticket_id, user_id)
      );
      CREATE INDEX idx_assignees_user ON ticket_assignees (user_id);

      CREATE TABLE ticket_comments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ticket_id INTEGER NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
        user_id INTEGER REFERENCES users (id) ON DELETE SET NULL,
        parent_id INTEGER REFERENCES ticket_comments (id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT,
        deleted_at TEXT
      );
      CREATE INDEX idx_comments_ticket ON ticket_comments (ticket_id);

      CREATE TABLE ticket_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ticket_id INTEGER NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
        user_id INTEGER REFERENCES users (id) ON DELETE SET NULL,
        data TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_history_ticket ON ticket_history (ticket_id);
    `);
  },

  // v2 : jetons d'API et journal d'activité des projets.
  (db) => {
    db.exec(`
      CREATE TABLE api_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        prefix TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        scope TEXT NOT NULL CHECK (scope IN ('read', 'write')),
        project_ids TEXT,
        created_at TEXT NOT NULL,
        last_used_at TEXT,
        expires_at TEXT,
        revoked_at TEXT
      );
      CREATE INDEX idx_tokens_user ON api_tokens (user_id);

      CREATE TABLE activities (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        user_id INTEGER REFERENCES users (id) ON DELETE SET NULL,
        via TEXT,
        grp TEXT NOT NULL,
        data TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_activities_project ON activities (project_id, id);
    `);

    // Les rôles système existants reçoivent les nouvelles permissions (une seule fois : l'administrateur peut ensuite les retirer).
    const grant = (roleKey: string, permissions: string[]): void => {
      const role = db.get<{ id: number; permissions: string }>("SELECT id, permissions FROM roles WHERE scope = 'global' AND key = ?", roleKey);
      if (!role) {
        return;
      }
      const current = JSON.parse(role.permissions) as string[];
      const next = [...new Set([...current, ...permissions])];
      db.run('UPDATE roles SET permissions = ? WHERE id = ?', JSON.stringify(next), role.id);
    };
    grant('admin', ['tokens.create', 'tokens.manage']);
    grant('member', ['tokens.create']);

    // Reprise de l'existant : l'historique des tickets et les commentaires alimentent le journal, dans l'ordre chronologique.
    interface Seed {
      projectId: number;
      userId: number | null;
      group: string;
      data: unknown;
      createdAt: string;
    }
    const seeds: Seed[] = [];
    const history = db.all<{ data: string; user_id: number | null; created_at: string; ticket_id: number; title: string; number: number; project_id: number; key: string }>(
      `SELECT h.data, h.user_id, h.created_at, t.id AS ticket_id, t.title, t.number, t.project_id, p.key
         FROM ticket_history h JOIN tickets t ON t.id = h.ticket_id JOIN projects p ON p.id = t.project_id`,
    );
    for (const row of history) {
      seeds.push({
        projectId: row.project_id,
        userId: row.user_id,
        group: 'ticket',
        createdAt: row.created_at,
        data: { kind: 'ticket', ticketId: row.ticket_id, ticketKey: `${row.key}-${row.number}`, ticketTitle: row.title, entry: JSON.parse(row.data) },
      });
    }
    const comments = db.all<{ body: string; user_id: number | null; created_at: string; parent_id: number | null; ticket_id: number; title: string; number: number; project_id: number; key: string }>(
      `SELECT c.body, c.user_id, c.created_at, c.parent_id, t.id AS ticket_id, t.title, t.number, t.project_id, p.key
         FROM ticket_comments c JOIN tickets t ON t.id = c.ticket_id JOIN projects p ON p.id = t.project_id
        WHERE c.deleted_at IS NULL`,
    );
    for (const row of comments) {
      seeds.push({
        projectId: row.project_id,
        userId: row.user_id,
        group: 'comment',
        createdAt: row.created_at,
        data: {
          kind: 'comment',
          action: 'created',
          ticketId: row.ticket_id,
          ticketKey: `${row.key}-${row.number}`,
          ticketTitle: row.title,
          excerpt: row.body.length > 160 ? `${row.body.slice(0, 159)}…` : row.body,
          reply: row.parent_id !== null,
        },
      });
    }
    seeds.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const seed of seeds) {
      db.run(
        'INSERT INTO activities (project_id, user_id, via, grp, data, created_at) VALUES (?, ?, NULL, ?, ?, ?)',
        seed.projectId,
        seed.userId,
        seed.group,
        JSON.stringify(seed.data),
        seed.createdAt,
      );
    }
  },

  // v3 : « mission » facultative de chaque assigné (ce que la personne doit faire sur le ticket).
  (db) => {
    db.exec("ALTER TABLE ticket_assignees ADD COLUMN note TEXT NOT NULL DEFAULT ''");
  },

  // v4 : pièces jointes des tickets (les fichiers sont stockés sur disque, seules les métadonnées sont en base).
  (db) => {
    db.exec(`
      CREATE TABLE ticket_attachments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ticket_id INTEGER NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
        user_id INTEGER REFERENCES users (id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        storage TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_attachments_ticket ON ticket_attachments (ticket_id);
    `);
    grantSystemRoles(db, 'project', { editor: ['attachment.create'], contributor: ['attachment.create'], manager: ['attachment.create', 'attachment.moderate'], owner: ['attachment.create', 'attachment.moderate'] });
  },

  // v5 : supervision (journaux du serveur et indicateurs de performance par minute).
  (db) => {
    db.exec(`
      CREATE TABLE app_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        level TEXT NOT NULL,
        source TEXT NOT NULL,
        message TEXT NOT NULL,
        user_id INTEGER,
        request_id TEXT,
        data TEXT
      );
      CREATE INDEX idx_logs_ts ON app_logs (ts);

      CREATE TABLE metrics_minutes (
        ts INTEGER PRIMARY KEY,
        data TEXT NOT NULL
      );
    `);
    grantSystemRoles(db, 'global', { admin: ['monitoring.view', 'logs.view'] });
  },
  // v6 : réglages du projet (automatisations, colonnes personnalisées), stockés en JSON.
  (db) => {
    db.exec("ALTER TABLE projects ADD COLUMN settings TEXT NOT NULL DEFAULT '{}'");
  },
  // v7 : langue de l'interface choisie par chaque utilisateur (NULL = suivre la langue du navigateur).
  (db) => {
    db.exec('ALTER TABLE users ADD COLUMN locale TEXT');
  },

  // v8 : priorités et composants par projet, sous-tâches, dépendances, inactivité, « via » dans l'historique,
  // jetons ré-affichables, réglages de l'application (sauvegardes) et historique des sauvegardes.
  (db) => {
    db.exec(`
      CREATE TABLE priorities (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '#6366f1',
        icon TEXT NOT NULL DEFAULT 'pi pi-flag',
        position INTEGER NOT NULL DEFAULT 0,
        UNIQUE (project_id, name)
      );
      CREATE TABLE components (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '#6366f1',
        icon TEXT NOT NULL DEFAULT 'pi pi-box',
        position INTEGER NOT NULL DEFAULT 0,
        UNIQUE (project_id, name)
      );
      CREATE TABLE ticket_components (
        ticket_id INTEGER NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
        component_id INTEGER NOT NULL REFERENCES components (id) ON DELETE CASCADE,
        PRIMARY KEY (ticket_id, component_id)
      );
      CREATE INDEX idx_ticket_components_component ON ticket_components (component_id);
      CREATE TABLE ticket_links (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ticket_id INTEGER NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
        target_id INTEGER NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
        reason TEXT NOT NULL,
        created_by INTEGER REFERENCES users (id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        UNIQUE (ticket_id, target_id, reason)
      );
      CREATE INDEX idx_ticket_links_target ON ticket_links (target_id);
      CREATE TABLE ticket_subtasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ticket_id INTEGER NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        done INTEGER NOT NULL DEFAULT 0,
        position REAL NOT NULL DEFAULT 0,
        assignee_id INTEGER REFERENCES users (id) ON DELETE SET NULL,
        created_by INTEGER REFERENCES users (id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        done_at TEXT
      );
      CREATE INDEX idx_ticket_subtasks_ticket ON ticket_subtasks (ticket_id);
      ALTER TABLE tickets ADD COLUMN priority_id INTEGER REFERENCES priorities (id) ON DELETE SET NULL;
      ALTER TABLE tickets ADD COLUMN status_changed_at TEXT;
      UPDATE tickets SET status_changed_at = COALESCE(completed_at, updated_at);
      ALTER TABLE ticket_history ADD COLUMN via TEXT;
      ALTER TABLE api_tokens ADD COLUMN display_name TEXT;
      ALTER TABLE api_tokens ADD COLUMN secret_enc TEXT;
      CREATE TABLE app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE backup_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        destination_id TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        status TEXT NOT NULL,
        kind TEXT NOT NULL,
        set_id TEXT,
        file TEXT,
        size INTEGER,
        files INTEGER,
        manifest TEXT,
        trigger TEXT NOT NULL DEFAULT 'schedule',
        message TEXT
      );
      CREATE INDEX idx_backup_runs_destination ON backup_runs (destination_id, id);
    `);
    // Chaque projet existant reçoit les priorités par défaut.
    const projects = db.all<{ id: number }>('SELECT id FROM projects');
    for (const project of projects) {
      DEFAULT_PRIORITIES.forEach((priority, index) => {
        db.run('INSERT INTO priorities (project_id, name, color, icon, position) VALUES (?, ?, ?, ?, ?)', project.id, priority.name, priority.color, priority.icon, index);
      });
    }
    grantSystemRoles(db, 'global', { admin: ['backups.manage', 'system.manage'] });
  },

  // v9 : liens dans les pièces jointes, abonnements aux tickets, notifications, personnalisation de l'application.
  (db) => {
    db.exec(`
      ALTER TABLE ticket_attachments ADD COLUMN kind TEXT NOT NULL DEFAULT 'file';
      ALTER TABLE ticket_attachments ADD COLUMN url TEXT;
      CREATE TABLE ticket_watchers (
        ticket_id INTEGER NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        PRIMARY KEY (ticket_id, user_id)
      );
      CREATE INDEX idx_watchers_user ON ticket_watchers (user_id);
      CREATE TABLE notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        project_id INTEGER REFERENCES projects (id) ON DELETE CASCADE,
        ticket_id INTEGER REFERENCES tickets (id) ON DELETE SET NULL,
        actor_id INTEGER REFERENCES users (id) ON DELETE SET NULL,
        via TEXT,
        data TEXT NOT NULL,
        created_at TEXT NOT NULL,
        read_at TEXT
      );
      CREATE INDEX idx_notifications_user ON notifications (user_id, id);
    `);
    // Les créateurs et les assignés suivent déjà leurs tickets.
    const now = new Date().toISOString();
    db.run('INSERT OR IGNORE INTO ticket_watchers (ticket_id, user_id, created_at) SELECT id, created_by, ? FROM tickets WHERE created_by IS NOT NULL', now);
    db.run('INSERT OR IGNORE INTO ticket_watchers (ticket_id, user_id, created_at) SELECT ticket_id, user_id, ? FROM ticket_assignees', now);
    grantSystemRoles(db, 'global', { admin: ['settings.manage'] });
  },

  // v10 : assistant IA (droits globaux et par projet).
  (db) => {
    grantSystemRoles(db, 'global', { admin: ['ai.use', 'ai.manage'], member: ['ai.use'] });
    grantSystemRoles(db, 'project', {
      owner: ['ai.read', 'ai.write'],
      manager: ['ai.read', 'ai.write'],
      editor: ['ai.read', 'ai.write'],
      contributor: ['ai.read'],
      viewer: ['ai.read'],
    });
  },

  // v11 : sous-tickets (parent dans le même projet) et conversations de l'assistant IA.
  (db) => {
    db.exec(`
      ALTER TABLE tickets ADD COLUMN parent_id INTEGER REFERENCES tickets (id) ON DELETE SET NULL;
      CREATE INDEX idx_tickets_parent ON tickets (parent_id);
      CREATE TABLE ai_conversations (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        context TEXT NOT NULL DEFAULT '{}',
        turns TEXT NOT NULL DEFAULT '[]',
        message_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_ai_conversations_user ON ai_conversations (user_id, updated_at);
    `);
  },

  // v12 : champs personnalisés des tickets, thèmes et polices personnalisés des utilisateurs.
  (db) => {
    db.exec(`
      ALTER TABLE tickets ADD COLUMN custom_fields TEXT NOT NULL DEFAULT '{}';
      ALTER TABLE users ADD COLUMN appearance TEXT NOT NULL DEFAULT '{}';
    `);
  },

  // v13 : dernière activité des comptes (sessions réutilisées) et commentaires sur le journal d'activité.
  (db) => {
    db.exec(`
      ALTER TABLE users ADD COLUMN last_seen_at TEXT;
      UPDATE users SET last_seen_at = last_login_at;
      CREATE TABLE activity_comments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        activity_id INTEGER NOT NULL REFERENCES activities (id) ON DELETE CASCADE,
        project_id INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        user_id INTEGER REFERENCES users (id) ON DELETE SET NULL,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );
      CREATE INDEX idx_activity_comments_activity ON activity_comments (activity_id, id);
    `);
  },

  // v14 : avancement d'un ticket parent calculé d'après ses sous-tickets (réglable par ticket, activé par défaut).
  (db) => {
    db.exec('ALTER TABLE tickets ADD COLUMN progress_from_children INTEGER NOT NULL DEFAULT 1');
  },

  // v15 : date d'ajout d'un ticket à sa livraison (burn-down : tickets ajoutés en cours de sprint). Reprise : dernier
  // changement de livraison de l'historique, à défaut la création du ticket.
  (db) => {
    db.exec(`
      ALTER TABLE tickets ADD COLUMN delivery_set_at TEXT;
      UPDATE tickets SET delivery_set_at = COALESCE(
        (SELECT MAX(h.created_at)
           FROM ticket_history h, json_each(CASE WHEN json_valid(h.data) THEN h.data ELSE '{}' END, '$.changes') c
          WHERE h.ticket_id = tickets.id AND json_extract(c.value, '$.field') = 'delivery'),
        created_at)
      WHERE delivery_id IS NOT NULL;
    `);
  },

  // v16 : comptes de l'annuaire LDAP (origine du compte, DN) et permission de configurer l'authentification.
  (db) => {
    db.exec(`
      ALTER TABLE users ADD COLUMN auth_source TEXT NOT NULL DEFAULT 'local';
      ALTER TABLE users ADD COLUMN ldap_dn TEXT;
      CREATE UNIQUE INDEX idx_users_ldap_dn ON users (ldap_dn COLLATE NOCASE) WHERE ldap_dn IS NOT NULL;
    `);
    grantSystemRoles(db, 'global', { admin: ['auth.manage'] });
  },

  // v17 : parts et sous-tâches ne font plus qu'une liste de lignes d'avancement, avec une personne facultative et
  // plusieurs lignes possibles par personne. Une part vide reçoit la première sous-tâche de sa personne.
  (db) => {
    db.exec(`
      CREATE TABLE ticket_parts (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        ticket_id  INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
        user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
        note       TEXT NOT NULL DEFAULT '',
        done       INTEGER NOT NULL DEFAULT 0,
        progress   INTEGER NOT NULL DEFAULT 0,
        done_at    TEXT,
        position   REAL NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_ticket_parts_ticket ON ticket_parts (ticket_id, position);
      CREATE INDEX idx_ticket_parts_user ON ticket_parts (user_id);
    `);
    const parts = db.all<{ ticket_id: number; user_id: number; done: number; progress: number; done_at: string | null; note: string; assigned_at: string }>(
      'SELECT ticket_id, user_id, done, progress, done_at, note, assigned_at FROM ticket_assignees ORDER BY ticket_id, assigned_at, user_id',
    );
    const subtasks = db.all<{ ticket_id: number; title: string; done: number; assignee_id: number | null; done_at: string | null; created_at: string }>(
      'SELECT ticket_id, title, done, assignee_id, done_at, created_at FROM ticket_subtasks ORDER BY ticket_id, position, id',
    );
    const positions = new Map<number, number>();
    const insert = (ticketId: number, userId: number | null, note: string, done: number, progress: number, doneAt: string | null, createdAt: string): void => {
      const position = (positions.get(ticketId) ?? 0) + 1024;
      positions.set(ticketId, position);
      db.run('INSERT INTO ticket_parts (ticket_id, user_id, note, done, progress, done_at, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', ticketId, userId, note, done, progress, doneAt, position, createdAt);
    };
    for (const part of parts) insert(part.ticket_id, part.user_id, part.note, part.done, part.progress, part.done_at, part.assigned_at);
    for (const subtask of subtasks) {
      const empty = subtask.assignee_id === null ? undefined : db.get<{ id: number }>("SELECT id FROM ticket_parts WHERE ticket_id = ? AND user_id = ? AND note = '' AND done = 0 AND progress = 0 LIMIT 1", subtask.ticket_id, subtask.assignee_id);
      const progress = subtask.done ? 100 : 0;
      if (empty) db.run('UPDATE ticket_parts SET note = ?, done = ?, progress = ?, done_at = ? WHERE id = ?', subtask.title, subtask.done, progress, subtask.done_at, empty.id);
      else insert(subtask.ticket_id, subtask.assignee_id, subtask.title, subtask.done, progress, subtask.done_at, subtask.created_at);
    }
    db.exec('DROP TABLE ticket_subtasks; DROP TABLE ticket_assignees;');

    // Un projet qui affichait seulement les sous-tâches garde ses lignes visibles.
    for (const project of db.all<{ id: number; settings: string }>('SELECT id, settings FROM projects')) {
      const settings = JSON.parse(project.settings || '{}') as { ticketFields?: Record<string, boolean> };
      const fields = settings.ticketFields;
      if (!fields || fields.subtasks === false || fields.assignees !== false || fields.progress !== false) continue;
      db.run('UPDATE projects SET settings = ? WHERE id = ?', JSON.stringify({ ...settings, ticketFields: { ...fields, progress: true } }), project.id);
    }
  },

  // v18 : documentation. Les fichiers sont sur le disque (docs/<id>/…) ; la base garde les droits, l'arbre et l'historique.
  (db) => {
    db.exec(`
      CREATE TABLE doc_spaces (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        name        TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      );
      CREATE TABLE doc_members (
        space_id   INTEGER NOT NULL REFERENCES doc_spaces(id) ON DELETE CASCADE,
        user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role       TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (space_id, user_id)
      );
      CREATE INDEX idx_doc_members_user ON doc_members (user_id);
      CREATE TABLE doc_nodes (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        space_id   INTEGER NOT NULL REFERENCES doc_spaces(id) ON DELETE CASCADE,
        path       TEXT NOT NULL,
        kind       TEXT NOT NULL,
        size       INTEGER NOT NULL DEFAULT 0,
        updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );
      CREATE UNIQUE INDEX idx_doc_nodes_path ON doc_nodes (space_id, path COLLATE NOCASE) WHERE deleted_at IS NULL;
      CREATE TABLE doc_versions (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        node_id    INTEGER NOT NULL REFERENCES doc_nodes(id) ON DELETE CASCADE,
        content    TEXT NOT NULL,
        authors    TEXT NOT NULL DEFAULT '[]',
        origin     TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_doc_versions_node ON doc_versions (node_id, id);
      CREATE TABLE doc_states (
        node_id INTEGER PRIMARY KEY REFERENCES doc_nodes(id) ON DELETE CASCADE,
        state   BLOB NOT NULL
      );
    `);
    grantSystemRoles(db, 'global', { admin: ['docs.create', 'docs.manage'], member: ['docs.create'] });
  },
  // 19 — Documentation : texte cherchable et liens de chaque note (remplis au démarrage, seul moment où le disque est
  // accessible), commentaires posés sur un passage, textes exportés qui servent d'origine à la fusion d'un réimport.
  (db) => {
    db.exec(`
      ALTER TABLE doc_nodes ADD COLUMN search_text TEXT;
      ALTER TABLE doc_nodes ADD COLUMN links TEXT;
      CREATE TABLE doc_comments (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        node_id     INTEGER NOT NULL REFERENCES doc_nodes(id) ON DELETE CASCADE,
        parent_id   INTEGER REFERENCES doc_comments(id) ON DELETE CASCADE,
        user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
        body        TEXT NOT NULL,
        quote       TEXT NOT NULL DEFAULT '',
        before_text TEXT NOT NULL DEFAULT '',
        after_text  TEXT NOT NULL DEFAULT '',
        resolved_at TEXT,
        resolved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at  TEXT NOT NULL
      );
      CREATE INDEX idx_doc_comments_node ON doc_comments (node_id, id);
      CREATE TABLE doc_exports (
        id         TEXT PRIMARY KEY,
        space_id   INTEGER NOT NULL REFERENCES doc_spaces(id) ON DELETE CASCADE,
        user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        texts      BLOB NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_doc_exports_user ON doc_exports (space_id, user_id, created_at);
    `);
  },
  // 20 — Une ligne d'avancement à 100 % est terminée : plus de case à cocher, le pourcentage suffit.
  (db) => {
    db.run('UPDATE ticket_parts SET done = 1, done_at = ? WHERE done = 0 AND progress >= 100', new Date().toISOString());
  },
  // 21 — Documentation : note libre des fichiers et dossiers, favoris de chacun, Markdown Obsidian au choix de
  // l'espace (activé d'office, comme avant), et site web d'un espace.
  (db) => {
    db.exec(`
      ALTER TABLE doc_nodes ADD COLUMN memo TEXT NOT NULL DEFAULT '';
      ALTER TABLE doc_spaces ADD COLUMN obsidian INTEGER NOT NULL DEFAULT 1;
      CREATE TABLE doc_bookmarks (
        user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        node_id    INTEGER NOT NULL REFERENCES doc_nodes(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, node_id)
      );
      CREATE TABLE doc_sites (
        space_id   INTEGER PRIMARY KEY REFERENCES doc_spaces(id) ON DELETE CASCADE,
        slug       TEXT NOT NULL UNIQUE,
        visibility TEXT NOT NULL,
        people     TEXT NOT NULL DEFAULT '[]',
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  },
  // 22 — Tableaux blancs : des espaces avec membres et rôles, comme la documentation, qui rangent des tableaux en
  // dossiers. Un tableau garde son état Yjs (édition à plusieurs) et une copie lisible de ses éléments.
  (db) => {
    db.exec(`
      CREATE TABLE board_spaces (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        name        TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      );
      CREATE TABLE board_members (
        space_id   INTEGER NOT NULL REFERENCES board_spaces(id) ON DELETE CASCADE,
        user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role       TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (space_id, user_id)
      );
      CREATE INDEX idx_board_members_user ON board_members (user_id);
      CREATE TABLE board_nodes (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        space_id      INTEGER NOT NULL REFERENCES board_spaces(id) ON DELETE CASCADE,
        path          TEXT NOT NULL,
        kind          TEXT NOT NULL,
        state         BLOB,
        elements      TEXT NOT NULL DEFAULT '[]',
        element_count INTEGER NOT NULL DEFAULT 0,
        search_text   TEXT NOT NULL DEFAULT '',
        created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
        updated_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at    TEXT NOT NULL,
        updated_at    TEXT NOT NULL,
        deleted_at    TEXT
      );
      CREATE UNIQUE INDEX idx_board_nodes_path ON board_nodes (space_id, path COLLATE NOCASE) WHERE deleted_at IS NULL;
    `);
    grantSystemRoles(db, 'global', { admin: ['boards.create', 'boards.manage'], member: ['boards.create'] });
  },
  // 23 — Partage d'un tableau en plus des membres de son espace : aux personnes connectées, à une liste, ou à tout le
  // monde sans compte, en lecture ou en écriture, avec un mot de passe au choix.
  (db) => {
    db.exec(`
      CREATE TABLE board_shares (
        board_id      INTEGER PRIMARY KEY REFERENCES board_nodes(id) ON DELETE CASCADE,
        slug          TEXT NOT NULL UNIQUE,
        audience      TEXT NOT NULL,
        people        TEXT NOT NULL DEFAULT '[]',
        role          TEXT NOT NULL,
        password_hash TEXT,
        secret        TEXT NOT NULL,
        created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at    TEXT NOT NULL,
        updated_at    TEXT NOT NULL
      );
    `);
  },
  // 24 — Tableaux blancs : modèles d'un espace (leurs noms ne gênent pas ceux des tableaux), images et SVG envoyés dans
  // un espace pour tous ses tableaux, icônes ajoutées par les administrateurs pour tout le monde.
  (db) => {
    db.exec(`
      DROP INDEX idx_board_nodes_path;
      CREATE UNIQUE INDEX idx_board_nodes_path ON board_nodes (space_id, kind = 'template', path COLLATE NOCASE) WHERE deleted_at IS NULL;
      CREATE TABLE board_assets (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        space_id   INTEGER NOT NULL REFERENCES board_spaces(id) ON DELETE CASCADE,
        key        TEXT NOT NULL UNIQUE,
        name       TEXT NOT NULL,
        mime       TEXT NOT NULL,
        size       INTEGER NOT NULL,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_board_assets_space ON board_assets (space_id);
      CREATE TABLE board_icons (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        name       TEXT NOT NULL,
        svg        TEXT NOT NULL,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );
    `);
  },
  // 25 — Documentation : modèles de notes d'un espace, dont les noms ne gênent pas ceux des notes.
  (db) => {
    db.exec(`
      DROP INDEX idx_doc_nodes_path;
      CREATE UNIQUE INDEX idx_doc_nodes_path ON doc_nodes (space_id, kind = 'template', path COLLATE NOCASE) WHERE deleted_at IS NULL;
    `);
  },
  // 26 — Notifications : niveau choisi par chaque personne pour chaque projet (`all`, `mentions`, `none` ; sans ligne,
  // le niveau par défaut `participating` : tickets suivis, assignations et mentions).
  (db) => {
    db.exec(`
      CREATE TABLE notification_settings (
        user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        level      TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, project_id)
      );
      CREATE INDEX idx_notification_settings_project ON notification_settings (project_id, level);
    `);
  },
  // 27 — Documentation : dossier propre à un espace pour les images collées dans une note (NULL : celui réglé dans
  // l'administration, « Pictures » par défaut).
  (db) => {
    db.exec('ALTER TABLE doc_spaces ADD COLUMN image_folder TEXT;');
  },
  // 28 — Tableaux blancs : historique des versions (éléments compressés), parcouru par le mode « Historique ».
  (db) => {
    db.exec(`
      CREATE TABLE board_versions (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        board_id      INTEGER NOT NULL REFERENCES board_nodes(id) ON DELETE CASCADE,
        user_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
        kind          TEXT NOT NULL DEFAULT 'edit',
        element_count INTEGER NOT NULL DEFAULT 0,
        hash          TEXT NOT NULL,
        elements      BLOB NOT NULL,
        created_at    TEXT NOT NULL
      );
      CREATE INDEX idx_board_versions_board ON board_versions (board_id, id);
    `);
  },
  // 29 — RAG (recherche sémantique) : projets et espaces où il est activé (aucun par défaut), éléments indexés et leurs
  // passages avec leur vecteur (flottants 32 bits). `kind` : ticket, doc, board ; `container_id` : projet ou espace.
  (db) => {
    db.exec(`
      CREATE TABLE rag_scopes (
        scope        TEXT NOT NULL,
        container_id INTEGER NOT NULL,
        enabled_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
        enabled_at   TEXT NOT NULL,
        PRIMARY KEY (scope, container_id)
      );
      CREATE TABLE rag_sources (
        kind         TEXT NOT NULL,
        source_id    INTEGER NOT NULL,
        container_id INTEGER NOT NULL,
        hash         TEXT NOT NULL,
        signature    TEXT NOT NULL,
        chunk_count  INTEGER NOT NULL DEFAULT 0,
        indexed_at   TEXT NOT NULL,
        PRIMARY KEY (kind, source_id)
      );
      CREATE TABLE rag_chunks (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        kind         TEXT NOT NULL,
        source_id    INTEGER NOT NULL,
        container_id INTEGER NOT NULL,
        position     INTEGER NOT NULL,
        title        TEXT NOT NULL,
        text         TEXT NOT NULL,
        line_from    INTEGER,
        line_to      INTEGER,
        elements     TEXT,
        embedding    BLOB NOT NULL
      );
      CREATE INDEX idx_rag_chunks_source ON rag_chunks (kind, source_id);
      CREATE INDEX idx_rag_chunks_container ON rag_chunks (kind, container_id);
    `);
  },
  // 30 — Étiquettes de versions (notes et tableaux) : une version étiquetée a un nom, unique pour son élément, et n'est
  // jamais effacée par la purge de l'historique.
  (db) => {
    db.exec(`
      ALTER TABLE doc_versions ADD COLUMN tag TEXT;
      ALTER TABLE doc_versions ADD COLUMN tagged_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
      ALTER TABLE doc_versions ADD COLUMN tagged_at TEXT;
      CREATE UNIQUE INDEX idx_doc_versions_tag ON doc_versions (node_id, tag COLLATE NOCASE) WHERE tag IS NOT NULL;
      ALTER TABLE board_versions ADD COLUMN tag TEXT;
      ALTER TABLE board_versions ADD COLUMN tagged_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
      ALTER TABLE board_versions ADD COLUMN tagged_at TEXT;
      CREATE UNIQUE INDEX idx_board_versions_tag ON board_versions (board_id, tag COLLATE NOCASE) WHERE tag IS NOT NULL;
    `);
  },
  // 31 — Apparence des dossiers de la documentation : une icône (PrimeIcons) et une couleur, `NULL` pour celles par défaut.
  (db) => {
    db.exec(`
      ALTER TABLE doc_nodes ADD COLUMN icon TEXT;
      ALTER TABLE doc_nodes ADD COLUMN color TEXT;
    `);
  },
  // 32 — Groupes de personnes : ajoutés d'un coup à un projet, un espace de documentation ou de tableaux blancs, avec un
  // rôle. Les droits d'une personne sont ceux de son rôle direct et de ceux de ses groupes ; les vues *_access réunissent
  // les deux, et c'est là qu'on les lit. Supprimer un groupe, un projet ou un espace efface ses accès (cascade).
  (db) => {
    db.exec(`
      CREATE TABLE user_groups (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        name        TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        color       TEXT,
        created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      );
      CREATE UNIQUE INDEX idx_user_groups_name ON user_groups (name COLLATE NOCASE);
      CREATE TABLE user_group_members (
        group_id   INTEGER NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
        user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role       TEXT NOT NULL DEFAULT 'member',
        created_at TEXT NOT NULL,
        PRIMARY KEY (group_id, user_id)
      );
      CREATE INDEX idx_user_group_members_user ON user_group_members (user_id);
      CREATE TABLE project_groups (
        project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        group_id   INTEGER NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
        role_id    INTEGER NOT NULL REFERENCES roles(id),
        created_at TEXT NOT NULL,
        PRIMARY KEY (project_id, group_id)
      );
      CREATE INDEX idx_project_groups_group ON project_groups (group_id);
      CREATE TABLE doc_space_groups (
        space_id   INTEGER NOT NULL REFERENCES doc_spaces(id) ON DELETE CASCADE,
        group_id   INTEGER NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
        role       TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (space_id, group_id)
      );
      CREATE INDEX idx_doc_space_groups_group ON doc_space_groups (group_id);
      CREATE TABLE board_space_groups (
        space_id   INTEGER NOT NULL REFERENCES board_spaces(id) ON DELETE CASCADE,
        group_id   INTEGER NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
        role       TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (space_id, group_id)
      );
      CREATE INDEX idx_board_space_groups_group ON board_space_groups (group_id);
      CREATE VIEW project_access AS
        SELECT project_id, user_id, role_id, NULL AS group_id FROM project_members
        UNION ALL
        SELECT g.project_id, m.user_id, g.role_id, g.group_id FROM project_groups g JOIN user_group_members m ON m.group_id = g.group_id;
      CREATE VIEW doc_access AS
        SELECT space_id, user_id, role, NULL AS group_id FROM doc_members
        UNION ALL
        SELECT g.space_id, m.user_id, g.role, g.group_id FROM doc_space_groups g JOIN user_group_members m ON m.group_id = g.group_id;
      CREATE VIEW board_access AS
        SELECT space_id, user_id, role, NULL AS group_id FROM board_members
        UNION ALL
        SELECT g.space_id, m.user_id, g.role, g.group_id FROM board_space_groups g JOIN user_group_members m ON m.group_id = g.group_id;
    `);
    grantSystemRoles(db, 'global', { admin: ['groups.create', 'groups.manage'], member: ['groups.create'] });
  },
  // 33 — Pièces jointes figées des versions étiquetées : une copie (par empreinte, dans uploads/frozen) des images d'une
  // note et des images et icônes ajoutées d'un tableau, gardée tant qu'une version étiquetée les montre. « IF NOT EXISTS » :
  // une version de développement les avait créées sous le numéro 32 (voir `repairSkippedGroups`).
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS frozen_files (
        hash       TEXT PRIMARY KEY,
        mime       TEXT NOT NULL,
        size       INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS doc_version_files (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        version_id INTEGER NOT NULL REFERENCES doc_versions(id) ON DELETE CASCADE,
        path       TEXT NOT NULL,
        hash       TEXT NOT NULL REFERENCES frozen_files(hash),
        UNIQUE (version_id, path)
      );
      CREATE TABLE IF NOT EXISTS board_version_files (
        version_id INTEGER NOT NULL REFERENCES board_versions(id) ON DELETE CASCADE,
        ref        TEXT NOT NULL,
        name       TEXT NOT NULL DEFAULT '',
        hash       TEXT NOT NULL REFERENCES frozen_files(hash),
        PRIMARY KEY (version_id, ref)
      );
      CREATE INDEX IF NOT EXISTS idx_board_version_files_ref ON board_version_files (ref);
    `);
  },
  // 34 — Étiquettes d'espace : l'état complet d'un espace de documentation, de tableaux blancs ou d'un projet, figé sous
  // un nom. Son manifeste (JSON) et tout son contenu sont des copies figées (frozen_files, par empreinte) ; `ref` relie
  // une image ou une icône d'un tableau à sa copie (`asset:<clé>`, `icon:<id>`). Pas de clé étrangère vers l'espace
  // (trois tables possibles) : la suppression d'un espace emporte ses étiquettes (`dropSnapshots`).
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS space_snapshots (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        kind        TEXT NOT NULL CHECK (kind IN ('docs', 'boards', 'project')),
        space_id    INTEGER NOT NULL,
        name        TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        space_name  TEXT NOT NULL,
        manifest    TEXT NOT NULL REFERENCES frozen_files(hash),
        items       INTEGER NOT NULL DEFAULT 0,
        files       INTEGER NOT NULL DEFAULT 0,
        bytes       INTEGER NOT NULL DEFAULT 0,
        created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at  TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_space_snapshots_name ON space_snapshots (kind, space_id, name COLLATE NOCASE);
      CREATE TABLE IF NOT EXISTS space_snapshot_files (
        snapshot_id INTEGER NOT NULL REFERENCES space_snapshots(id) ON DELETE CASCADE,
        hash        TEXT NOT NULL REFERENCES frozen_files(hash),
        ref         TEXT NOT NULL DEFAULT '',
        name        TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (snapshot_id, hash, ref)
      );
      CREATE INDEX IF NOT EXISTS idx_space_snapshot_files_hash ON space_snapshot_files (hash);
      CREATE INDEX IF NOT EXISTS idx_space_snapshot_files_ref ON space_snapshot_files (ref);
    `);
  },
  // 35 — Espaces favoris de chacun (documentation, tableaux blancs, projets), pour l'Accueil et les listes. Pas de clé
  // étrangère vers l'espace (trois tables possibles) : sa suppression retire ses favoris.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS space_favorites (
        user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind       TEXT NOT NULL CHECK (kind IN ('docs', 'boards', 'project')),
        space_id   INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, kind, space_id)
      );
      CREATE INDEX IF NOT EXISTS idx_space_favorites_space ON space_favorites (kind, space_id);
    `);
  },
  // 36 — Filtres enregistrés d'un projet (Liste, Kanban, Gantt) : à soi, ou partagés avec tout le projet. Un filtre partagé
  // reste quand son auteur est supprimé (`user_id` passe à NULL) ; un filtre personnel part avec lui.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS ticket_filters (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
        name        TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        filters     TEXT NOT NULL DEFAULT '{}',
        shared      INTEGER NOT NULL DEFAULT 0 CHECK (shared IN (0, 1)),
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ticket_filters_project ON ticket_filters (project_id, shared);
      CREATE INDEX IF NOT EXISTS idx_ticket_filters_user ON ticket_filters (user_id);
      CREATE TRIGGER IF NOT EXISTS ticket_filters_personal_owner AFTER UPDATE OF user_id ON ticket_filters
        WHEN NEW.user_id IS NULL AND NEW.shared = 0
        BEGIN
          DELETE FROM ticket_filters WHERE id = NEW.id;
        END;
    `);
  },
  // 37 — Disposition de l'Accueil de chacun (blocs, ordre, tailles, réglages), en JSON ; `NULL` : celle par défaut.
  (db) => {
    const columns = db.all<{ name: string }>('PRAGMA table_info(users)');
    if (!columns.some((column) => column.name === 'home_layout')) db.exec('ALTER TABLE users ADD COLUMN home_layout TEXT');
  },
  // 38 — Documentation : dossier propre à un espace pour les pièces jointes glissées dans une note (PDF…) ; NULL : celui
  // réglé dans l'administration, « Attachments » par défaut. Les pièces jointes sont des nœuds `file` (sans contrainte
  // sur `kind`, rien d'autre à changer).
  (db) => {
    const columns = db.all<{ name: string }>('PRAGMA table_info(doc_spaces)');
    if (!columns.some((column) => column.name === 'attachment_folder')) db.exec('ALTER TABLE doc_spaces ADD COLUMN attachment_folder TEXT');
  },
  // 39 — Réactions emoji sur les tickets, les notes et les tableaux blancs : une ligne par personne et par emoji. Elles
  // partent avec leur ticket, leur note ou leur tableau (supprimés pour de bon) et avec la personne.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS reactions (
        target_kind TEXT NOT NULL CHECK (target_kind IN ('ticket', 'doc', 'board')),
        target_id   INTEGER NOT NULL,
        user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        emoji       TEXT NOT NULL,
        created_at  TEXT NOT NULL,
        PRIMARY KEY (target_kind, target_id, user_id, emoji)
      );
      CREATE INDEX IF NOT EXISTS idx_reactions_target ON reactions (target_kind, target_id, created_at);
      CREATE TRIGGER IF NOT EXISTS reactions_ticket_gone AFTER DELETE ON tickets
        BEGIN
          DELETE FROM reactions WHERE target_kind = 'ticket' AND target_id = OLD.id;
        END;
      CREATE TRIGGER IF NOT EXISTS reactions_doc_gone AFTER DELETE ON doc_nodes
        BEGIN
          DELETE FROM reactions WHERE target_kind = 'doc' AND target_id = OLD.id;
        END;
      CREATE TRIGGER IF NOT EXISTS reactions_board_gone AFTER DELETE ON board_nodes
        BEGIN
          DELETE FROM reactions WHERE target_kind = 'board' AND target_id = OLD.id;
        END;
    `);
  },
  // 40 — Réactions emoji aussi sur les commentaires des tickets (`comment`) et des notes (`docComment`) : la table est
  // refaite pour élargir la liste des cibles, ses réactions recopiées. Elles partent avec leur commentaire.
  (db) => {
    db.exec(`
      DROP TRIGGER IF EXISTS reactions_ticket_gone;
      DROP TRIGGER IF EXISTS reactions_doc_gone;
      DROP TRIGGER IF EXISTS reactions_board_gone;
      CREATE TABLE reactions_v40 (
        target_kind TEXT NOT NULL CHECK (target_kind IN ('ticket', 'doc', 'board', 'comment', 'docComment')),
        target_id   INTEGER NOT NULL,
        user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        emoji       TEXT NOT NULL,
        created_at  TEXT NOT NULL,
        PRIMARY KEY (target_kind, target_id, user_id, emoji)
      );
      INSERT INTO reactions_v40 (target_kind, target_id, user_id, emoji, created_at)
        SELECT target_kind, target_id, user_id, emoji, created_at FROM reactions ORDER BY rowid;
      DROP TABLE reactions;
      ALTER TABLE reactions_v40 RENAME TO reactions;
      CREATE INDEX IF NOT EXISTS idx_reactions_target ON reactions (target_kind, target_id, created_at);
      CREATE TRIGGER reactions_ticket_gone AFTER DELETE ON tickets
        BEGIN
          DELETE FROM reactions WHERE target_kind = 'ticket' AND target_id = OLD.id;
        END;
      CREATE TRIGGER reactions_doc_gone AFTER DELETE ON doc_nodes
        BEGIN
          DELETE FROM reactions WHERE target_kind = 'doc' AND target_id = OLD.id;
        END;
      CREATE TRIGGER reactions_board_gone AFTER DELETE ON board_nodes
        BEGIN
          DELETE FROM reactions WHERE target_kind = 'board' AND target_id = OLD.id;
        END;
      CREATE TRIGGER reactions_comment_gone AFTER DELETE ON ticket_comments
        BEGIN
          DELETE FROM reactions WHERE target_kind = 'comment' AND target_id = OLD.id;
        END;
      CREATE TRIGGER reactions_doc_comment_gone AFTER DELETE ON doc_comments
        BEGIN
          DELETE FROM reactions WHERE target_kind = 'docComment' AND target_id = OLD.id;
        END;
    `);
  },
  // 41 — Création des comptes (Administration → Authentification), « Non » par défaut. Un site qui se connectait déjà
  // par l'annuaire LDAP garde la création du compte à la première connexion (`ldap`). Rien d'autre à changer.
  (db) => {
    const raw = db.get<{ value: string }>("SELECT value FROM app_settings WHERE key = 'ldap'")?.value;
    let ldapOn = false;
    try {
      ldapOn = raw ? (JSON.parse(raw) as { enabled?: unknown }).enabled === true : false;
    } catch {
      ldapOn = false;
    }
    if (ldapOn) {
      db.run(
        "INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES ('signup', ?, ?)",
        JSON.stringify({ mode: 'ldap', roleId: null, domains: [], updatedAt: null }),
        new Date().toISOString(),
      );
    }
  },
  // 42 — Modèles des tableaux : la version exacte remise à chaque copie (`tpl.v`), base de la fusion qui reprend les
  // changements du modèle en gardant ceux de la copie. L'état actuel de chaque modèle y entre tout de suite.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS board_template_versions (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        template_id INTEGER NOT NULL REFERENCES board_nodes(id) ON DELETE CASCADE,
        version     TEXT NOT NULL,
        elements    BLOB NOT NULL,
        created_at  TEXT NOT NULL,
        UNIQUE (template_id, version)
      );
    `);
    const now = new Date().toISOString();
    for (const template of db.all<{ id: number; elements: string | null; updated_at: string }>("SELECT id, elements, updated_at FROM board_nodes WHERE kind = 'template'")) {
      db.run('INSERT OR IGNORE INTO board_template_versions (template_id, version, elements, created_at) VALUES (?, ?, ?, ?)', template.id, template.updated_at, gzipSync(template.elements || '[]'), now);
    }
  },
  // 43 — Module Tests (façon Squash TM) : espaces avec membres et groupes (vue test_access), arbre de dossiers, de
  // procédures et de modèles (`content` : la procédure en JSON, `links` : ce qu'elle cite), images et GIF de l'espace,
  // historique des versions, commentaires en fil, campagnes (liées au besoin à une livraison), exécutions (la procédure
  // copiée à leur lancement) et résultats par item. Les favoris, étiquettes d'espace et réactions acceptent désormais
  // les tests : leurs tables sont refaites pour élargir leur liste (CHECK), leurs lignes recopiées. Les fichiers des
  // étiquettes d'espace dépendent de leur étiquette : refaits d'abord, pour qu'aucune suppression ne parte en cascade.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS test_spaces (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        name        TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS test_members (
        space_id   INTEGER NOT NULL REFERENCES test_spaces(id) ON DELETE CASCADE,
        user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role       TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (space_id, user_id)
      );
      CREATE INDEX IF NOT EXISTS idx_test_members_user ON test_members (user_id);
      CREATE TABLE IF NOT EXISTS test_space_groups (
        space_id   INTEGER NOT NULL REFERENCES test_spaces(id) ON DELETE CASCADE,
        group_id   INTEGER NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
        role       TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (space_id, group_id)
      );
      CREATE INDEX IF NOT EXISTS idx_test_space_groups_group ON test_space_groups (group_id);
      CREATE VIEW IF NOT EXISTS test_access AS
        SELECT space_id, user_id, role, NULL AS group_id FROM test_members
        UNION ALL
        SELECT g.space_id, m.user_id, g.role, g.group_id FROM test_space_groups g JOIN user_group_members m ON m.group_id = g.group_id;
      CREATE TABLE IF NOT EXISTS test_nodes (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        space_id      INTEGER NOT NULL REFERENCES test_spaces(id) ON DELETE CASCADE,
        path          TEXT NOT NULL,
        kind          TEXT NOT NULL,
        content       TEXT NOT NULL DEFAULT '',
        revision      INTEGER NOT NULL DEFAULT 0,
        status        TEXT NOT NULL DEFAULT 'draft',
        priority      TEXT NOT NULL DEFAULT 'medium',
        chapter_count INTEGER NOT NULL DEFAULT 0,
        item_count    INTEGER NOT NULL DEFAULT 0,
        search_text   TEXT NOT NULL DEFAULT '',
        links         TEXT NOT NULL DEFAULT '{}',
        created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
        updated_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at    TEXT NOT NULL,
        updated_at    TEXT NOT NULL,
        deleted_at    TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_test_nodes_path ON test_nodes (space_id, kind = 'template', path COLLATE NOCASE) WHERE deleted_at IS NULL;
      CREATE TABLE IF NOT EXISTS test_assets (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        space_id   INTEGER NOT NULL REFERENCES test_spaces(id) ON DELETE CASCADE,
        key        TEXT NOT NULL UNIQUE,
        name       TEXT NOT NULL,
        mime       TEXT NOT NULL,
        size       INTEGER NOT NULL,
        width      INTEGER NOT NULL DEFAULT 0,
        height     INTEGER NOT NULL DEFAULT 0,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_test_assets_space ON test_assets (space_id);
      CREATE TABLE IF NOT EXISTS test_versions (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        node_id    INTEGER NOT NULL REFERENCES test_nodes(id) ON DELETE CASCADE,
        user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
        kind       TEXT NOT NULL DEFAULT 'edit',
        item_count INTEGER NOT NULL DEFAULT 0,
        hash       TEXT NOT NULL,
        content    BLOB NOT NULL,
        created_at TEXT NOT NULL,
        tag        TEXT,
        tagged_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
        tagged_at  TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_test_versions_node ON test_versions (node_id, id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_test_versions_tag ON test_versions (node_id, tag COLLATE NOCASE) WHERE tag IS NOT NULL;
      CREATE TABLE IF NOT EXISTS test_comments (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        node_id     INTEGER NOT NULL REFERENCES test_nodes(id) ON DELETE CASCADE,
        target      TEXT NOT NULL DEFAULT '',
        parent_id   INTEGER REFERENCES test_comments(id) ON DELETE CASCADE,
        user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
        body        TEXT NOT NULL,
        resolved_at TEXT,
        resolved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_test_comments_node ON test_comments (node_id, id);
      CREATE TABLE IF NOT EXISTS test_campaigns (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        space_id    INTEGER NOT NULL REFERENCES test_spaces(id) ON DELETE CASCADE,
        name        TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        version     TEXT NOT NULL DEFAULT '',
        status      TEXT NOT NULL DEFAULT 'planned',
        project_id  INTEGER REFERENCES projects(id) ON DELETE SET NULL,
        delivery_id INTEGER REFERENCES deliveries(id) ON DELETE SET NULL,
        starts_on   TEXT,
        ends_on     TEXT,
        created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_test_campaigns_space ON test_campaigns (space_id);
      CREATE INDEX IF NOT EXISTS idx_test_campaigns_delivery ON test_campaigns (delivery_id);
      CREATE TABLE IF NOT EXISTS test_runs (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        space_id    INTEGER NOT NULL REFERENCES test_spaces(id) ON DELETE CASCADE,
        campaign_id INTEGER REFERENCES test_campaigns(id) ON DELETE CASCADE,
        node_id     INTEGER REFERENCES test_nodes(id) ON DELETE SET NULL,
        title       TEXT NOT NULL,
        procedure   TEXT NOT NULL,
        assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        status      TEXT NOT NULL DEFAULT 'todo',
        counts      TEXT NOT NULL DEFAULT '{}',
        total       INTEGER NOT NULL DEFAULT 0,
        position    INTEGER NOT NULL DEFAULT 0,
        started_at  TEXT,
        finished_at TEXT,
        created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_test_runs_campaign ON test_runs (campaign_id, position);
      CREATE INDEX IF NOT EXISTS idx_test_runs_node ON test_runs (node_id, id);
      CREATE INDEX IF NOT EXISTS idx_test_runs_space ON test_runs (space_id);
      CREATE TABLE IF NOT EXISTS test_results (
        run_id     INTEGER NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
        item_id    TEXT NOT NULL,
        status     TEXT NOT NULL,
        comment    TEXT NOT NULL DEFAULT '',
        media      TEXT NOT NULL DEFAULT '[]',
        tickets    TEXT NOT NULL DEFAULT '[]',
        user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (run_id, item_id)
      );
    `);
    grantSystemRoles(db, 'global', { admin: ['tests.create', 'tests.manage'], member: ['tests.create'] });

    // Favoris : « tests » en plus.
    db.exec(`
      CREATE TABLE space_favorites_v43 (
        user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind       TEXT NOT NULL CHECK (kind IN ('docs', 'boards', 'project', 'tests')),
        space_id   INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, kind, space_id)
      );
      INSERT INTO space_favorites_v43 (user_id, kind, space_id, created_at) SELECT user_id, kind, space_id, created_at FROM space_favorites;
      DROP TABLE space_favorites;
      ALTER TABLE space_favorites_v43 RENAME TO space_favorites;
      CREATE INDEX IF NOT EXISTS idx_space_favorites_space ON space_favorites (kind, space_id);
    `);

    // Étiquettes d'espace : leurs fichiers (qui en dépendent) d'abord mis de côté, puis les deux tables refaites.
    db.exec(`
      CREATE TABLE space_snapshot_files_v43 (
        snapshot_id INTEGER NOT NULL,
        hash        TEXT NOT NULL,
        ref         TEXT NOT NULL DEFAULT '',
        name        TEXT NOT NULL DEFAULT ''
      );
      INSERT INTO space_snapshot_files_v43 (snapshot_id, hash, ref, name) SELECT snapshot_id, hash, ref, name FROM space_snapshot_files;
      DROP TABLE space_snapshot_files;
      CREATE TABLE space_snapshots_v43 (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        kind        TEXT NOT NULL CHECK (kind IN ('docs', 'boards', 'project', 'tests')),
        space_id    INTEGER NOT NULL,
        name        TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        space_name  TEXT NOT NULL,
        manifest    TEXT NOT NULL REFERENCES frozen_files(hash),
        items       INTEGER NOT NULL DEFAULT 0,
        files       INTEGER NOT NULL DEFAULT 0,
        bytes       INTEGER NOT NULL DEFAULT 0,
        created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at  TEXT NOT NULL
      );
      INSERT INTO space_snapshots_v43 (id, kind, space_id, name, description, space_name, manifest, items, files, bytes, created_by, created_at)
        SELECT id, kind, space_id, name, description, space_name, manifest, items, files, bytes, created_by, created_at FROM space_snapshots;
      DROP TABLE space_snapshots;
      ALTER TABLE space_snapshots_v43 RENAME TO space_snapshots;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_space_snapshots_name ON space_snapshots (kind, space_id, name COLLATE NOCASE);
      CREATE TABLE space_snapshot_files (
        snapshot_id INTEGER NOT NULL REFERENCES space_snapshots(id) ON DELETE CASCADE,
        hash        TEXT NOT NULL REFERENCES frozen_files(hash),
        ref         TEXT NOT NULL DEFAULT '',
        name        TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (snapshot_id, hash, ref)
      );
      INSERT INTO space_snapshot_files (snapshot_id, hash, ref, name) SELECT snapshot_id, hash, ref, name FROM space_snapshot_files_v43;
      DROP TABLE space_snapshot_files_v43;
      CREATE INDEX IF NOT EXISTS idx_space_snapshot_files_hash ON space_snapshot_files (hash);
      CREATE INDEX IF NOT EXISTS idx_space_snapshot_files_ref ON space_snapshot_files (ref);
    `);

    // Réactions : sur les procédures (`test`) et leurs commentaires (`testComment`) aussi.
    db.exec(`
      DROP TRIGGER IF EXISTS reactions_ticket_gone;
      DROP TRIGGER IF EXISTS reactions_doc_gone;
      DROP TRIGGER IF EXISTS reactions_board_gone;
      DROP TRIGGER IF EXISTS reactions_comment_gone;
      DROP TRIGGER IF EXISTS reactions_doc_comment_gone;
      CREATE TABLE reactions_v43 (
        target_kind TEXT NOT NULL CHECK (target_kind IN ('ticket', 'doc', 'board', 'comment', 'docComment', 'test', 'testComment')),
        target_id   INTEGER NOT NULL,
        user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        emoji       TEXT NOT NULL,
        created_at  TEXT NOT NULL,
        PRIMARY KEY (target_kind, target_id, user_id, emoji)
      );
      INSERT INTO reactions_v43 (target_kind, target_id, user_id, emoji, created_at)
        SELECT target_kind, target_id, user_id, emoji, created_at FROM reactions ORDER BY rowid;
      DROP TABLE reactions;
      ALTER TABLE reactions_v43 RENAME TO reactions;
      CREATE INDEX IF NOT EXISTS idx_reactions_target ON reactions (target_kind, target_id, created_at);
      CREATE TRIGGER reactions_ticket_gone AFTER DELETE ON tickets
        BEGIN
          DELETE FROM reactions WHERE target_kind = 'ticket' AND target_id = OLD.id;
        END;
      CREATE TRIGGER reactions_doc_gone AFTER DELETE ON doc_nodes
        BEGIN
          DELETE FROM reactions WHERE target_kind = 'doc' AND target_id = OLD.id;
        END;
      CREATE TRIGGER reactions_board_gone AFTER DELETE ON board_nodes
        BEGIN
          DELETE FROM reactions WHERE target_kind = 'board' AND target_id = OLD.id;
        END;
      CREATE TRIGGER reactions_comment_gone AFTER DELETE ON ticket_comments
        BEGIN
          DELETE FROM reactions WHERE target_kind = 'comment' AND target_id = OLD.id;
        END;
      CREATE TRIGGER reactions_doc_comment_gone AFTER DELETE ON doc_comments
        BEGIN
          DELETE FROM reactions WHERE target_kind = 'docComment' AND target_id = OLD.id;
        END;
      CREATE TRIGGER reactions_test_gone AFTER DELETE ON test_nodes
        BEGIN
          DELETE FROM reactions WHERE target_kind = 'test' AND target_id = OLD.id;
        END;
      CREATE TRIGGER reactions_test_comment_gone AFTER DELETE ON test_comments
        BEGIN
          DELETE FROM reactions WHERE target_kind = 'testComment' AND target_id = OLD.id;
        END;
    `);
  },
  // 44 — Réglages d'un espace de tests : `allow_latest` permet aux exigences de suivre la dernière version d'une note
  // (sinon une version étiquetée est exigée, « Non » par défaut), `failure_tickets` garde le bouton « Créer un ticket »
  // des exécutions (« Oui » par défaut, comme avant). Idempotente : une colonne déjà là n'est pas ajoutée de nouveau.
  (db) => {
    const columns = new Set(db.all<{ name: string }>('PRAGMA table_info(test_spaces)').map((column) => column.name));
    if (!columns.has('allow_latest')) db.exec('ALTER TABLE test_spaces ADD COLUMN allow_latest INTEGER NOT NULL DEFAULT 0');
    if (!columns.has('failure_tickets')) db.exec('ALTER TABLE test_spaces ADD COLUMN failure_tickets INTEGER NOT NULL DEFAULT 1');
  },
];

/** Ajoute des permissions aux rôles système existants (une seule fois : l'administrateur peut ensuite les retirer). */
function grantSystemRoles(db: Db, scope: 'global' | 'project', grants: Record<string, string[]>): void {
  for (const [roleKey, permissions] of Object.entries(grants)) {
    const role = db.get<{ id: number; permissions: string }>('SELECT id, permissions FROM roles WHERE scope = ? AND key = ?', scope, roleKey);
    if (!role) {
      continue;
    }
    const current = JSON.parse(role.permissions) as string[];
    if (current.includes('*')) {
      continue;
    }
    db.run('UPDATE roles SET permissions = ? WHERE id = ?', JSON.stringify([...new Set([...current, ...permissions])]), role.id);
  }
}

/** Applique les migrations en attente (jusqu'à `target` : utile pour tester une migration isolément). */
/**
 * Réparation. Une version de développement (les pièces jointes figées, jamais publiée sous ce numéro) a donné le numéro 32
 * à sa migration, quand la 2.27.0 publiée l'a donné aux groupes de personnes. Une base passée par elle est en version 32
 * (ou plus) sans les groupes, et la 2.27.0 ne les créait donc jamais (« no such table: doc_access »). On les crée ici,
 * une fois ; la migration 33 accepte que ses tables existent déjà.
 */
function repairSkippedGroups(db: Db, current: number): void {
  if (current < 32 || db.get('SELECT 1 AS found FROM sqlite_master WHERE type = ? AND name = ?', 'table', 'user_groups')) return;
  db.transaction(() => MIGRATIONS[31]!(db));
}

export function migrate(db: Db, target = MIGRATIONS.length): void {
  const row = db.get<{ user_version: number }>('PRAGMA user_version');
  const current = row?.user_version ?? 0;
  repairSkippedGroups(db, current);
  for (let version = current; version < Math.min(target, MIGRATIONS.length); version++) {
    db.transaction(() => {
      MIGRATIONS[version]!(db);
      db.exec(`PRAGMA user_version = ${version + 1}`);
    });
  }
}
