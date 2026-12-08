/**
 * Description OpenAPI 3.1 de l'API FastBoard.
 * Les corps de requête et les paramètres d'URL sont générés depuis les schémas de validation réels (`http/schemas.ts`) :
 * la documentation ne peut pas diverger des routes. Le test `openapi.test.ts` vérifie en plus que chaque route est décrite.
 */
import { LINK_REASONS, TICKET_STATUSES } from '../../shared/constants.ts';
import { APP_VERSION } from '../../shared/changelog.ts';
import { z } from '../http/validate.ts';
import * as S from '../http/schemas.ts';
import { arr, bool, componentSchemas, dateTime, int, nullable, obj, ref, str, type Schema } from './components.ts';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

interface Operation {
  method: Method;
  path: string;
  tag: string;
  summary: string;
  description?: string;
  /** `public` : sans authentification ; `any` : jeton d'API ou session ; `session` : interface uniquement. */
  access?: 'public' | 'any' | 'session';
  /** Permission requise (documentaire ; le serveur est la référence). */
  permission?: string;
  /** Description des paramètres de chemin. */
  params?: Record<string, string>;
  /** Paramètres de chemin textuels (entiers par défaut). */
  stringParams?: string[];
  body?: z.ZodType;
  rawBody?: { contentType: string; description: string };
  query?: z.ZodType;
  /** Paramètres supplémentaires (en-têtes…), déjà au format OpenAPI. */
  extraParams?: Schema[];
  /** Schéma de la réponse en cas de succès. */
  ok?: Schema;
  status?: number;
  /** Réponse non JSON. */
  okRaw?: { contentType: string; description: string };
}

const MAX_SAFE = 9007199254740991;

/** JSON Schema d'un schéma zod (entrée), nettoyé des détails inutiles à la lecture. */
function jsonSchema(schema: z.ZodType): Schema {
  const result = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any', target: 'draft-2020-12' }) as Schema;
  delete result.$schema;
  const clean = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(clean);
    } else if (node && typeof node === 'object') {
      const record = node as Record<string, unknown>;
      if (record.maximum === MAX_SAFE) delete record.maximum;
      Object.values(record).forEach(clean);
    }
  };
  clean(result);
  return result;
}

function queryParameters(schema: z.ZodType): Schema[] {
  const json = jsonSchema(schema) as { properties?: Record<string, Schema>; required?: string[] };
  return Object.entries(json.properties ?? {}).map(([name, property]) => {
    const { description, ...rest } = property as { description?: string } & Schema;
    return { name, in: 'query', required: json.required?.includes(name) ?? false, ...(description ? { description } : {}), schema: rest };
  });
}

const ok = (schema: Schema, description = 'Succès.'): Schema => ({ description, content: { 'application/json': { schema } } });
const errorResponse = (description: string): Schema => ({ description, content: { 'application/json': { schema: ref('Error') } } });

const ID = { id: 'Identifiant numérique.' };
const PROJECT_ID = { id: 'Identifiant du projet.' };
const DOC_SPACE_ID = { id: 'Identifiant de l’espace.' };
const DOC_NODE_ID = { id: 'Identifiant du fichier ou du dossier.' };
const BOARD_SPACE_ID = { id: 'Identifiant de l’espace de tableaux.' };
const BOARD_NODE_ID = { id: 'Identifiant du tableau ou du dossier.' };
const BOARD_ID = { id: 'Identifiant du tableau.' };
/** Thème de la bibliothèque du site. */
const SHARED_THEME = obj({ id: str(), theme: { type: 'object', description: 'label, mode, preset, primary, surface, colors, fonts' }, authorId: nullable(int()), authorName: str(), createdAt: str() });
const TICKET_ID = { id: 'Identifiant du ticket (champ `id`, pas la clé `APP-12`).' };

const OPERATIONS: Operation[] = [
  // --- Documentation ---------------------------------------------------------------------------------------------------
  { method: 'get', path: '/health', tag: 'Documentation', access: 'public', summary: 'État du serveur', ok: obj({ status: str() }) },
  {
    method: 'get',
    path: '/openapi.json',
    tag: 'Documentation',
    access: 'public',
    summary: 'Description OpenAPI de cette API',
    description: 'Ce document. Importable dans Postman, Insomnia ou n\'importe quel client OpenAPI.',
    okRaw: { contentType: 'application/json', description: 'Document OpenAPI 3.1.' },
  },
  {
    method: 'get',
    path: '/docs/guide.md',
    tag: 'Documentation',
    access: 'public',
    summary: 'Guide d\'utilisation pour une IA ou un script (Markdown)',
    description: "Concepts, recettes pas à pas et bonnes pratiques. À lire en premier pour faire travailler un agent sur le tableau.",
    okRaw: { contentType: 'text/markdown', description: 'Guide au format Markdown.' },
  },

  {
    method: 'get',
    path: '/app',
    tag: 'Documentation',
    access: 'public',
    summary: "Nom, logo, version et message de maintenance de l'application",
    ok: ref('AppInfo'),
  },
  {
    method: 'get',
    path: '/app/manifest.webmanifest',
    tag: 'Documentation',
    access: 'public',
    summary: "Manifeste de l'application installable (PWA)",
    description: "Nom et icônes de l'image de marque, raccourcis vers les modules activés ; en anglais si le navigateur le préfère (`Accept-Language`).",
    okRaw: { contentType: 'application/manifest+json', description: 'Manifeste Web App.' },
  },
  {
    method: 'get',
    path: '/app/icons/{name}.png',
    tag: 'Documentation',
    access: 'public',
    summary: "Icône de l'application installée, tirée du logo",
    description: '`name` : `icon-192`, `icon-512`, `maskable-192`, `maskable-512` ou `apple-touch-icon`. 404 tant que les icônes par défaut (`/icons/…`) sont utilisées.',
    params: { name: 'Nom de l’icône.' },
    stringParams: ['name'],
    okRaw: { contentType: 'image/png', description: 'Image PNG.' },
  },
  { method: 'get', path: '/app/logo', tag: 'Documentation', access: 'public', summary: "Logo de l'application", okRaw: { contentType: 'image/*', description: 'Image (404 si le logo par défaut est utilisé).' } },

  // --- Authentification ------------------------------------------------------------------------------------------------
  {
    method: 'post',
    path: '/auth/login',
    tag: 'Authentification',
    access: 'public',
    summary: 'Ouvrir une session (cookie)',
    description: "Réservé à l'interface. **Pour un script ou une IA, utilisez plutôt un jeton d'API** (`Authorization: Bearer fb_…`).",
    body: S.loginSchema,
    ok: obj({ user: ref('Me') }),
  },
  {
    method: 'post',
    path: '/auth/signup',
    tag: 'Authentification',
    access: 'public',
    summary: 'Créer son compte (inscription ouverte)',
    description:
      "Seulement si l'administrateur a ouvert les inscriptions (`signup` vrai dans `GET /app`), et pour une adresse d'un domaine accepté s'il en a fixé. Crée un compte local avec le rôle prévu pour les inscriptions et ouvre la session (cookie). Réservé à l'interface : chaque essai compte dans une limite par adresse IP.",
    body: S.signupSchema,
    status: 201,
    ok: obj({ user: ref('Me') }),
  },
  { method: 'post', path: '/auth/logout', tag: 'Authentification', access: 'public', summary: 'Fermer la session', ok: ref('Ok') },
  {
    method: 'get',
    path: '/me',
    tag: 'Authentification',
    summary: 'Qui suis-je ? (compte, permissions, jeton utilisé)',
    description: "Premier appel recommandé pour un agent : vérifie que le jeton fonctionne et indique ses limites (`token.scope`, `token.projectIds`).",
    ok: obj({ user: ref('Me'), token: { oneOf: [ref('TokenInfo'), { type: 'null' }] } }),
  },

  // --- Jetons d'API ----------------------------------------------------------------------------------------------------
  {
    method: 'get',
    path: '/me/tokens',
    tag: "Jetons d'API",
    access: 'session',
    summary: 'Lister mes jetons',
    ok: obj({ tokens: arr(ref('ApiToken')) }),
  },
  {
    method: 'post',
    path: '/me/tokens',
    tag: "Jetons d'API",
    access: 'session',
    permission: 'tokens.create',
    summary: 'Créer un jeton',
    description:
      "Le secret (`secret`, commence par `fb_`) n'est **affiché qu'une seule fois** : copiez-le immédiatement. Le jeton agit avec vos droits, limités par sa portée (`read`/`write`) et, si renseignée, sa liste de projets.",
    body: S.createTokenSchema,
    status: 201,
    ok: obj({ token: ref('ApiToken'), secret: str("Secret en clair, à transmettre à l'agent. Non récupérable ensuite.") }),
  },
  {
    method: 'patch',
    path: '/me/tokens/{id}',
    tag: "Jetons d'API",
    access: 'session',
    summary: "Renommer (nom d'affichage) ou prolonger un de mes jetons",
    description: "`expiresInDays` repart d'aujourd'hui (un jeton expiré peut ainsi être prolongé) ; `null` = n'expire plus. Un jeton révoqué ne peut plus être modifié.",
    params: { id: 'Identifiant du jeton.' },
    body: S.updateTokenSchema,
    ok: obj({ token: ref('ApiToken') }),
  },
  {
    method: 'post',
    path: '/me/tokens/{id}/reveal',
    tag: "Jetons d'API",
    access: 'session',
    summary: 'Réafficher le secret d\'un de mes jetons',
    description: "Exige le mot de passe du compte. Possible pour les jetons créés depuis la version 1.1 (`revealable`), dont le secret est conservé chiffré.",
    params: { id: 'Identifiant du jeton.' },
    body: S.revealTokenSchema,
    ok: obj({ secret: str('Secret du jeton (`fb_…`).') }),
  },
  {
    method: 'delete',
    path: '/me/tokens/{id}',
    tag: "Jetons d'API",
    access: 'session',
    summary: 'Révoquer un de mes jetons',
    params: { id: 'Identifiant du jeton.' },
    ok: ref('Ok'),
  },

  // --- Assistant IA ------------------------------------------------------------------------------------------------------
  {
    method: 'post',
    path: '/ai/chat',
    tag: 'Assistant IA',
    access: 'session',
    permission: 'ai.use (et ai.read / ai.write dans le projet)',
    summary: "Poser une question à l'assistant IA (réponse en flux)",
    description: "Réponse `text/event-stream` : évènements `model`, `step` (outil utilisé), `thought` (raisonnement exposé par le modèle), `change` (modification faite ou proposée, avec ses différences et de quoi l'annuler), `message` (réponse Markdown), `error`, `done` ({changes}). L'assistant lit avec les droits de la personne ; il ne modifie que si `allowWrite` est vrai et que la personne a `ai.write` plus la permission concernée. Avec `writeMode: propose`, il ne fait que proposer : l'interface applique ensuite les propositions validées avec l'API habituelle.",
    body: S.aiChatSchema,
    okRaw: { contentType: 'text/event-stream', description: 'Flux d’évènements JSON (une ligne « data: … » par évènement).' },
  },

  {
    method: 'post',
    path: '/ai/theme',
    tag: 'Assistant IA',
    access: 'session',
    permission: 'ai.use',
    summary: "Demander un thème à l'IA",
    description:
      "Thème personnalisé proposé d'après une description (ou retouche de `theme`, le thème en cours d'édition). Rien n'est enregistré : ajoutez-le aux thèmes de la personne avec `PATCH /me` (`appearance.customThemes`). Le thème est validé comme un thème importé et ses contrastes de texte sont corrigés. Erreur 502 si le fournisseur d'IA échoue ou ne renvoie pas de thème lisible.",
    body: S.aiThemeSchema,
    ok: obj({ theme: { type: 'object', description: 'Thème personnalisé : id (`custom-…`), label, mode, preset, primary, surface, colors, fonts.' } }),
  },
  {
    method: 'get',
    path: '/ai/models',
    tag: 'Assistant IA',
    access: 'session',
    permission: 'ai.use',
    summary: 'Modèles proposés dans le panneau de l’assistant',
    ok: obj({ models: arr({ type: 'object', description: 'ref (à passer dans `model`), id, label, provider, vision, contextWindow, reasoning, reasoningOptions (réglages de réflexion du modèle : `id` à passer dans `reasoning`, `label`)' }), defaultModel: str('Référence du modèle par défaut.') }),
  },
  {
    method: 'post',
    path: '/ai/renders/{id}',
    tag: 'Assistant IA',
    access: 'session',
    permission: 'ai.use',
    summary: 'Renvoyer une image dessinée pour le modèle',
    description:
      "Pendant une réponse, l'évènement `render` demande au panneau une image que le serveur ne sait pas dessiner : un tableau blanc (`kind: board`, entier ou une zone, à la largeur donnée) ou une image réduite (`kind: image`). Le panneau la renvoie ici en adresse `data:` (PNG, JPEG ou WebP), ou explique pourquoi il n'a pas pu. Seule la personne qui a posé la question peut répondre, dans le délai.",
    params: { id: 'Identifiant donné par l’évènement `render`.' },
    stringParams: ['id'],
    body: S.aiRenderResultSchema,
    ok: obj({ ok: bool() }),
  },
  { method: 'get', path: '/ai/conversations', tag: 'Assistant IA', access: 'session', permission: 'ai.use', summary: 'Mes 50 dernières conversations avec l’assistant', ok: obj({ conversations: arr({ type: 'object', description: 'id, title, messageCount, createdAt, updatedAt' }) }) },
  { method: 'get', path: '/ai/conversations/{id}', tag: 'Assistant IA', access: 'session', permission: 'ai.use', summary: 'Rouvrir une conversation', params: { id: 'Identifiant de la conversation.' }, stringParams: ['id'], ok: obj({ conversation: { type: 'object', description: 'id, title, context, turns, messageCount, createdAt, updatedAt' } }) },
  {
    method: 'put',
    path: '/ai/conversations/{id}',
    tag: 'Assistant IA',
    access: 'session',
    permission: 'ai.use',
    summary: 'Enregistrer une conversation',
    description: 'Crée ou remplace la conversation (identifiant choisi par l’interface) ; seules les 50 plus récentes de chaque personne sont gardées.',
    params: { id: 'Identifiant de la conversation (8 à 64 lettres, chiffres ou tirets).' },
    stringParams: ['id'],
    body: S.aiConversationSchema,
    ok: obj({ conversation: { type: 'object' } }),
  },
  { method: 'delete', path: '/ai/conversations/{id}', tag: 'Assistant IA', access: 'session', permission: 'ai.use', summary: 'Supprimer une conversation', params: { id: 'Identifiant de la conversation.' }, stringParams: ['id'], ok: obj({ ok: bool() }) },

  // --- Notifications ----------------------------------------------------------------------------------------------------
  {
    method: 'get',
    path: '/me/notifications',
    tag: 'Notifications',
    summary: 'Mes notifications (tickets suivis, assignations, mentions)',
    description:
      'Du plus récent au plus ancien, paginé par curseur (`before` / `nextBefore`). `category` filtre une catégorie. `unread` : nombre total de non lues ; `counts` : par catégorie, toutes et non lues.',
    query: S.notificationQuerySchema,
    ok: obj({ notifications: arr(ref('Notification')), unread: int(), counts: ref('NotificationCounts'), nextBefore: { oneOf: [int(), { type: 'null' }] } }),
  },
  {
    method: 'post',
    path: '/me/notifications/read',
    tag: 'Notifications',
    summary: 'Marquer des notifications comme lues',
    description: 'Celles de `ids`, sinon toutes (d’une catégorie si `category` est donnée).',
    body: S.markReadSchema,
    ok: obj({ unread: int(), counts: ref('NotificationCounts') }),
  },
  {
    method: 'delete',
    path: '/me/notifications',
    tag: 'Notifications',
    summary: 'Effacer des notifications',
    description: 'Toutes, celles d’une catégorie (`category`), ou seulement les lues (`read=true`). Les autres onglets les retirent aussi.',
    query: S.notificationDeleteSchema,
    ok: obj({ removed: int(), unread: int(), counts: ref('NotificationCounts') }),
  },
  { method: 'delete', path: '/me/notifications/{id}', tag: 'Notifications', summary: 'Effacer une notification', params: { id: 'Identifiant de la notification.' }, ok: obj({ removed: int(), unread: int(), counts: ref('NotificationCounts') }) },
  { method: 'post', path: '/tickets/{id}/watch', tag: 'Notifications', summary: 'Suivre un ticket (être notifié de ses changements)', params: TICKET_ID, ok: obj({ ticket: ref('Ticket') }) },
  { method: 'delete', path: '/tickets/{id}/watch', tag: 'Notifications', summary: 'Ne plus suivre un ticket', params: TICKET_ID, ok: obj({ ticket: ref('Ticket') }) },
  {
    method: 'get',
    path: '/me/notification-settings',
    tag: 'Notifications',
    summary: 'Mes niveaux de notification, projet par projet',
    description:
      'Un réglage par projet visible. `level` : `all` (toute l’activité des tickets du projet), `participating` (par défaut : tickets suivis — créés, assignés, commentés, où l’on est mentionné ou suivis avec « Suivre » —, assignations et mentions), `mentions` (seulement les mentions `@`), `none` (rien, mentions comprises). Les mentions dans la documentation ne dépendent pas d’un projet : elles sont toujours notifiées.',
    ok: obj({ settings: arr(ref('NotificationSetting')), defaultLevel: str('Niveau des projets sans réglage.', { enum: ['participating'] }) }),
  },
  {
    method: 'put',
    path: '/me/notification-settings/{id}',
    tag: 'Notifications',
    summary: 'Choisir mon niveau de notification pour un projet',
    description: 'Il suffit de voir le projet. Diffusé en direct aux autres onglets de la personne (`notifications.settings`).',
    params: PROJECT_ID,
    body: S.notificationSettingSchema,
    ok: obj({ setting: ref('NotificationSetting') }),
  },

  // --- Profil ----------------------------------------------------------------------------------------------------------
  { method: 'patch', path: '/me', tag: 'Profil', access: 'session', summary: 'Modifier mon nom ou mon thème', description: '`appearance` : thèmes personnalisés (couleurs réglées une à une, polices), polices et largeur du texte des notes.', body: S.profileSchema, ok: obj({ user: ref('Me') }) },
  { method: 'get', path: '/themes/shared', tag: 'Profil', summary: 'Thèmes partagés du site', description: 'Thèmes personnalisés publiés par les personnes du site, à ajouter à ses propres thèmes.', ok: obj({ themes: arr(SHARED_THEME) }) },
  { method: 'post', path: '/themes/shared', tag: 'Profil', access: 'session', summary: 'Publier un thème dans la bibliothèque', body: S.sharedThemeSchema, status: 201, ok: obj({ theme: SHARED_THEME }) },
  { method: 'delete', path: '/themes/shared/{id}', tag: 'Profil', access: 'session', permission: 'son auteur, ou `settings.manage`', summary: 'Retirer un thème de la bibliothèque', params: { id: 'Identifiant du thème partagé.' }, stringParams: ['id'], ok: ref('Ok') },
  { method: 'post', path: '/me/password', tag: 'Profil', access: 'session', summary: 'Changer mon mot de passe', body: S.passwordSchema, ok: ref('Ok') },
  {
    method: 'put',
    path: '/me/avatar',
    tag: 'Profil',
    access: 'session',
    summary: 'Définir mon image de profil',
    rawBody: { contentType: 'image/png | image/jpeg | image/webp', description: "Contenu binaire de l'image (512 Ko maximum)." },
    ok: obj({ user: ref('Me') }),
  },
  { method: 'delete', path: '/me/avatar', tag: 'Profil', access: 'session', summary: 'Supprimer mon image de profil', ok: obj({ user: ref('Me') }) },
  { method: 'get', path: '/users', tag: 'Profil', summary: 'Annuaire des utilisateurs actifs', ok: obj({ users: arr(ref('UserSummary')) }) },
  {
    method: 'get',
    path: '/users/{id}/avatar',
    tag: 'Profil',
    summary: "Image de profil d'un utilisateur",
    params: { id: "Identifiant de l'utilisateur." },
    okRaw: { contentType: 'image/*', description: 'Image (404 si aucune).' },
  },
  {
    method: 'get',
    path: '/users/{id}/summary',
    tag: 'Profil',
    summary: "Résumé de l'activité d'un utilisateur",
    description: 'Projets communs, tickets assignés en cours, actions des 30 derniers jours : limité aux projets que vous pouvez voir.',
    params: { id: "Identifiant de l'utilisateur." },
    ok: obj({ summary: ref('UserSummaryPage') }),
  },
  {
    method: 'get',
    path: '/search',
    tag: 'Recherche',
    summary: 'Recherche globale (projets, tickets, utilisateurs)',
    description: 'Accents et casse ignorés ; une clé exacte (`APP-12`) arrive en tête. Chaque type retourne au plus `limit` résultats et son `total`.',
    query: S.searchQuerySchema,
    ok: ref('SearchResult'),
  },
  {
    method: 'get',
    path: '/roles',
    tag: 'Profil',
    summary: 'Rôles disponibles',
    description: 'Par défaut les rôles de projet (pour inviter un membre). `?scope=global` exige une permission d\'administration.',
    ok: obj({ roles: arr(ref('Role')) }),
  },

  // --- Projets ---------------------------------------------------------------------------------------------------------
  { method: 'get', path: '/projects', tag: 'Projets', summary: 'Lister les projets accessibles', ok: obj({ projects: arr(ref('ProjectSummary')) }) },
  {
    method: 'post',
    path: '/projects',
    tag: 'Projets',
    permission: 'projects.create',
    summary: 'Créer un projet',
    description: "Le créateur devient propriétaire ; trois catégories par défaut sont créées. Indisponible avec un jeton limité à certains projets.",
    body: S.createProjectSchema,
    status: 201,
    ok: obj({ project: ref('Project') }),
  },
  {
    method: 'get',
    path: '/projects/{id}',
    tag: 'Projets',
    summary: "Instantané complet d'un projet",
    description:
      "Projet, membres, utilisateurs, catégories, livraisons, **tous les tickets** et vos permissions. Pour un gros projet, préférez `GET /projects/{id}/tickets` avec des filtres.",
    params: PROJECT_ID,
    ok: ref('ProjectSnapshot'),
  },
  {
    method: 'get',
    path: '/projects/{id}/export',
    tag: 'Projets',
    summary: 'Exporter un projet (JSON complet ou CSV des tickets)',
    description: "`format=json` : projet, réglages, membres, listes, livraisons et tickets avec commentaires, pièces jointes (métadonnées) et historique. `format=csv` : une ligne par ticket (séparateur « ; », UTF-8 avec BOM).",
    params: PROJECT_ID,
    query: S.exportQuerySchema,
    okRaw: { contentType: 'application/json | text/csv', description: 'Fichier en téléchargement.' },
  },
  {
    method: 'patch',
    path: '/projects/{id}',
    tag: 'Projets',
    permission: 'project.edit',
    summary: 'Modifier un projet (nom, clé, description, archivage, réglages)',
    description: "`settings` fusionne les automatisations (`autoMoveDone`, `autoReopen`, `confetti`) et, avec `columns`, les six colonnes du Kanban (ordre, noms, couleurs, masquage). Les statuts eux-mêmes sont fixes.",
    params: PROJECT_ID,
    body: S.updateProjectSchema,
    ok: obj({ project: ref('Project') }),
  },
  {
    method: 'delete',
    path: '/projects/{id}',
    tag: 'Projets',
    access: 'session',
    permission: 'project.delete',
    summary: 'Supprimer un projet (irréversible)',
    description: "Réservé à l'interface : un jeton d'API ne peut pas supprimer de projet.",
    params: PROJECT_ID,
    ok: ref('Ok'),
  },
  {
    method: 'get',
    path: '/projects/{id}/tickets',
    tag: 'Tickets',
    summary: 'Lister les tickets (filtres, pagination)',
    description:
      "Triés par numéro. `total` est le nombre de tickets correspondant aux filtres, avant pagination. Exemples : `?status=in_progress,blocked`, `?assigneeId=me`, `?key=APP-12`, `?q=paiement&limit=20`.",
    params: PROJECT_ID,
    query: S.ticketQuerySchema,
    ok: obj({ tickets: arr(ref('Ticket')), total: int() }),
  },
  {
    method: 'post',
    path: '/projects/{id}/tickets',
    tag: 'Tickets',
    permission: 'ticket.create',
    summary: 'Créer un ticket',
    params: PROJECT_ID,
    body: S.createTicketSchema,
    status: 201,
    ok: obj({ ticket: ref('Ticket') }),
  },
  {
    method: 'get',
    path: '/projects/{id}/filters',
    tag: 'Filtres enregistrés',
    summary: 'Filtres enregistrés du projet',
    description: 'Les vôtres, puis ceux que d’autres ont partagés avec le projet (avec le nom de leur auteur).',
    params: PROJECT_ID,
    ok: obj({ filters: arr(ref('SavedFilter')) }),
  },
  {
    method: 'post',
    path: '/projects/{id}/filters',
    tag: 'Filtres enregistrés',
    summary: 'Enregistrer un filtre',
    description: 'Un filtre partagé (`shared`) est visible et utilisable par tout le projet ; il est diffusé en direct (`filter.saved`).',
    params: PROJECT_ID,
    body: S.savedFilterSchema,
    status: 201,
    ok: obj({ filter: ref('SavedFilter') }),
  },
  {
    method: 'patch',
    path: '/filters/{id}',
    tag: 'Filtres enregistrés',
    summary: 'Modifier un filtre enregistré',
    description: 'Son auteur, ou qui gère le projet (`project.edit`). Seul l’auteur peut ne plus le partager (il le garde pour lui).',
    params: { id: 'Identifiant du filtre.' },
    body: S.savedFilterPatchSchema,
    ok: obj({ filter: ref('SavedFilter') }),
  },
  {
    method: 'delete',
    path: '/filters/{id}',
    tag: 'Filtres enregistrés',
    summary: 'Supprimer un filtre enregistré',
    description: 'Son auteur, ou qui gère le projet (`project.edit`).',
    params: { id: 'Identifiant du filtre.' },
    ok: obj({ ok: bool() }),
  },
  {
    method: 'get',
    path: '/projects/{id}/activity',
    tag: 'Activité',
    summary: "Journal d'activité du projet",
    description:
      "Tout ce qui se passe sur le tableau, du plus récent au plus ancien. Paginé par curseur : tant que `nextBefore` n'est pas `null`, rappelez avec `?before=<nextBefore>`. Les actions faites par un agent portent `via` (nom du jeton).",
    params: PROJECT_ID,
    query: S.activityQuerySchema,
    ok: obj({ activities: arr(ref('Activity')), nextBefore: { oneOf: [int(), { type: 'null' }], description: 'Curseur de la page suivante, ou `null`.' } }),
  },
  {
    method: 'post',
    path: '/activities/{id}/comments',
    tag: 'Activité',
    permission: 'comment.create',
    summary: 'Commenter un évènement du journal',
    description: 'Les personnes mentionnées (`@[Nom](user:ID)`) sont notifiées. Diffusé en direct (`activity.comment`).',
    params: { id: "Identifiant de l'évènement." },
    body: S.activityCommentSchema,
    status: 201,
    ok: obj({ comment: ref('ActivityComment') }),
  },
  {
    method: 'patch',
    path: '/activity-comments/{id}',
    tag: 'Activité',
    permission: 'comment.create',
    summary: 'Modifier son commentaire du journal',
    params: { id: 'Identifiant du commentaire.' },
    body: S.activityCommentSchema,
    ok: obj({ comment: ref('ActivityComment') }),
  },
  {
    method: 'delete',
    path: '/activity-comments/{id}',
    tag: 'Activité',
    summary: 'Supprimer un commentaire du journal',
    description: 'Son auteur, ou une personne ayant `comment.moderate`. Suppression logique.',
    params: { id: 'Identifiant du commentaire.' },
    ok: obj({ comment: ref('ActivityComment') }),
  },

  // --- Membres ---------------------------------------------------------------------------------------------------------
  {
    method: 'post',
    path: '/projects/{id}/members',
    tag: 'Membres',
    permission: 'project.members',
    summary: 'Ajouter un membre',
    description: 'On ne peut attribuer qu\'un rôle dont les permissions sont incluses dans les siennes.',
    params: PROJECT_ID,
    body: S.memberSchema,
    status: 201,
    ok: ref('Ok'),
  },
  {
    method: 'patch',
    path: '/projects/{id}/members/{userId}',
    tag: 'Membres',
    permission: 'project.members',
    summary: "Changer le rôle d'un membre",
    params: { ...PROJECT_ID, userId: "Identifiant de l'utilisateur." },
    body: S.memberRoleSchema,
    ok: ref('Ok'),
  },
  {
    method: 'delete',
    path: '/projects/{id}/members/{userId}',
    tag: 'Membres',
    summary: 'Retirer un membre (ou quitter le projet soi-même)',
    description: "Nécessite `project.members`, sauf pour se retirer soi-même. Le dernier propriétaire ne peut pas partir.",
    params: { ...PROJECT_ID, userId: "Identifiant de l'utilisateur." },
    ok: ref('Ok'),
  },
  {
    method: 'put',
    path: '/projects/{id}/groups/{groupId}',
    tag: 'Membres',
    permission: 'project.members',
    summary: 'Ajouter un groupe au projet, ou changer son rôle',
    description:
      'Les membres du groupe ont accès au projet avec ce rôle (jamais propriétaire). Une personne garde aussi son rôle direct : ses permissions sont celles de tous ses rôles réunies. Ajouter ou retirer quelqu’un du groupe change ses droits aussitôt.',
    params: { ...PROJECT_ID, groupId: 'Identifiant du groupe.' },
    body: S.projectGroupSchema,
    ok: obj({ groups: arr(ref('ProjectGroup')) }),
  },
  {
    method: 'delete',
    path: '/projects/{id}/groups/{groupId}',
    tag: 'Membres',
    permission: 'project.members',
    summary: 'Retirer un groupe du projet',
    description: 'Ses membres perdent aussitôt les droits qu’ils ne tenaient que de lui (pages ouvertes comprises).',
    params: { ...PROJECT_ID, groupId: 'Identifiant du groupe.' },
    ok: obj({ groups: arr(ref('ProjectGroup')) }),
  },

  // --- Groupes ---------------------------------------------------------------------------------------------------------
  { method: 'get', path: '/groups', tag: 'Groupes', summary: 'Groupes de personnes', description: 'Tous les groupes, avec leurs membres : chacun peut les ajouter à ce qu’il partage.', ok: obj({ groups: arr(ref('Group')) }) },
  { method: 'post', path: '/groups', tag: 'Groupes', permission: 'groups.create', summary: 'Créer un groupe', description: 'Qui crée le groupe en devient gestionnaire.', body: S.groupSchema, status: 201, ok: obj({ group: ref('Group') }) },
  { method: 'get', path: '/groups/{id}', tag: 'Groupes', summary: 'Un groupe, et où il a accès', description: '`access` : projets et espaces où le groupe a accès, parmi ceux que vous voyez.', params: { id: 'Identifiant du groupe.' }, ok: obj({ group: ref('Group'), access: arr(ref('GroupAccess')) }) },
  { method: 'patch', path: '/groups/{id}', tag: 'Groupes', permission: 'gestionnaire du groupe, ou `groups.manage`', summary: 'Renommer ou décrire un groupe', params: { id: 'Identifiant du groupe.' }, body: S.groupPatchSchema, ok: obj({ group: ref('Group') }) },
  { method: 'delete', path: '/groups/{id}', tag: 'Groupes', permission: 'gestionnaire du groupe, ou `groups.manage`', summary: 'Supprimer un groupe', description: 'Ses membres perdent aussitôt les accès qu’ils ne tenaient que de lui.', params: { id: 'Identifiant du groupe.' }, ok: ref('Ok') },
  {
    method: 'put',
    path: '/groups/{id}/members/{userId}',
    tag: 'Groupes',
    permission: 'gestionnaire du groupe, ou `groups.manage`',
    summary: 'Ajouter une personne au groupe, ou changer son rôle',
    description: 'Elle reçoit aussitôt les accès du groupe (projets, documentation, tableaux blancs). Un groupe garde au moins un gestionnaire.',
    params: { id: 'Identifiant du groupe.', userId: 'Identifiant de la personne.' },
    body: S.groupMemberSchema,
    ok: obj({ group: ref('Group') }),
  },
  {
    method: 'delete',
    path: '/groups/{id}/members/{userId}',
    tag: 'Groupes',
    summary: 'Retirer une personne du groupe (ou le quitter)',
    description: 'Retirer quelqu’un d’autre est réservé aux gestionnaires. La personne perd aussitôt les droits qu’elle ne tenait que du groupe, y compris dans les pages et éditions ouvertes, la recherche et l’assistant IA.',
    params: { id: 'Identifiant du groupe.', userId: 'Identifiant de la personne.' },
    ok: obj({ group: ref('Group') }),
  },

  // --- Accueil et espaces favoris -------------------------------------------------------------------------------------
  {
    method: 'get',
    path: '/graph',
    tag: 'Accueil',
    summary: 'Vue en graphe',
    description:
      'Comme la vue en graphe d’Obsidian : notes, tickets et tableaux blancs (`nodes`) et leurs liens (`edges` : liens entre notes, mentions @, Fast Elements, dépendances, sous-tickets). Avec `scope=doc|ticket|board`, graphe local de l’élément jusqu’à `depth` pas ; avec `scope=docSpace|boardSpace|project`, tout l’espace, plus ce qui le relie à l’extérieur (`inScope: false`). Limité à ce que la personne peut voir.',
    query: S.graphQuerySchema,
    ok: obj({ graph: ref('Graph') }),
  },
  {
    method: 'get',
    path: '/me/home',
    tag: 'Accueil',
    summary: 'Mon accueil',
    description:
      'En un appel : `recent` (notes, tableaux et tickets que vous avez modifiés récemment), `assigned` (tickets ouverts dont votre part n’est pas finie, en retard d’abord), `favorites` (espaces et projets favoris), `bookmarks` (documents favoris), `notifications` (mentions et assignations non lues) et `layout` (la disposition choisie de l’Accueil).',
    ok: obj({ home: ref('Home') }),
  },
  {
    method: 'put',
    path: '/me/home-layout',
    tag: 'Accueil',
    summary: 'Disposer mon accueil',
    description:
      'Les blocs de l’Accueil, dans l’ordre, avec leur taille et leurs réglages : ceux d’origine (`favorites`, `assigned`, `notifications`, `recent`, `bookmarks`) et des blocs de suivi (`status`, `overdue`, `upcoming`, `project`, `deliveries`, `savedFilter`, `activity`). Un réglage inconnu d’un type est ignoré. `layout: null` revient à la disposition par défaut. Vos autres onglets reçoivent `homeLayout.changed`.',
    body: S.homeLayoutSchema,
    ok: obj({ layout: ref('HomeLayout') }),
  },
  {
    method: 'get',
    path: '/me/board',
    tag: 'Accueil',
    summary: 'Mon tableau',
    description:
      'Les tickets qui vous sont assignés (une ligne d’avancement à votre nom) dans tous vos projets non archivés, avec les listes de chaque projet (catégories, priorités, composants, livraisons), ses personnes et vos permissions dans chacun. Les mises à jour arrivent en direct avec le message WebSocket `{ "t": "subscribe.mine" }`.',
    ok: obj({ board: ref('PersonalBoard') }),
  },
  {
    method: 'get',
    path: '/me/activity',
    tag: 'Accueil',
    summary: 'Activité qui me concerne',
    description: 'Dans tous vos projets : vos actions, et tout ce qui touche les tickets qui vous sont assignés. Mêmes filtres et même pagination que l’activité d’un projet.',
    query: S.activityQuerySchema,
    ok: obj({ activities: arr(ref('Activity')), nextBefore: { oneOf: [int(), { type: 'null' }], description: 'Curseur de la page suivante, ou `null`.' } }),
  },
  { method: 'get', path: '/me/favorites', tag: 'Accueil', summary: 'Mes espaces favoris', description: 'Espaces de documentation, de tableaux blancs et projets, par nom.', ok: obj({ favorites: arr(ref('FavoriteSpace')) }) },
  { method: 'put', path: '/me/favorites/{kind}/{id}', tag: 'Accueil', summary: 'Mettre un espace en favori', description: 'Il faut voir l’espace (ou le projet).', params: { kind: 'Type d’espace : `docs`, `boards` ou `project`.', id: 'Identifiant de l’espace (ou du projet).' }, stringParams: ['kind'], ok: obj({ favorites: arr(ref('FavoriteSpace')) }) },
  { method: 'delete', path: '/me/favorites/{kind}/{id}', tag: 'Accueil', summary: 'Retirer un espace des favoris', params: { kind: 'Type d’espace : `docs`, `boards` ou `project`.', id: 'Identifiant de l’espace (ou du projet).' }, stringParams: ['kind'], ok: obj({ favorites: arr(ref('FavoriteSpace')) }) },

  // --- Étiquettes d'espace ---------------------------------------------------------------------------------------------
  { method: 'get', path: '/snapshots', tag: 'Étiquettes d’espace', summary: 'Étiquettes d’un espace ou d’un projet', description: 'Les plus récentes d’abord. Membres de l’espace (ou du projet).', query: S.snapshotListSchema, ok: obj({ snapshots: arr(ref('SpaceSnapshot')) }) },
  {
    method: 'post',
    path: '/snapshots',
    tag: 'Étiquettes d’espace',
    permission: 'éditeur de l’espace, ou « Configurer le projet »',
    summary: 'Poser une étiquette sur un espace',
    description:
      'Fige tout le contenu de l’espace tel qu’il est : arbre, notes et modèles, images (documentation) ; tableaux, modèles, leurs images et icônes ajoutées (tableaux blancs) ; export complet et fichiers joints (projet). Les copies sont indépendantes de l’espace : modifications, corbeille, historique purgé ou images remplacées ne les changent pas.',
    body: S.snapshotSchema,
    status: 201,
    ok: obj({ snapshot: ref('SpaceSnapshot') }),
  },
  {
    method: 'get',
    path: '/snapshots/{id}',
    tag: 'Étiquettes d’espace',
    summary: 'Contenu d’une étiquette',
    description: '`content` décrit ce qui est figé (selon `kind`) ; chaque texte, image ou fichier se lit par son empreinte avec `GET /snapshots/{id}/files/{hash}`.',
    params: { id: 'Identifiant de l’étiquette.' },
    ok: obj({ snapshot: ref('SpaceSnapshot'), content: obj({ kind: str('', { enum: ['docs', 'boards', 'project'] }) }) }),
  },
  { method: 'delete', path: '/snapshots/{id}', tag: 'Étiquettes d’espace', permission: 'propriétaire de l’espace (« Configurer le projet »), ou qui l’a posée', summary: 'Supprimer une étiquette', description: 'Ses copies partent si plus rien ne les garde.', params: { id: 'Identifiant de l’étiquette.' }, ok: ref('Ok') },
  {
    method: 'get',
    path: '/snapshots/{id}/files/{hash}',
    tag: 'Étiquettes d’espace',
    summary: 'Un fichier figé d’une étiquette',
    description: 'Texte d’une note (Markdown), éléments d’un tableau (JSON), export du projet (JSON), image ou pièce jointe. `?name=` : nom proposé au téléchargement ; `?as=json` : un texte rendu en JSON (`{ text }`).',
    params: { id: 'Identifiant de l’étiquette.', hash: 'Empreinte SHA-256 du fichier (`file` dans `content`).' },
    stringParams: ['hash'],
    okRaw: { contentType: '*/*', description: 'Contenu du fichier, tel qu’il était.' },
  },
  { method: 'get', path: '/snapshots/{id}/download', tag: 'Étiquettes d’espace', summary: 'Télécharger une étiquette (ZIP)', description: 'Documentation : l’arbre de l’espace (modèles dans `_modeles/`) ; tableaux : un `.json` par tableau et leurs fichiers ; projet : `projet.json` et les pièces jointes. `etiquette.json` décrit l’étiquette.', params: { id: 'Identifiant de l’étiquette.' }, okRaw: { contentType: 'application/zip', description: 'Archive de l’étiquette.' } },
  {
    method: 'post',
    path: '/snapshots/{id}/restore',
    tag: 'Étiquettes d’espace',
    permission: '`docs.create` ou `boards.create`',
    summary: 'Nouvel espace depuis une étiquette',
    description: 'Documentation et tableaux blancs : un nouvel espace, dont vous êtes propriétaire, avec le contenu de l’étiquette tel qu’il était. Une étiquette de projet se consulte et se télécharge seulement.',
    params: { id: 'Identifiant de l’étiquette.' },
    body: S.snapshotRestoreSchema,
    status: 201,
    ok: obj({ kind: str('', { enum: ['docs', 'boards'] }), spaceId: int('Le nouvel espace.') }),
  },

  // --- Catégories ------------------------------------------------------------------------------------------------------
  {
    method: 'post',
    path: '/projects/{id}/categories',
    tag: 'Catégories',
    permission: 'project.edit',
    summary: 'Créer une catégorie',
    params: PROJECT_ID,
    body: S.categorySchema,
    status: 201,
    ok: obj({ category: ref('Category') }),
  },
  {
    method: 'patch',
    path: '/projects/{id}/categories/{categoryId}',
    tag: 'Catégories',
    permission: 'project.edit',
    summary: 'Modifier une catégorie',
    params: { ...PROJECT_ID, categoryId: 'Identifiant de la catégorie.' },
    body: S.categoryPatchSchema,
    ok: obj({ category: ref('Category') }),
  },
  {
    method: 'delete',
    path: '/projects/{id}/categories/{categoryId}',
    tag: 'Catégories',
    permission: 'project.edit',
    summary: 'Supprimer une catégorie',
    description: 'Les tickets concernés perdent leur catégorie.',
    params: { ...PROJECT_ID, categoryId: 'Identifiant de la catégorie.' },
    ok: ref('Ok'),
  },

  // --- Priorités et composants ----------------------------------------------------------------------------------------
  ...(['priority', 'component'] as const).flatMap((kind): Operation[] => {
    const plural = kind === 'priority' ? 'priorities' : 'components';
    const label = kind === 'priority' ? 'une priorité' : 'un composant';
    const tag = kind === 'priority' ? 'Priorités' : 'Composants';
    const params = { ...PROJECT_ID, [`${kind}Id`]: kind === 'priority' ? 'Identifiant de la priorité.' : 'Identifiant du composant.' };
    const schema = kind === 'priority' ? 'Priority' : 'Component';
    return [
      { method: 'post', path: `/projects/{id}/${plural}`, tag, permission: 'project.edit', summary: `Créer ${label}`, params: PROJECT_ID, body: S.listItemSchema, status: 201, ok: obj({ [kind]: ref(schema) }) },
      { method: 'patch', path: `/projects/{id}/${plural}/{${kind}Id}`, tag, permission: 'project.edit', summary: `Modifier ou déplacer ${label}`, params, body: S.listItemPatchSchema, ok: obj({ [kind]: ref(schema) }) },
      {
        method: 'delete',
        path: `/projects/{id}/${plural}/{${kind}Id}`,
        tag,
        permission: 'project.edit',
        summary: `Supprimer ${label}`,
        description: kind === 'priority' ? 'Les tickets concernés perdent leur priorité.' : 'Le composant est retiré des tickets.',
        params,
        ok: ref('Ok'),
      },
    ];
  }),

  // --- Livraisons ------------------------------------------------------------------------------------------------------
  {
    method: 'post',
    path: '/projects/{id}/deliveries',
    tag: 'Livraisons',
    permission: 'project.edit',
    summary: 'Créer une livraison',
    params: PROJECT_ID,
    body: S.deliverySchema,
    status: 201,
    ok: obj({ delivery: ref('Delivery') }),
  },
  {
    method: 'patch',
    path: '/projects/{id}/deliveries/{deliveryId}',
    tag: 'Livraisons',
    permission: 'project.edit',
    summary: 'Modifier une livraison',
    params: { ...PROJECT_ID, deliveryId: 'Identifiant de la livraison.' },
    body: S.deliveryPatchSchema,
    ok: obj({ delivery: ref('Delivery') }),
  },
  {
    method: 'delete',
    path: '/projects/{id}/deliveries/{deliveryId}',
    tag: 'Livraisons',
    permission: 'project.edit',
    summary: 'Supprimer une livraison',
    description: 'Les tickets concernés ne ciblent plus de livraison.',
    params: { ...PROJECT_ID, deliveryId: 'Identifiant de la livraison.' },
    ok: ref('Ok'),
  },

  // --- Tickets ---------------------------------------------------------------------------------------------------------
  {
    method: 'get',
    path: '/tickets/{id}',
    tag: 'Tickets',
    summary: 'Lire un ticket',
    params: TICKET_ID,
    ok: obj({ ticket: ref('Ticket'), key: str('Clé lisible, ex. `APP-12`.') }),
  },
  {
    method: 'get',
    path: '/tickets/{id}/links',
    tag: 'Tickets',
    summary: 'Liens et rétroliens d’un ticket',
    description: 'Les notes et tickets qui le mentionnent, les tableaux qui le montrent dans un Fast Element, et ce que mentionnent sa description et ses commentaires, limités à ce que la personne peut voir.',
    params: TICKET_ID,
    ok: ref('BoardLinks'),
  },
  {
    method: 'get',
    path: '/tickets/{id}/reactions',
    tag: 'Tickets',
    summary: 'Réactions d’un ticket',
    description: 'Les émojis posés sur le ticket, avec les personnes qui les ont posés.',
    params: TICKET_ID,
    ok: obj({ reactions: arr(ref('Reaction')) }),
  },
  {
    method: 'put',
    path: '/tickets/{id}/reactions',
    tag: 'Tickets',
    permission: 'comment.create',
    summary: 'Ajouter ou retirer sa réaction',
    description: 'Bascule : pose l’émoji s’il n’y est pas encore pour la personne, le retire sinon. Au plus 20 émojis différents par ticket ; refusé sur un projet archivé.',
    params: TICKET_ID,
    body: S.reactionSchema,
    ok: obj({ reactions: arr(ref('Reaction')) }),
  },
  {
    method: 'get',
    path: '/tickets/{id}/preview',
    tag: 'Tickets',
    summary: 'Résumé d’un ticket',
    description: 'Ce qu’affiche le survol d’une mention : les noms y sont déjà résolus, et il se lit hors du contexte du projet.',
    params: TICKET_ID,
    ok: obj({ preview: ref('TicketPreview') }),
  },
  {
    method: 'patch',
    path: '/tickets/{id}',
    tag: 'Tickets',
    permission: 'ticket.edit',
    summary: 'Modifier un ticket',
    description:
      "Seuls les champs envoyés changent. Passer `status` à `done` termine le ticket ; `assigneeIds` remplace la liste des assignés (les parts des personnes conservées sont gardées). Pour **ordonner** une carte dans une colonne, utilisez plutôt `POST /tickets/{id}/move`.",
    params: TICKET_ID,
    body: S.updateTicketSchema,
    ok: obj({ ticket: ref('Ticket') }),
  },
  {
    method: 'delete',
    path: '/tickets/{id}',
    tag: 'Tickets',
    permission: 'ticket.delete',
    summary: 'Supprimer un ticket',
    params: TICKET_ID,
    ok: ref('Ok'),
  },
  {
    method: 'post',
    path: '/tickets/{id}/move',
    tag: 'Tickets',
    permission: 'ticket.edit',
    summary: 'Déplacer un ticket (colonne et rang) — action du Kanban',
    description: `Équivalent du glisser-déposer. \`status\` est la colonne cible (${TICKET_STATUSES.join(', ')}, ou une colonne ajoutée \`col-…\`). \`beforeId\` : id du ticket **de la colonne cible** devant lequel insérer la carte ; \`null\` pour la placer en fin de colonne.`,
    params: TICKET_ID,
    body: S.moveTicketSchema,
    ok: obj({ ticket: ref('Ticket') }),
  },
  {
    method: 'post',
    path: '/tickets/{id}/transfer',
    tag: 'Tickets',
    permission: 'ticket.edit (projet d’origine) et ticket.create (projet cible)',
    summary: 'Déplacer un ticket vers un autre projet',
    description: "Le ticket reçoit un nouveau numéro. Catégorie, priorité, composants et livraison sont repris s'ils existent sous le même nom dans le projet cible ; les assignés non membres et les dépendances sont retirés. Commentaires, pièces jointes, sous-tâches et historique suivent.",
    params: TICKET_ID,
    body: S.transferTicketSchema,
    ok: obj({ ticket: ref('Ticket'), key: str('Nouvelle clé, ex. `OPS-4`.') }),
  },
  {
    method: 'get',
    path: '/tickets/{id}/history',
    tag: 'Tickets',
    summary: "Historique des modifications d'un ticket (du plus récent au plus ancien)",
    params: TICKET_ID,
    ok: obj({ history: arr(ref('HistoryEntry')) }),
  },

  // --- Documentation des équipes -----------------------------------------------------------------------------------------
  { method: 'get', path: '/documentation/spaces', tag: 'Espaces de documentation', summary: 'Espaces de documentation accessibles', ok: obj({ spaces: arr(ref('DocSpace')) }) },
  { method: 'post', path: '/documentation/spaces', tag: 'Espaces de documentation', permission: 'docs.create', summary: 'Créer un espace', body: S.docSpaceSchema, status: 201, ok: obj({ space: ref('DocSpace') }) },
  { method: 'get', path: '/documentation/spaces/{id}', tag: 'Espaces de documentation', summary: 'Espace, arbre, modèles et membres', description: '`templates` : modèles de notes de l’espace, à part de l’arbre `nodes`.', params: DOC_SPACE_ID, ok: obj({ space: ref('DocSpace'), nodes: arr(ref('DocNode')), templates: arr(ref('DocNode')), members: arr(ref('DocMember')), groups: arr(ref('SpaceGroup')) }) },
  { method: 'put', path: '/documentation/spaces/{id}/groups/{groupId}', tag: 'Espaces de documentation', permission: 'propriétaire de l’espace', summary: 'Ajouter un groupe à l’espace, ou changer son rôle', description: 'Ses membres ont accès à l’espace en lecteur ou en éditeur ; le rôle le plus large l’emporte quand une personne en a aussi un direct.', params: { ...DOC_SPACE_ID, groupId: 'Identifiant du groupe.' }, body: S.spaceGroupSchema, ok: obj({ groups: arr(ref('SpaceGroup')) }) },
  { method: 'delete', path: '/documentation/spaces/{id}/groups/{groupId}', tag: 'Espaces de documentation', permission: 'propriétaire de l’espace', summary: 'Retirer un groupe de l’espace', params: { ...DOC_SPACE_ID, groupId: 'Identifiant du groupe.' }, ok: obj({ groups: arr(ref('SpaceGroup')) }) },
  { method: 'patch', path: '/documentation/spaces/{id}', tag: 'Espaces de documentation', permission: 'propriétaire de l’espace', summary: 'Renommer un espace', params: DOC_SPACE_ID, body: S.docSpaceUpdateSchema, ok: obj({ space: ref('DocSpace') }) },
  { method: 'delete', path: '/documentation/spaces/{id}', tag: 'Espaces de documentation', permission: 'propriétaire de l’espace', summary: 'Supprimer un espace et ses fichiers', params: DOC_SPACE_ID, ok: obj({ ok: bool() }) },
  { method: 'post', path: '/documentation/spaces/{id}/members', tag: 'Espaces de documentation', permission: 'propriétaire de l’espace', summary: 'Ajouter un membre', params: DOC_SPACE_ID, body: S.docMemberSchema, status: 201, ok: obj({ members: arr(ref('DocMember')) }) },
  { method: 'patch', path: '/documentation/spaces/{id}/members/{userId}', tag: 'Espaces de documentation', permission: 'propriétaire de l’espace', summary: 'Changer le rôle d’un membre', params: { ...DOC_SPACE_ID, userId: 'Identifiant du membre.' }, body: S.docMemberRoleSchema, ok: obj({ members: arr(ref('DocMember')) }) },
  { method: 'delete', path: '/documentation/spaces/{id}/members/{userId}', tag: 'Espaces de documentation', permission: 'propriétaire de l’espace', summary: 'Retirer un membre', params: { ...DOC_SPACE_ID, userId: 'Identifiant du membre.' }, ok: obj({ members: arr(ref('DocMember')) }) },
  {
    method: 'post',
    path: '/documentation/spaces/{id}/rescan',
    tag: 'Espaces de documentation',
    permission: 'propriétaire de l’espace',
    summary: 'Actualiser depuis le disque',
    description:
      'Relit le dossier de l’espace sur le serveur (`docs/<id>/`) : les notes (`.md`), images et dossiers ajoutés à la main entrent dans l’espace, les fichiers modifiés hors de FastBoard sont relus (une version garde le texte précédent), et ceux qui ont disparu passent à la corbeille. Les dossiers cachés sont ignorés, sauf `.templates` (modèles).',
    params: DOC_SPACE_ID,
    ok: obj({ result: obj({ added: int(), updated: int(), removed: int(), skipped: int('Fichiers ignorés : format non pris en charge, nom refusé, espace plein.') }), nodes: arr(ref('DocNode')), templates: arr(ref('DocNode')) }),
  },
  { method: 'get', path: '/documentation/spaces/{id}/trash', tag: 'Espaces de documentation', summary: 'Corbeille (15 jours)', params: DOC_SPACE_ID, ok: obj({ nodes: arr(ref('DocNode')) }) },
  { method: 'get', path: '/documentation/spaces/{id}/export', tag: 'Espaces de documentation', summary: 'Exporter un espace en ZIP', description: 'L’archive reproduit exactement l’arbre de l’espace, dossiers vides compris, et se lit comme un coffre Obsidian. Le texte exporté reste sur le serveur pour fusionner au retour.', params: DOC_SPACE_ID, okRaw: { contentType: 'application/zip', description: 'Archive de l’espace.' } },
  {
    method: 'post',
    path: '/documentation/spaces/{id}/import',
    tag: 'Espaces de documentation',
    permission: 'éditeur de l’espace',
    summary: 'Analyser un ZIP ou un fichier avant import',
    description: "**Le corps de la requête est l'archive** (octets bruts), ou un fichier seul (`.md`, image, pièce jointe) nommé par l'en-tête `X-File-Name` : il devient une nouvelle note, ou la mise à jour de celle qui porte son nom. `?folder=` place le tout dans un dossier de l'espace. Rien n'est écrit : la réponse indique le sort de chaque fichier (`new`, `same`, `updated`, `kept`, `merged`, `conflict`, `removed`), à confirmer avec `POST …/import/{importId}/apply` sous 30 minutes.",
    params: DOC_SPACE_ID,
    rawBody: { contentType: 'application/zip', description: 'Archive ZIP (100 Mo maximum), ou fichier seul.' },
    ok: obj({ importId: str(), entries: arr({ type: 'object', description: 'path, kind, status, merged' }), ignored: arr(str()) }),
  },
  {
    method: 'post',
    path: '/documentation/nodes/{id}/import',
    tag: 'Espaces de documentation',
    permission: 'éditeur de l’espace',
    summary: 'Analyser le réimport d’un fichier',
    description: 'Le corps est le fichier lui-même. Il est comparé à ce fichier-ci, quel que soit son nom, puis s’applique comme un import de ZIP.',
    params: DOC_NODE_ID,
    rawBody: { contentType: 'application/octet-stream', description: 'Note, image (10 Mo maximum) ou pièce jointe (50 Mo maximum).' },
    ok: obj({ importId: str(), entries: arr({ type: 'object', description: 'path, kind, status, merged' }), ignored: arr(str()) }),
  },
  { method: 'get', path: '/documentation/nodes/{id}/export', tag: 'Espaces de documentation', summary: 'Exporter un fichier ou un dossier', description: 'Un dossier donne un ZIP aux chemins de l’espace ; une note ou une image est renvoyée telle quelle.', params: DOC_NODE_ID, okRaw: { contentType: 'application/octet-stream', description: 'Fichier, ou archive ZIP.' } },
  { method: 'get', path: '/documentation/nodes/{id}/reactions', tag: 'Espaces de documentation', summary: 'Réactions d’une note', description: 'Les émojis posés sur la note, avec les personnes qui les ont posés.', params: DOC_NODE_ID, ok: obj({ reactions: arr(ref('Reaction')) }) },
  { method: 'put', path: '/documentation/nodes/{id}/reactions', tag: 'Espaces de documentation', summary: 'Ajouter ou retirer sa réaction sur une note', description: 'Bascule : pose l’émoji s’il n’y est pas encore pour la personne, le retire sinon. Il suffit de pouvoir lire la note ; au plus 20 émojis différents.', params: DOC_NODE_ID, body: S.reactionSchema, ok: obj({ reactions: arr(ref('Reaction')) }) },
  { method: 'get', path: '/documentation/nodes/{id}/links', tag: 'Espaces de documentation', summary: 'Liens et rétroliens d’une note', description: 'Ce que la note cite (notes, tickets, tableaux blancs), et les notes, tickets et tableaux qui la citent, limités à ce que la personne peut voir.', params: DOC_NODE_ID, ok: ref('DocLinks') },
  { method: 'get', path: '/documentation/nodes/{id}/comments', tag: 'Espaces de documentation', summary: 'Commentaires d’une note', params: DOC_NODE_ID, ok: obj({ comments: arr(ref('DocComment')) }) },
  { method: 'post', path: '/documentation/nodes/{id}/comments', tag: 'Espaces de documentation', summary: 'Commenter un passage', description: 'Ouvert à tous les membres, lecteurs compris. Les personnes mentionnées qui ont accès à l’espace sont prévenues.', params: DOC_NODE_ID, body: S.docCommentSchema, status: 201, ok: obj({ comment: ref('DocComment') }) },
  { method: 'get', path: '/documentation/comments/{id}/reactions', tag: 'Espaces de documentation', summary: 'Réactions d’un commentaire de note', params: { id: 'Identifiant du commentaire.' }, ok: obj({ reactions: arr(ref('Reaction')) }) },
  { method: 'put', path: '/documentation/comments/{id}/reactions', tag: 'Espaces de documentation', summary: 'Ajouter ou retirer sa réaction sur un commentaire de note', description: 'Bascule ; il suffit de pouvoir lire la note. Les commentaires à jour sont diffusés par `docs.comments`.', params: { id: 'Identifiant du commentaire.' }, body: S.reactionSchema, ok: obj({ reactions: arr(ref('Reaction')) }) },
  { method: 'patch', path: '/documentation/comments/{id}', tag: 'Espaces de documentation', summary: 'Résoudre ou rouvrir un fil', params: { id: 'Identifiant du commentaire.' }, body: S.docCommentResolveSchema, ok: obj({ comment: ref('DocComment') }) },
  { method: 'delete', path: '/documentation/comments/{id}', tag: 'Espaces de documentation', permission: 'auteur ou propriétaire de l’espace', summary: 'Supprimer un commentaire', description: 'Ses réponses disparaissent avec lui.', params: { id: 'Identifiant du commentaire.' }, ok: obj({ ok: bool() }) },
  { method: 'get', path: '/documentation/spaces/{id}/import/{importId}/compare', tag: 'Espaces de documentation', permission: 'éditeur de l’espace', summary: 'Versions d’une note importée', description: 'Le texte du serveur, celui de l’import et le texte exporté d’où ils sont partis, s’il est encore connu : de quoi les comparer et choisir bloc par bloc.', params: { ...DOC_SPACE_ID, importId: 'Identifiant renvoyé par l’analyse.' }, query: S.docImportCompareSchema, ok: obj({ server: nullable(str()), incoming: nullable(str()), base: nullable(str()) }) },
  { method: 'post', path: '/documentation/spaces/{id}/import/{importId}/apply', tag: 'Espaces de documentation', permission: 'éditeur de l’espace', summary: 'Appliquer un import', params: { ...DOC_SPACE_ID, importId: 'Identifiant renvoyé par l’analyse.' }, body: S.docImportApplySchema, ok: obj({ written: int(), deleted: int() }) },
  {
    method: 'post',
    path: '/documentation/spaces/{id}/images',
    tag: 'Espaces de documentation',
    permission: 'éditeur de l’espace',
    summary: 'Ajouter une image',
    description: "**Le corps de la requête est l'image** (PNG, JPEG, WebP ou GIF, 10 Mo maximum) ; son nom passe par l'en-tête `X-File-Name` et le dossier de la note par `?folder=`. Elle est rangée dans le sous-dossier des images de l'espace (`imageFolder`, sinon celui de l'administration, `Pictures` par défaut), à côté de la note.",
    params: DOC_SPACE_ID,
    rawBody: { contentType: 'image/*', description: "Contenu binaire de l'image." },
    status: 201,
    ok: obj({ node: ref('DocNode') }),
  },
  {
    method: 'post',
    path: '/documentation/spaces/{id}/attachments',
    tag: 'Espaces de documentation',
    permission: 'éditeur de l’espace',
    summary: 'Ajouter une pièce jointe',
    description:
      "**Le corps de la requête est le fichier** (PDF, document, tableur, présentation, texte, archive, son, vidéo…, 50 Mo maximum) ; son nom, avec son extension, passe par l'en-tête `X-File-Name` et le dossier de la note par `?folder=`. Il est rangé dans le sous-dossier des pièces jointes de l'espace (`attachmentFolder`, sinon celui de l'administration, `Attachments` par défaut), à côté de la note, et devient un nœud `file`. Une note le cite par un lien Markdown (`[rapport.pdf](Attachments/rapport.pdf)`) ou `[[rapport.pdf]]`. Les images passent par `…/images`.",
    params: DOC_SPACE_ID,
    rawBody: { contentType: 'application/octet-stream', description: 'Contenu binaire du fichier.' },
    status: 201,
    ok: obj({ node: ref('DocNode') }),
  },
  { method: 'post', path: '/documentation/spaces/{id}/nodes', tag: 'Espaces de documentation', permission: 'éditeur de l’espace', summary: 'Créer une note, un dossier ou un modèle', description: 'Avec `fromId`, une note part d’un modèle de l’espace (variables remplies) et un modèle part d’une note.', params: DOC_SPACE_ID, body: S.docNodeSchema, status: 201, ok: obj({ node: ref('DocNode') }) },
  { method: 'get', path: '/documentation/nodes/{id}', tag: 'Espaces de documentation', summary: 'Lire un fichier', description: 'Le texte d’une note reflète l’édition en cours.', params: DOC_NODE_ID, ok: obj({ node: ref('DocNode'), role: str(), content: nullable(str()) }) },
  {
    method: 'post',
    path: '/documentation/nodes/move',
    tag: 'Espaces de documentation',
    permission: 'éditeur des deux espaces',
    summary: 'Déplacer vers un autre espace',
    description:
      'Des éléments d’un même espace partent à la racine d’un autre espace, ou dans un de ses dossiers (créé au besoin). Un dossier emporte son contenu ; un nom déjà pris devient « Nom (2) ». Chaque élément garde son identifiant, son historique et ses commentaires. Une note ouverte se ferme pour ses lecteurs (`doc.closed`, raison `moved`).',
    body: S.spaceMoveSchema,
    ok: obj({ nodes: arr(ref('DocNode')) }),
  },
  { method: 'patch', path: '/documentation/nodes/{id}', tag: 'Espaces de documentation', permission: 'éditeur de l’espace', summary: 'Renommer ou déplacer', params: DOC_NODE_ID, body: S.docMoveSchema, ok: obj({ node: ref('DocNode') }) },
  { method: 'delete', path: '/documentation/nodes/{id}', tag: 'Espaces de documentation', permission: 'éditeur de l’espace', summary: 'Mettre à la corbeille', description: 'Un dossier y part avec son contenu. La corbeille est vidée après 15 jours.', params: DOC_NODE_ID, ok: obj({ ok: bool() }) },
  { method: 'put', path: '/documentation/nodes/{id}/content', tag: 'Espaces de documentation', permission: 'éditeur de l’espace', summary: 'Remplacer le texte d’une note', description: 'Diffusé en direct aux personnes qui éditent la note.', params: DOC_NODE_ID, body: S.docContentSchema, ok: obj({ ok: bool() }) },
  {
    method: 'get',
    path: '/documentation/nodes/{id}/raw',
    tag: 'Espaces de documentation',
    summary: 'Contenu d’une image ou d’une pièce jointe',
    description: 'Une image s’affiche ; une pièce jointe se télécharge, sauf un PDF avec `?inline=1`, qui s’ouvre dans le navigateur.',
    params: DOC_NODE_ID,
    query: S.docRawQuerySchema,
    okRaw: { contentType: 'application/octet-stream', description: 'Image, ou pièce jointe.' },
  },
  {
    method: 'put',
    path: '/documentation/nodes/{id}/raw',
    tag: 'Espaces de documentation',
    permission: 'éditeur de l’espace',
    summary: 'Remplacer une image',
    description: "**Le corps de la requête est la nouvelle image** (PNG, JPEG, WebP ou GIF, 10 Mo maximum). Elle garde le nom et le chemin de l'ancienne : toutes les notes qui la montrent affichent la nouvelle. L'ancienne part dans la corbeille (15 jours), sous le même nom.",
    params: DOC_NODE_ID,
    rawBody: { contentType: 'image/*', description: "Contenu binaire de la nouvelle image." },
    ok: obj({ node: ref('DocNode') }),
  },
  { method: 'post', path: '/documentation/nodes/{id}/restore', tag: 'Espaces de documentation', permission: 'éditeur de l’espace', summary: 'Sortir un fichier de la corbeille', params: DOC_NODE_ID, ok: obj({ node: ref('DocNode') }) },
  { method: 'get', path: '/documentation/nodes/{id}/versions', tag: 'Espaces de documentation', summary: 'Historique d’une note (15 jours)', params: DOC_NODE_ID, ok: obj({ versions: arr(ref('DocVersion')), retentionDays: int() }) },
  { method: 'get', path: '/documentation/versions/{id}', tag: 'Espaces de documentation', summary: 'Texte d’une version', description: 'Une version étiquetée donne aussi ses images figées (`files`) : celles que la note montrait à l’étiquetage, qui restent visibles même remplacées ou supprimées depuis.', params: { id: 'Identifiant de la version.' }, ok: obj({ content: str(), createdAt: dateTime(), version: ref('DocVersion'), node: obj({ id: int(), spaceId: int(), path: str() }), files: arr(obj({ id: int(), path: str('Chemin de l’image dans l’espace à l’étiquetage.'), url: str('Adresse de la copie figée.') })) }) },
  { method: 'get', path: '/documentation/version-files/{id}', tag: 'Espaces de documentation', summary: 'Image figée d’une version étiquetée', description: 'Son contenu ne change jamais ; lisible par les membres de l’espace.', params: { id: 'Identifiant de l’image figée (`files[].id` d’une version).' }, okRaw: { contentType: 'image/*', description: 'Image.' } },
  {
    method: 'post',
    path: '/documentation/nodes/{id}/tags',
    tag: 'Espaces de documentation',
    permission: 'éditeur de l’espace',
    summary: 'Étiqueter une version d’une note',
    description: 'Une version étiquetée (« v1.0 ») n’est jamais effacée de l’historique et se cite avec `@[Titre · v1.0](doc:12#v:345)`. Sans `versionId`, l’état actuel de la note (une version est créée au besoin). Le nom est unique pour la note.',
    params: DOC_NODE_ID,
    body: S.versionTagSchema,
    status: 201,
    ok: obj({ version: ref('DocVersion') }),
  },
  { method: 'put', path: '/documentation/versions/{id}/tag', tag: 'Espaces de documentation', permission: 'éditeur de l’espace', summary: 'Renommer ou retirer l’étiquette d’une version', params: { id: 'Identifiant de la version.' }, body: S.versionTagUpdateSchema, ok: obj({ version: ref('DocVersion') }) },
  {
    method: 'post',
    path: '/documentation/versions/{id}/fork',
    tag: 'Espaces de documentation',
    permission: 'éditeur de l’espace',
    summary: 'Copier une version dans une nouvelle note',
    description: 'Pour écrire à partir d’une ancienne version sans toucher à la note : « Guide (v1.0) », à côté de l’originale.',
    params: { id: 'Identifiant de la version.' },
    status: 201,
    ok: obj({ node: ref('DocNode') }),
  },
  { method: 'get', path: '/documentation/tags', tag: 'Espaces de documentation', summary: 'Chercher les versions étiquetées des notes', description: 'Dans les espaces de la personne, par le nom de l’étiquette ou celui de la note.', query: S.tagSearchSchema, ok: obj({ tags: arr(ref('VersionTagHit')) }) },
  { method: 'post', path: '/documentation/versions/{id}/restore', tag: 'Espaces de documentation', permission: 'éditeur de l’espace', summary: 'Restaurer une version', description: 'La version entière, ou le texte choisi bloc par bloc dans le comparateur (`content`).', params: { id: 'Identifiant de la version.' }, body: S.docRestoreSchema, ok: obj({ ok: bool() }) },
  { method: 'get', path: '/documentation/nodes/{id}/info', tag: 'Espaces de documentation', summary: 'Infos d’un fichier ou d’un dossier', description: 'Dates, auteur de la dernière modification, taille (contenu compris pour un dossier), mots et caractères d’une note.', params: DOC_NODE_ID, ok: ref('DocNodeInfo') },
  { method: 'put', path: '/documentation/nodes/{id}/style', tag: 'Espaces de documentation', permission: 'éditeur de l’espace', summary: 'Choisir l’icône et la couleur d’un dossier', description: 'Dossiers seulement (`400` sinon). L’arbre de l’espace et son site web les affichent.', params: DOC_NODE_ID, body: S.docFolderStyleSchema, ok: obj({ node: ref('DocNode') }) },
  { method: 'put', path: '/documentation/nodes/{id}/memo', tag: 'Espaces de documentation', permission: 'éditeur de l’espace', summary: 'Écrire la note d’un fichier ou d’un dossier', params: DOC_NODE_ID, body: S.docMemoSchema, ok: obj({ node: ref('DocNode') }) },
  { method: 'get', path: '/documentation/bookmarks', tag: 'Espaces de documentation', summary: 'Mes favoris', description: 'Notes et images mises en favori, dans les espaces encore accessibles.', ok: obj({ bookmarks: arr(ref('DocBookmark')) }) },
  { method: 'put', path: '/documentation/nodes/{id}/bookmark', tag: 'Espaces de documentation', summary: 'Mettre un fichier en favori', params: DOC_NODE_ID, ok: obj({ bookmarks: arr(ref('DocBookmark')) }) },
  { method: 'delete', path: '/documentation/nodes/{id}/bookmark', tag: 'Espaces de documentation', summary: 'Retirer un fichier des favoris', params: DOC_NODE_ID, ok: obj({ bookmarks: arr(ref('DocBookmark')) }) },
  { method: 'get', path: '/documentation/spaces/{id}/site', tag: 'Espaces de documentation', permission: 'propriétaire de l’espace', summary: 'Site web de l’espace', params: DOC_SPACE_ID, ok: obj({ site: nullable(ref('DocSite')) }) },
  { method: 'put', path: '/documentation/spaces/{id}/site', tag: 'Espaces de documentation', permission: 'propriétaire de l’espace', summary: 'Activer ou régler le site web', description: 'Le site est un wiki en lecture seule à l’adresse `/wiki/{slug}`, qui suit l’espace en direct.', params: DOC_SPACE_ID, body: S.docSiteSchema, ok: obj({ site: ref('DocSite') }) },
  { method: 'delete', path: '/documentation/spaces/{id}/site', tag: 'Espaces de documentation', permission: 'propriétaire de l’espace', summary: 'Désactiver le site web', params: DOC_SPACE_ID, ok: obj({ ok: bool() }) },
  { method: 'get', path: '/wiki/{slug}', tag: 'Espaces de documentation', access: 'public', summary: 'Arbre d’un site web', description: 'Sans compte si le site est public ; sinon avec une session ou un jeton qui y donne accès.', params: { slug: 'Adresse du site.' }, ok: obj({ slug: str(), name: str(), description: str(), obsidian: bool(), nodes: arr(obj({ id: int(), path: str(), kind: str() })), updatedAt: dateTime(), editSpaceId: nullable(int()) }) },
  { method: 'get', path: '/wiki/{slug}/search', tag: 'Espaces de documentation', access: 'public', summary: 'Chercher dans un site web', description: 'Titres et chemins d’abord, puis le texte des pages ; 20 résultats au plus.', params: { slug: 'Adresse du site.' }, query: S.docSearchSchema, ok: obj({ results: arr(obj({ id: int(), path: str(), title: str(), excerpt: str() })) }) },
  { method: 'get', path: '/wiki/{slug}/pages/{id}', tag: 'Espaces de documentation', access: 'public', summary: 'Page d’un site web', params: { slug: 'Adresse du site.', id: 'Identifiant de la note.' }, ok: obj({ id: int(), path: str(), content: str(), updatedAt: dateTime() }) },
  { method: 'get', path: '/wiki/{slug}/files/{id}', tag: 'Espaces de documentation', access: 'public', summary: 'Image ou pièce jointe d’un site web', description: 'Une image s’affiche ; une pièce jointe se télécharge.', params: { slug: 'Adresse du site.', id: 'Identifiant du fichier.' }, okRaw: { contentType: 'application/octet-stream', description: 'Image, ou pièce jointe.' } },
  { method: 'get', path: '/documentation/search', tag: 'Espaces de documentation', summary: 'Chercher une note par son chemin', query: S.docSearchSchema, ok: obj({ files: arr({ type: 'object', description: 'id, spaceId, spaceName, path, title' }) }) },

  // --- Tableaux blancs ------------------------------------------------------------------------------------------------
  { method: 'get', path: '/boards/spaces', tag: 'Tableaux blancs', summary: 'Espaces de tableaux accessibles', ok: obj({ spaces: arr(ref('BoardSpace')) }) },
  { method: 'post', path: '/boards/spaces', tag: 'Tableaux blancs', permission: 'boards.create', summary: 'Créer un espace de tableaux', body: S.boardSpaceSchema, status: 201, ok: obj({ space: ref('BoardSpace') }) },
  { method: 'get', path: '/boards/spaces/{id}', tag: 'Tableaux blancs', summary: 'Espace et son arbre', description: 'Dossiers et tableaux de l’espace, avec le rôle de la personne.', params: BOARD_SPACE_ID, ok: obj({ space: ref('BoardSpace'), role: str(), nodes: arr(ref('BoardNode')), members: arr(ref('DocMember')), groups: arr(ref('SpaceGroup')) }) },
  { method: 'put', path: '/boards/spaces/{id}/groups/{groupId}', tag: 'Tableaux blancs', permission: 'propriétaire de l’espace', summary: 'Ajouter un groupe à l’espace, ou changer son rôle', description: 'Ses membres ont accès à l’espace en lecteur ou en éditeur ; le rôle le plus large l’emporte quand une personne en a aussi un direct.', params: { ...BOARD_SPACE_ID, groupId: 'Identifiant du groupe.' }, body: S.spaceGroupSchema, ok: obj({ groups: arr(ref('SpaceGroup')) }) },
  { method: 'delete', path: '/boards/spaces/{id}/groups/{groupId}', tag: 'Tableaux blancs', permission: 'propriétaire de l’espace', summary: 'Retirer un groupe de l’espace', params: { ...BOARD_SPACE_ID, groupId: 'Identifiant du groupe.' }, ok: obj({ groups: arr(ref('SpaceGroup')) }) },
  { method: 'patch', path: '/boards/spaces/{id}', tag: 'Tableaux blancs', permission: 'propriétaire de l’espace', summary: 'Renommer ou décrire un espace', params: BOARD_SPACE_ID, body: S.boardSpaceUpdateSchema, ok: obj({ space: ref('BoardSpace') }) },
  { method: 'delete', path: '/boards/spaces/{id}', tag: 'Tableaux blancs', permission: 'propriétaire de l’espace', summary: 'Supprimer un espace et tous ses tableaux', params: BOARD_SPACE_ID, ok: obj({ ok: bool() }) },
  { method: 'get', path: '/boards/spaces/{id}/members', tag: 'Tableaux blancs', summary: 'Membres d’un espace', params: BOARD_SPACE_ID, ok: obj({ members: arr(ref('DocMember')) }) },
  { method: 'post', path: '/boards/spaces/{id}/members', tag: 'Tableaux blancs', permission: 'propriétaire de l’espace', summary: 'Ajouter un membre', params: BOARD_SPACE_ID, body: S.boardMemberSchema, ok: obj({ members: arr(ref('DocMember')) }) },
  { method: 'put', path: '/boards/spaces/{id}/members/{userId}', tag: 'Tableaux blancs', permission: 'propriétaire de l’espace', summary: 'Changer le rôle d’un membre', params: { ...BOARD_SPACE_ID, userId: 'Identifiant de la personne.' }, body: S.boardMemberRoleSchema, ok: obj({ members: arr(ref('DocMember')) }) },
  { method: 'delete', path: '/boards/spaces/{id}/members/{userId}', tag: 'Tableaux blancs', summary: 'Retirer un membre (ou quitter l’espace)', description: 'Retirer quelqu’un d’autre est réservé aux propriétaires.', params: { ...BOARD_SPACE_ID, userId: 'Identifiant de la personne.' }, ok: obj({ members: arr(ref('DocMember')) }) },
  { method: 'post', path: '/boards/spaces/{id}/nodes', tag: 'Tableaux blancs', permission: 'éditeur de l’espace', summary: 'Créer un tableau ou un dossier', description: 'Les dossiers manquants du chemin sont créés. Un tableau peut partir d’éléments donnés.', params: BOARD_SPACE_ID, body: S.boardNodeSchema, status: 201, ok: obj({ node: ref('BoardNode') }) },
  { method: 'get', path: '/boards/spaces/{id}/trash', tag: 'Tableaux blancs', summary: 'Corbeille de l’espace', description: 'Tableaux supprimés depuis moins de 15 jours.', params: BOARD_SPACE_ID, ok: obj({ nodes: arr(ref('BoardNode')) }) },
  {
    method: 'post',
    path: '/boards/nodes/move',
    tag: 'Tableaux blancs',
    permission: 'éditeur des deux espaces',
    summary: 'Déplacer vers un autre espace',
    description:
      'Des tableaux, dossiers ou modèles d’un même espace partent à la racine d’un autre espace, ou dans un de ses dossiers (créé au besoin). Un dossier emporte son contenu ; un nom déjà pris devient « Nom (2) ». Chaque tableau garde son identifiant, son historique et son lien de partage ; les images de l’ancien espace qu’il affiche sont copiées dans le nouveau.',
    body: S.spaceMoveSchema,
    ok: obj({ nodes: arr(ref('BoardNode')) }),
  },
  { method: 'patch', path: '/boards/nodes/{id}', tag: 'Tableaux blancs', permission: 'éditeur de l’espace', summary: 'Renommer ou déplacer', description: 'Un dossier emmène tout son contenu.', params: BOARD_NODE_ID, body: S.boardMoveSchema, ok: obj({ node: ref('BoardNode') }) },
  { method: 'delete', path: '/boards/nodes/{id}', tag: 'Tableaux blancs', permission: 'éditeur de l’espace', summary: 'Mettre à la corbeille', description: 'Un dossier y part avec son contenu.', params: BOARD_NODE_ID, ok: obj({ ok: bool() }) },
  { method: 'post', path: '/boards/nodes/{id}/restore', tag: 'Tableaux blancs', permission: 'éditeur de l’espace', summary: 'Sortir de la corbeille', params: BOARD_NODE_ID, ok: obj({ node: ref('BoardNode') }) },
  { method: 'post', path: '/boards/nodes/{id}/duplicate', tag: 'Tableaux blancs', permission: 'éditeur de l’espace', summary: 'Dupliquer un tableau', params: BOARD_ID, status: 201, ok: obj({ node: ref('BoardNode') }) },
  { method: 'get', path: '/boards/search', tag: 'Tableaux blancs', summary: 'Chercher un tableau', description: 'Par son nom, son chemin ou le texte de ses éléments, dans les espaces accessibles.', query: S.boardSearchSchema, ok: obj({ boards: arr(obj({ id: int(), spaceId: int(), spaceName: str(), path: str(), title: str() })) }) },
  { method: 'get', path: '/boards/nodes/{id}', tag: 'Tableaux blancs', summary: 'Lire un tableau', description: 'Ses éléments reflètent l’édition en cours. Pour un modèle, l’édition en cours est d’abord enregistrée : `node.updatedAt` est alors la version de ce contenu, celle que retient une copie (`tpl.v`).', params: BOARD_ID, ok: obj({ node: ref('BoardNode'), space: obj({ id: int(), name: str() }), role: str(), elements: arr({ type: 'object', description: 'Élément du tableau (voir le guide de l’API).' }) }) },
  {
    method: 'get',
    path: '/boards/nodes/{id}/template-base',
    tag: 'Tableaux blancs',
    summary: 'Version d’un modèle retenue par une copie',
    description:
      'Le contenu du modèle à la version `v` (le `tpl.v` des éléments d’une copie) : la base de la fusion qui reprend les changements du modèle en gardant ceux faits sur la copie. `exact` est faux quand la version n’a pas été notée en la remettant (copie plus ancienne que la 2.62.0) et que l’historique du modèle en donne l’état le plus proche. 404 si rien ne s’en approche.',
    params: BOARD_ID,
    query: S.templateVersionQuerySchema,
    ok: obj({ elements: arr({ type: 'object', description: 'Élément du modèle (voir le guide de l’API).' }), exact: bool() }),
  },
  { method: 'put', path: '/boards/nodes/{id}/elements', tag: 'Tableaux blancs', permission: 'éditeur de l’espace', summary: 'Remplacer les éléments d’un tableau', description: 'Les personnes qui ont le tableau ouvert voient le changement aussitôt.', params: BOARD_ID, body: S.boardElementsSchema, ok: obj({ count: int() }) },
  { method: 'get', path: '/boards/nodes/{id}/share', tag: 'Tableaux blancs', permission: 'propriétaire de l’espace', summary: 'Partage d’un tableau', params: BOARD_ID, ok: obj({ share: nullable(ref('BoardShare')) }) },
  { method: 'put', path: '/boards/nodes/{id}/share', tag: 'Tableaux blancs', permission: 'propriétaire de l’espace', summary: 'Partager un tableau', description: 'En plus des membres de l’espace : aux personnes connectées, à une liste, ou à tout le monde sans compte (`public`), en lecture ou en écriture, avec un mot de passe au choix. Le tableau s’ouvre à l’adresse `/t/{slug}`.', params: BOARD_ID, body: S.boardShareSchema, ok: obj({ share: ref('BoardShare') }) },
  { method: 'delete', path: '/boards/nodes/{id}/share', tag: 'Tableaux blancs', permission: 'propriétaire de l’espace', summary: 'Ne plus partager un tableau', description: 'Le lien cesse de fonctionner, et ceux qui y sont entrés sortent du tableau.', params: BOARD_ID, ok: obj({ ok: bool() }) },
  { method: 'get', path: '/board-shares/{slug}', tag: 'Tableaux blancs', access: 'public', summary: 'Ouvrir un tableau partagé', description: 'Sans compte si le partage est public. Un mot de passe s’ouvre avec `POST /board-shares/{slug}/unlock`, puis l’accès rendu passe dans l’en-tête `X-Board-Share`. Le contenu se lit ensuite en temps réel (WebSocket, `board.join` avec `share`).', params: { slug: 'Adresse du partage.' }, ok: obj({ share: ref('BoardShareInfo') }) },
  { method: 'post', path: '/board-shares/{slug}/unlock', tag: 'Tableaux blancs', access: 'public', summary: 'Saisir le mot de passe d’un tableau partagé', description: 'Rend un accès valable quelques jours ; il cesse si le mot de passe change.', params: { slug: 'Adresse du partage.' }, body: S.boardUnlockSchema, ok: obj({ token: str('À passer dans l’en-tête `X-Board-Share`.') }) },
  { method: 'get', path: '/board-shares/{slug}/preview', tag: 'Tableaux blancs', access: 'public', summary: 'Aperçu SVG d’un tableau partagé', params: { slug: 'Adresse du partage.' }, okRaw: { contentType: 'image/svg+xml', description: 'Image SVG du tableau.' } },
  {
    method: 'get',
    path: '/boards/nodes/{id}/versions',
    tag: 'Tableaux blancs',
    summary: 'Historique d’un tableau',
    description: 'Ses versions, de la plus ancienne à la plus récente. `currentVersionId` : la version qui est l’état actuel du tableau, ou `null` si cet état n’est pas encore enregistré.',
    params: BOARD_ID,
    ok: obj({ versions: arr(ref('BoardVersion')), currentVersionId: nullable(int()) }),
  },
  {
    method: 'get',
    path: '/boards/nodes/{id}/versions/{versionId}',
    tag: 'Tableaux blancs',
    summary: 'Éléments d’une version',
    params: { ...BOARD_ID, versionId: 'Identifiant de la version.' },
    ok: obj({ version: ref('BoardVersion'), elements: arr({ type: 'object', description: 'Élément du tableau (voir le guide de l’API).' }) }),
  },
  {
    method: 'post',
    path: '/boards/nodes/{id}/versions/{versionId}/restore',
    tag: 'Tableaux blancs',
    permission: 'éditeur de l’espace',
    summary: 'Restaurer une version',
    description: 'Le tableau reprend les éléments de cette version ; l’état d’avant reste dans l’historique. Les personnes qui ont le tableau ouvert voient le changement aussitôt.',
    params: { ...BOARD_ID, versionId: 'Identifiant de la version.' },
    ok: obj({ count: int() }),
  },
  {
    method: 'post',
    path: '/boards/nodes/{id}/tags',
    tag: 'Tableaux blancs',
    permission: 'éditeur de l’espace',
    summary: 'Étiqueter une version d’un tableau',
    description: 'Une version étiquetée n’est jamais effacée de l’historique (ni fusionnée avec la suivante) et se cite avec `@[Titre · v2](board:7#v:88)`. Sans `versionId`, l’état actuel du tableau.',
    params: BOARD_ID,
    body: S.versionTagSchema,
    status: 201,
    ok: obj({ version: ref('BoardVersion') }),
  },
  { method: 'put', path: '/boards/nodes/{id}/versions/{versionId}/tag', tag: 'Tableaux blancs', permission: 'éditeur de l’espace', summary: 'Renommer ou retirer l’étiquette d’une version', params: { ...BOARD_ID, versionId: 'Identifiant de la version.' }, body: S.versionTagUpdateSchema, ok: obj({ version: ref('BoardVersion') }) },
  {
    method: 'put',
    path: '/boards/nodes/{id}/versions/{versionId}/image',
    tag: 'Tableaux blancs',
    permission: 'éditeur de l’espace',
    summary: 'Garder une image (SVG ou WebP) avec une version étiquetée',
    description:
      "**Le corps de la requête est l'image**, SVG ou WebP (64 Mo maximum) : le tableau dessiné tel qu'il était, gardé avec l'étiquette au cas où une version future de FastBoard ne le dessinerait plus de la même façon. Le serveur ne dessine pas : c'est l'interface (ou le script) qui envoie l'image ; l'interface envoie un SVG autonome par défaut (textes en HTML dans des `foreignObject`, images et polices intégrées en `data:`). Un SVG qui contient du script, un attribut d'évènement, un lien `javascript:`, un cadre, une entité ou un `@import` est refusé. Une nouvelle image remplace l'ancienne ; elle part avec l'étiquette. Seulement pour une version étiquetée.",
    params: { ...BOARD_ID, versionId: 'Identifiant de la version.' },
    rawBody: { contentType: 'image/svg+xml', description: 'L’image : SVG (`image/svg+xml`) ou WebP (`image/webp`).' },
    ok: obj({ version: ref('BoardVersion') }),
  },
  {
    method: 'get',
    path: '/boards/nodes/{id}/versions/{versionId}/image',
    tag: 'Tableaux blancs',
    summary: 'Lire l’image d’une version étiquetée',
    description: 'Affichée dans le navigateur ; avec `?download`, proposée au téléchargement (« Tableau · v2.svg »). Servie dans un bac à sable : un SVG ouvert seul n’exécute rien et ne charge que ce qu’il intègre. 404 si la version n’a pas d’image.',
    params: { ...BOARD_ID, versionId: 'Identifiant de la version.' },
    okRaw: { contentType: 'image/svg+xml', description: 'L’image, SVG ou WebP (`image/webp`).' },
  },
  { method: 'delete', path: '/boards/nodes/{id}/versions/{versionId}/image', tag: 'Tableaux blancs', permission: 'éditeur de l’espace', summary: 'Retirer l’image d’une version étiquetée', description: 'L’étiquette et l’état de la version restent.', params: { ...BOARD_ID, versionId: 'Identifiant de la version.' }, ok: obj({ version: ref('BoardVersion') }) },
  { method: 'get', path: '/boards/tags', tag: 'Tableaux blancs', summary: 'Chercher les versions étiquetées des tableaux', description: 'Dans les espaces de la personne, par le nom de l’étiquette ou celui du tableau.', query: S.tagSearchSchema, ok: obj({ tags: arr(ref('VersionTagHit')) }) },
  {
    method: 'post',
    path: '/boards/nodes/{id}/versions/{versionId}/fork',
    tag: 'Tableaux blancs',
    permission: 'éditeur de l’espace',
    summary: 'Créer un tableau à partir d’une version',
    description: 'Le nouveau tableau est rangé à côté de l’original.',
    params: { ...BOARD_ID, versionId: 'Identifiant de la version.' },
    body: S.boardForkSchema,
    status: 201,
    ok: obj({ node: ref('BoardNode') }),
  },
  { method: 'patch', path: '/boards/nodes/{id}/elements', tag: 'Tableaux blancs', permission: 'éditeur de l’espace', summary: 'Ajouter, remplacer ou retirer des éléments', description: 'Sans toucher aux autres éléments : ce que d’autres dessinent en même temps est gardé. Les personnes qui ont ouvert le tableau voient le changement aussitôt.', params: BOARD_ID, body: S.boardElementsPatchSchema, ok: obj({ count: int('Nombre d’éléments du tableau après la modification.') }) },
  { method: 'get', path: '/boards/spaces/{id}/assets', tag: 'Tableaux blancs', summary: 'Images et SVG de l’espace', description: 'Les fichiers envoyés dans l’espace, réutilisables dans tous ses tableaux (élément `image`, `asset` = clé).', params: BOARD_SPACE_ID, ok: obj({ assets: arr(ref('BoardAsset')) }) },
  {
    method: 'post',
    path: '/boards/spaces/{id}/assets',
    tag: 'Tableaux blancs',
    permission: 'éditeur de l’espace',
    summary: 'Envoyer une image ou un SVG dans l’espace',
    description: "**Le corps de la requête est le fichier** (PNG, JPEG, WebP, GIF ou SVG sans script, 10 Mo maximum) ; son nom passe par l'en-tête `X-File-Name`.",
    params: BOARD_SPACE_ID,
    rawBody: { contentType: 'image/*', description: 'Contenu binaire du fichier.' },
    status: 201,
    ok: obj({ asset: ref('BoardAsset') }),
  },
  { method: 'delete', path: '/boards/assets/{id}', tag: 'Tableaux blancs', permission: 'éditeur de l’espace', summary: 'Retirer une image de l’espace', description: 'Les éléments qui l’affichent montrent qu’elle manque.', params: { id: 'Identifiant de l’image.' }, ok: obj({ ok: bool() }) },
  { method: 'get', path: '/board-assets/{key}', tag: 'Tableaux blancs', access: 'public', summary: 'Lire une image d’espace', description: 'Sans compte : la clé, longue et aléatoire, donne l’accès (les visiteurs d’un tableau partagé voient ainsi ses images). Une image supprimée de l’espace reste lisible tant qu’une version étiquetée la garde.', params: { key: 'Clé du fichier.' }, okRaw: { contentType: 'image/*', description: 'Le fichier.' } },
  { method: 'get', path: '/boards/icons', tag: 'Tableaux blancs', summary: 'Icônes ajoutées par les administrateurs', description: 'En plus de la bibliothèque intégrée (`icon: "lucide:{nom}"`).', ok: obj({ icons: arr(ref('BoardIcon')) }) },
  { method: 'get', path: '/board-icons/{id}', tag: 'Tableaux blancs', access: 'public', summary: 'Lire une icône ajoutée', description: 'Une icône supprimée reste lisible tant qu’une version étiquetée d’un tableau la garde.', params: { id: 'Identifiant de l’icône.' }, okRaw: { contentType: 'image/svg+xml', description: 'Le SVG de l’icône.' } },
  { method: 'get', path: '/boards/nodes/{id}/reactions', tag: 'Tableaux blancs', summary: 'Réactions d’un tableau', description: 'Les émojis posés sur le tableau, avec les personnes qui les ont posés.', params: BOARD_ID, ok: obj({ reactions: arr(ref('Reaction')) }) },
  { method: 'put', path: '/boards/nodes/{id}/reactions', tag: 'Tableaux blancs', summary: 'Ajouter ou retirer sa réaction sur un tableau', description: 'Bascule : pose l’émoji s’il n’y est pas encore pour la personne, le retire sinon. Il suffit de pouvoir lire le tableau ; au plus 20 émojis différents.', params: BOARD_ID, body: S.reactionSchema, ok: obj({ reactions: arr(ref('Reaction')) }) },
  { method: 'get', path: '/boards/nodes/{id}/links', tag: 'Tableaux blancs', summary: 'Liens et rétroliens d’un tableau', description: 'Les notes et tickets qui le mentionnent, les tableaux qui le montrent dans un Fast Element, et ce que montrent ses propres Fast Elements, limités à ce que la personne peut voir.', params: BOARD_ID, ok: ref('BoardLinks') },
  { method: 'get', path: '/boards/nodes/{id}/preview', tag: 'Tableaux blancs', summary: 'Aperçu SVG d’un tableau', params: BOARD_ID, query: z.object({
      width: z.number().int().min(120).max(2048).optional().describe('Largeur maximale en pixels (640 par défaut) ; avec une zone, largeur exacte.'),
      theme: z.enum(['light', 'dark']).optional().describe('`dark` : couleurs du thème sombre.'),
      x: z.number().optional().describe('Zone à dessiner, dans les coordonnées du tableau : x, y, w et h ensemble (sinon tout le tableau).'),
      y: z.number().optional(),
      w: z.number().positive().optional(),
      h: z.number().positive().optional(),
      version: z.number().int().positive().optional().describe('Dessiner une version de l’historique (version étiquetée citée) au lieu de l’état actuel.'),
    }), okRaw: { contentType: 'image/svg+xml', description: 'Image SVG du tableau.' } },

  // --- Lignes d'avancement et dépendances -------------------------------------------------------------------------------
  {
    method: 'post',
    path: '/tickets/{id}/parts',
    tag: 'Avancement',
    permission: 'ticket.edit',
    summary: "Ajouter une ligne d'avancement",
    description: "Il faut un texte (`note`), une personne (`userId`) ou les deux. Une même personne peut avoir plusieurs lignes.",
    params: TICKET_ID,
    body: S.partCreateSchema,
    status: 201,
    ok: obj({ ticket: ref('Ticket') }),
  },
  {
    method: 'post',
    path: '/tickets/{id}/parts/split',
    tag: 'Avancement',
    permission: 'ticket.edit et ticket.create',
    summary: 'Découper les lignes d’avancement en sous-tickets',
    description:
      'Chaque ligne devient un sous-ticket : titre = première ligne du texte (le texte entier en description s’il est plus long), ou le titre du ticket et le nom de la personne ; il reprend la personne, l’avancement (terminée → « Terminé », commencée → « En cours »), la catégorie, la priorité, la livraison, les composants et les dates du ticket. Les lignes quittent le ticket, dont l’avancement suit ensuite ses sous-tickets. Refusé pour un sous-ticket (un seul niveau) ou sans ligne.',
    params: TICKET_ID,
    ok: obj({ ticket: ref('Ticket'), children: arr(ref('Ticket')) }),
  },
  {
    method: 'patch',
    path: '/parts/{id}',
    tag: 'Avancement',
    permission: 'ticket.edit (ou ticket.update_own_part pour le texte, l\'avancement et la fin de ses propres lignes)',
    summary: "Modifier, terminer, confier ou déplacer une ligne d'avancement",
    description: "Quand toutes les lignes sont terminées, le ticket passe automatiquement à `done` ; rouvrir une ligne d'un ticket `done` le repasse en `in_progress`.",
    params: { id: 'Identifiant de la ligne.' },
    body: S.partPatchSchema,
    ok: obj({ ticket: ref('Ticket') }),
  },
  { method: 'delete', path: '/parts/{id}', tag: 'Avancement', permission: 'ticket.edit', summary: "Supprimer une ligne d'avancement", params: { id: 'Identifiant de la ligne.' }, ok: obj({ ticket: ref('Ticket') }) },
  {
    method: 'post',
    path: '/tickets/{id}/links',
    tag: 'Dépendances',
    permission: 'ticket.edit',
    summary: 'Ajouter une dépendance vers un autre ticket du projet',
    description: `Raisons proposées : ${LINK_REASONS.map((reason) => `« ${reason} »`).join(', ')} ; tout autre texte court est accepté. Les dépendances entrantes se déduisent des autres tickets (\`links[].targetId\`).`,
    params: TICKET_ID,
    body: S.linkSchema,
    status: 201,
    ok: obj({ ticket: ref('Ticket') }),
  },
  { method: 'delete', path: '/links/{id}', tag: 'Dépendances', permission: 'ticket.edit', summary: 'Supprimer une dépendance', params: { id: 'Identifiant de la dépendance.' }, ok: obj({ ticket: ref('Ticket') }) },

  // --- Pièces jointes --------------------------------------------------------------------------------------------------
  {
    method: 'get',
    path: '/tickets/{id}/attachments',
    tag: 'Pièces jointes',
    summary: "Pièces jointes d'un ticket",
    params: TICKET_ID,
    ok: obj({ attachments: arr(ref('Attachment')) }),
  },
  {
    method: 'post',
    path: '/tickets/{id}/attachments',
    tag: 'Pièces jointes',
    permission: 'attachment.create',
    summary: 'Joindre un fichier à un ticket',
    description:
      "**Le corps de la requête est le fichier lui-même** (octets bruts, pas de multipart) : `curl -X POST --data-binary @rapport.pdf -H 'Content-Type: application/pdf' -H 'X-File-Name: rapport.pdf' …`. Le nom peut aussi être donné par `?name=`. Taille maximale : 25 Mo par fichier (413 au-delà), 30 fichiers par ticket. Les images sont reconnues d'après leur contenu ; tout le reste est servi en téléchargement.",
    params: TICKET_ID,
    query: S.uploadQuerySchema,
    extraParams: [{ name: 'X-File-Name', in: 'header', required: false, description: 'Nom du fichier, encodé avec `encodeURIComponent` (accents, espaces).', schema: { type: 'string' } }],
    rawBody: { contentType: 'application/octet-stream', description: 'Contenu binaire du fichier (n\'importe quel `Content-Type`, sauf `multipart/*`).' },
    status: 201,
    ok: obj({ attachment: ref('Attachment') }),
  },
  {
    method: 'post',
    path: '/tickets/{id}/attachment-links',
    tag: 'Pièces jointes',
    permission: 'attachment.create',
    summary: 'Ajouter un lien web ou un chemin de fichier aux pièces jointes',
    description: "`kind=url` : adresse http, https, ftp ou mailto. `kind=path` : chemin absolu d'un fichier ou d'un dossier (poste ou partage réseau).",
    params: TICKET_ID,
    body: S.attachmentLinkSchema,
    status: 201,
    ok: obj({ attachment: ref('Attachment') }),
  },
  {
    method: 'post',
    path: '/attachments/{id}/open',
    tag: 'Pièces jointes',
    access: 'session',
    summary: 'Ouvrir un lien « chemin » sur la machine du serveur',
    description: "Uniquement quand l'interface tourne sur la même machine que le serveur (requête depuis localhost) ; sinon `409 not_local`. Les exécutables ne sont pas lancés : leur dossier s'ouvre.",
    params: { id: 'Identifiant de la pièce jointe.' },
    ok: obj({ ok: bool(), revealed: bool('Le dossier a été ouvert à la place du fichier (exécutable).') }),
  },
  {
    method: 'get',
    path: '/attachments/{id}/download',
    tag: 'Pièces jointes',
    summary: 'Télécharger une pièce jointe',
    description: "`?inline=1` affiche l'image dans le navigateur (images PNG, JPEG, GIF et WebP uniquement) ; sinon le fichier est téléchargé.",
    params: { id: 'Identifiant de la pièce jointe.' },
    okRaw: { contentType: 'application/octet-stream', description: 'Contenu du fichier.' },
  },
  {
    method: 'put',
    path: '/attachments/{id}/file',
    tag: 'Pièces jointes',
    permission: 'attachment.create, et auteur de l\'envoi ou attachment.moderate',
    summary: "Remplacer l'image d'une pièce jointe",
    description: "**Le corps de la requête est la nouvelle image** (PNG, JPEG, WebP ou GIF, octets bruts). La pièce jointe garde sa place et son identifiant ; elle prend le nom donné par `X-File-Name` (sinon garde le sien) et le nouveau contenu. Seule une pièce jointe image se remplace. L'historique du ticket note le remplacement.",
    params: { id: 'Identifiant de la pièce jointe.' },
    extraParams: [{ name: 'X-File-Name', in: 'header', required: false, description: 'Nom du fichier, encodé avec `encodeURIComponent`.', schema: { type: 'string' } }],
    rawBody: { contentType: 'image/*', description: 'Contenu binaire de la nouvelle image.' },
    ok: obj({ attachment: ref('Attachment') }),
  },
  {
    method: 'delete',
    path: '/attachments/{id}',
    tag: 'Pièces jointes',
    permission: 'auteur de l\'envoi, ou attachment.moderate',
    summary: 'Supprimer une pièce jointe',
    params: { id: 'Identifiant de la pièce jointe.' },
    ok: ref('Ok'),
  },

  // --- Commentaires ----------------------------------------------------------------------------------------------------
  {
    method: 'get',
    path: '/tickets/{id}/comments',
    tag: 'Commentaires',
    summary: "Commentaires d'un ticket (à plat, `parentId` donne le fil)",
    params: TICKET_ID,
    ok: obj({ comments: arr(ref('Comment')) }),
  },
  {
    method: 'post',
    path: '/tickets/{id}/comments',
    tag: 'Commentaires',
    permission: 'comment.create',
    summary: 'Commenter un ticket ou répondre à un commentaire',
    params: TICKET_ID,
    body: S.commentSchema,
    status: 201,
    ok: obj({ comment: ref('Comment') }),
  },
  { method: 'get', path: '/comments/{id}/reactions', tag: 'Commentaires', summary: 'Réactions d’un commentaire de ticket', params: { id: 'Identifiant du commentaire.' }, ok: obj({ reactions: arr(ref('Reaction')) }) },
  {
    method: 'put',
    path: '/comments/{id}/reactions',
    tag: 'Commentaires',
    permission: 'comment.create',
    summary: 'Ajouter ou retirer sa réaction sur un commentaire de ticket',
    description: 'Bascule, comme pour un ticket. Le commentaire mis à jour (réactions comprises) est diffusé par l’évènement `comment.updated`.',
    params: { id: 'Identifiant du commentaire.' },
    body: S.reactionSchema,
    ok: obj({ reactions: arr(ref('Reaction')) }),
  },
  {
    method: 'patch',
    path: '/comments/{id}',
    tag: 'Commentaires',
    permission: 'comment.create',
    summary: 'Modifier son commentaire',
    params: { id: 'Identifiant du commentaire.' },
    body: S.commentEditSchema,
    ok: obj({ comment: ref('Comment') }),
  },
  {
    method: 'delete',
    path: '/comments/{id}',
    tag: 'Commentaires',
    summary: 'Supprimer un commentaire',
    description: "Son auteur, ou une personne ayant `comment.moderate`. Suppression logique : les réponses restent.",
    params: { id: 'Identifiant du commentaire.' },
    ok: obj({ comment: ref('Comment') }),
  },

  // --- Administration (interface uniquement) --------------------------------------------------------------------------
  { method: 'get', path: '/admin/users', tag: 'Administration', access: 'session', permission: 'users.view', summary: 'Lister les comptes', ok: obj({ users: arr(ref('AdminUser')), online: arr(int()) }) },
  { method: 'post', path: '/admin/users', tag: 'Administration', access: 'session', permission: 'users.create', summary: 'Créer un compte', body: S.createUserSchema, status: 201, ok: obj({ user: ref('AdminUser') }) },
  { method: 'patch', path: '/admin/users/{id}', tag: 'Administration', access: 'session', permission: 'users.edit', summary: 'Modifier un compte', params: ID, body: S.updateUserSchema, ok: obj({ user: ref('AdminUser') }) },
  { method: 'delete', path: '/admin/users/{id}', tag: 'Administration', access: 'session', permission: 'users.delete', summary: 'Supprimer un compte', params: ID, ok: ref('Ok') },
  { method: 'get', path: '/admin/roles', tag: 'Administration', access: 'session', permission: 'roles.manage', summary: 'Lister les rôles et le catalogue de permissions', ok: obj({ roles: arr(ref('Role')), catalog: { type: 'object', description: 'Permissions disponibles par périmètre (`global`, `project`).' } }) },
  { method: 'post', path: '/admin/roles', tag: 'Administration', access: 'session', permission: 'roles.manage', summary: 'Créer un rôle', body: S.createRoleSchema, status: 201, ok: obj({ role: ref('Role') }) },
  { method: 'patch', path: '/admin/roles/{id}', tag: 'Administration', access: 'session', permission: 'roles.manage', summary: 'Modifier un rôle', params: ID, body: S.updateRoleSchema, ok: obj({ role: ref('Role') }) },
  { method: 'delete', path: '/admin/roles/{id}', tag: 'Administration', access: 'session', permission: 'roles.manage', summary: 'Supprimer un rôle', params: ID, ok: ref('Ok') },
  { method: 'get', path: '/admin/tokens', tag: 'Administration', access: 'session', permission: 'tokens.manage', summary: "Lister les jetons d'API de tous les utilisateurs", ok: obj({ tokens: arr(ref('ApiToken')) }) },
  { method: 'patch', path: '/admin/tokens/{id}', tag: 'Administration', access: 'session', permission: 'tokens.manage', summary: "Renommer ou prolonger n'importe quel jeton", params: { id: 'Identifiant du jeton.' }, body: S.updateTokenSchema, ok: obj({ token: ref('ApiToken') }) },
  { method: 'delete', path: '/admin/tokens/{id}', tag: 'Administration', access: 'session', permission: 'tokens.manage', summary: "Révoquer n'importe quel jeton", params: { id: 'Identifiant du jeton.' }, ok: ref('Ok') },
  {
    method: 'get',
    path: '/admin/monitoring',
    tag: 'Administration',
    access: 'session',
    permission: 'monitoring.view',
    summary: "Indicateurs de performance de l'application",
    description: 'Trafic, erreurs, latences, routes les plus sollicitées, processeur, mémoire, retard de la boucle d\'évènements, WebSocket, SQLite et stockage sur la fenêtre demandée.',
    query: S.monitoringQuerySchema,
    ok: ref('MonitoringSnapshot'),
  },
  {
    method: 'get',
    path: '/admin/logs',
    tag: 'Administration',
    access: 'session',
    permission: 'logs.view',
    summary: 'Journaux du serveur',
    description: 'Du plus récent au plus ancien, paginé par curseur (`before` / `nextBefore`). `after=<id>` ne retourne que les entrées plus récentes (suivi en direct).',
    query: S.logQuerySchema,
    ok: obj({ logs: arr(ref('LogEntry')), nextBefore: { oneOf: [int(), { type: 'null' }] } }),
  },
  {
    method: 'get',
    path: '/admin/logs/export',
    tag: 'Administration',
    access: 'session',
    permission: 'logs.view',
    summary: 'Exporter les journaux filtrés (NDJSON)',
    description: 'Mêmes filtres que `GET /admin/logs`, jusqu\'à 5 000 entrées, une entrée JSON par ligne.',
    query: S.logQuerySchema,
    okRaw: { contentType: 'application/x-ndjson', description: 'Fichier NDJSON.' },
  },
  { method: 'get', path: '/admin/auth', tag: 'Administration', access: 'session', permission: 'auth.manage', summary: 'Réglages de la connexion LDAP (le mot de passe du compte de service n’est jamais renvoyé) et de la création des comptes', ok: obj({ ldap: { type: 'object', description: 'enabled, profile, host, port, security, verifyCertificate, caPath, timeoutSeconds, bindDn, hasBindPassword, searchBase, userFilter, emailAttribute, nameAttribute, loginLabel, defaultRoleId, linkExisting, updatedAt' }, signup: { type: 'object', description: 'mode (`none`, `ldap`, `open`), roleId, domains, updatedAt' } }) },
  {
    method: 'put',
    path: '/admin/auth/signup',
    tag: 'Administration',
    access: 'session',
    permission: 'auth.manage',
    summary: 'Régler la création des comptes',
    description:
      "`none` (par défaut) : un administrateur crée les comptes, et une personne de l'annuaire sans compte ne peut pas se connecter. `ldap` : une personne reconnue par l'annuaire reçoit un compte à sa première connexion. `open` : en plus, chacun peut créer son compte depuis la page de connexion (`POST /auth/signup`), avec le rôle `roleId` (Membre par défaut ; jamais un rôle qui donne tous les droits) et, si `domains` n'est pas vide, une adresse de l'un de ces domaines.",
    body: S.signupSettingsSchema,
    ok: obj({ signup: { type: 'object' }, app: ref('AppInfo') }),
  },
  {
    method: 'put',
    path: '/admin/auth',
    tag: 'Administration',
    access: 'session',
    permission: 'auth.manage',
    summary: 'Configurer la connexion par annuaire LDAP',
    description: "`bindPassword` absent garde le mot de passe enregistré, chaîne vide l'efface ; il est stocké chiffré. À la connexion, un compte local garde son mot de passe ; sinon la personne est cherchée dans l'annuaire, son mot de passe y est vérifié, et son compte est créé à la première connexion si la création des comptes le permet (`PUT /admin/auth/signup`). Les mots de passe des personnes ne sont jamais enregistrés.",
    body: S.ldapSettingsSchema,
    ok: obj({ ldap: { type: 'object' }, app: ref('AppInfo') }),
  },
  {
    method: 'post',
    path: '/admin/auth/ldap/test',
    tag: 'Administration',
    access: 'session',
    permission: 'auth.manage',
    summary: 'Tester la connexion LDAP (valeurs du formulaire)',
    description: "Essaie la connexion, le compte de service puis, si `login` est fourni, la recherche et le mot de passe de ce compte. S'arrête à la première étape qui échoue ; rien n'est enregistré.",
    body: S.ldapTestSchema,
    ok: obj({ ok: bool(), step: str('Étape atteinte.', { enum: ['connection', 'bind', 'search', 'account', 'done'] }), message: str(), detail: nullable(str()), entry: nullable({ type: 'object', description: 'dn, email, name, attributes' }) }),
  },
  {
    method: 'get',
    path: '/admin/documentation',
    tag: 'Administration',
    access: 'session',
    permission: 'docs.manage',
    summary: 'État et réglages de la documentation',
    description: '`imageFolder` : sous-dossier, à côté de la note, où vont les images collées dans les espaces qui n’ont pas le leur ; `defaultImageFolder` : sa valeur d’usine. `attachmentFolder` et `defaultAttachmentFolder` : de même pour les pièces jointes glissées (PDF…).',
    ok: obj({ enabled: bool(), imageFolder: str(), defaultImageFolder: str(), attachmentFolder: str(), defaultAttachmentFolder: str(), spaces: int(), files: int(), bytes: int(), retentionDays: int() }),
  },
  { method: 'post', path: '/admin/board-icons', tag: 'Administration', permission: 'boards.manage', summary: 'Ajouter une icône pour tous les tableaux', body: S.boardIconSchema, status: 201, ok: obj({ icon: ref('BoardIcon') }) },
  { method: 'delete', path: '/admin/board-icons/{id}', tag: 'Administration', permission: 'boards.manage', summary: 'Retirer une icône ajoutée', params: { id: 'Identifiant de l’icône.' }, ok: obj({ ok: bool() }) },
  { method: 'get', path: '/admin/boards', tag: 'Administration', access: 'session', permission: 'boards.manage', summary: 'État des tableaux blancs', ok: obj({ enabled: bool(), spaces: int(), boards: int() }) },
  { method: 'put', path: '/admin/boards', tag: 'Administration', access: 'session', permission: 'boards.manage', summary: 'Activer ou couper les tableaux blancs', description: 'Couper ferme les salles d’édition ; les tableaux restent en base.', body: S.boardSettingsSchema, ok: obj({ enabled: bool(), app: ref('AppInfo') }) },
  { method: 'put', path: '/admin/documentation', tag: 'Administration', access: 'session', permission: 'docs.manage', summary: 'Régler la documentation', description: 'Seuls les champs envoyés changent. Désactiver ferme les salles d’édition ; les fichiers restent sur le serveur. Changer `imageFolder` ou `attachmentFolder` ne déplace pas les fichiers déjà rangés.', body: S.docSettingsSchema, ok: obj({ enabled: bool(), imageFolder: str(), attachmentFolder: str(), app: ref('AppInfo') }) },
  { method: 'get', path: '/admin/ai', tag: 'Administration', access: 'session', permission: 'ai.manage', summary: "Réglages de l'assistant IA (les clés ne sont jamais renvoyées)", ok: obj({ settings: { type: 'object', description: 'enabled, providers (id, name, baseUrl, timeoutSeconds, models, hasKey, keyHint, verifyCertificate), defaultModel, maxSteps, maxTurns, updatedAt' } }) },
  {
    method: 'put',
    path: '/admin/ai',
    tag: 'Administration',
    access: 'session',
    permission: 'ai.manage',
    summary: "Configurer l'assistant IA (fournisseurs compatibles OpenAI v1)",
    description: "Par fournisseur : `apiKey` absent garde la clé actuelle, chaîne vide l'efface ; les clés sont stockées chiffrées. `maxSteps` : tours de réflexion (appels d'outils par question) ; `maxTurns` : tours de discussion transmis au modèle.",
    body: S.aiSettingsSchema,
    ok: obj({ settings: { type: 'object' }, app: ref('AppInfo') }),
  },
  {
    method: 'post',
    path: '/admin/ai/test',
    tag: 'Administration',
    access: 'session',
    permission: 'ai.manage',
    summary: 'Tester la connexion au fournisseur d’IA (valeurs du formulaire)',
    description: 'La clé saisie est utilisée si elle est fournie, sinon la clé enregistrée du fournisseur `providerId`.',
    body: S.aiProbeSchema,
    ok: obj({ ok: bool(), message: str() }),
  },
  {
    method: 'post',
    path: '/admin/ai/models',
    tag: 'Administration',
    access: 'session',
    permission: 'ai.manage',
    summary: 'Détecter les modèles du fournisseur (`GET /models`)',
    description: 'Capacités (vision, contexte, réflexion) devinées d’après le nom ou fournies par l’API, à vérifier.',
    body: S.aiProbeSchema,
    ok: obj({ models: arr({ type: 'object', description: 'id, label, vision, contextWindow, reasoning, reasoningOptions (réglages de réflexion devinés d’après le nom, s’ils ne sont pas ceux d’OpenAI), ownedBy' }) }),
  },
  {
    method: 'get',
    path: '/admin/rag',
    tag: 'Administration',
    access: 'session',
    permission: 'ai.manage',
    summary: 'Réglages et état de la recherche sémantique (RAG) de l’assistant',
    description: 'La clé d’API n’est jamais renvoyée. Le RAG s’active ensuite projet par projet et espace par espace (`rag` dans `PATCH /projects/{id}`, `PATCH /documentation/spaces/{id}`, `PATCH /boards/spaces/{id}`).',
    ok: obj({ settings: { type: 'object', description: 'enabled, baseUrl, hasKey, keyHint, verifyCertificate, timeoutSeconds, model, format, queryTemplate, documentTemplate, dimensions, intervalHours, chunkChars, updatedAt' }, status: { type: 'object', description: 'running, progress { done, total }, lastRunAt, lastSuccessAt, lastError, lastDurationMs, nextRunAt, dimensions, stale (réglages changés : index à reconstruire), scopes [{ scope: project | docs | boards, enabled, sources, chunks }]' } }),
  },
  {
    method: 'put',
    path: '/admin/rag',
    tag: 'Administration',
    access: 'session',
    permission: 'ai.manage',
    summary: 'Configurer la recherche sémantique (modèle d’embeddings compatible OpenAI)',
    description:
      'Le serveur appelle `POST {baseUrl}/embeddings` (Ollama, LM Studio, vLLM, OpenAI…). `format` met en forme questions et passages comme le modèle l’attend : `embeddinggemma` (EmbeddingGemma, EmbeddingGemma 2), `nomic` (Nomic Embed Text), `qwen3` (Qwen3 Embedding), `none`, `custom` (gabarits `{text}`, `{title}`), ou `auto` d’après le nom du modèle. Un autre modèle, format, taille de vecteurs ou de passage fait reconstruire l’index. `intervalHours` : réindexation automatique (seul ce qui a changé est recalculé).',
    body: S.ragSettingsSchema,
    ok: obj({ settings: { type: 'object' }, status: { type: 'object' } }),
  },
  {
    method: 'post',
    path: '/admin/rag/test',
    tag: 'Administration',
    access: 'session',
    permission: 'ai.manage',
    summary: 'Essayer le modèle d’embeddings (réglages du formulaire, enregistrés ou non)',
    description: 'Calcule les vecteurs d’une question, d’un passage qui y répond et d’un passage sans rapport : `ok` si la question est plus proche du bon passage (`related` > `unrelated`). Sans `apiKey`, la clé enregistrée sert.',
    body: S.ragProbeSchema,
    ok: obj({ result: { type: 'object', description: 'ok, message (erreur), model, format, dimensions, ms, related, unrelated' } }),
  },
  {
    method: 'post',
    path: '/admin/rag/models',
    tag: 'Administration',
    access: 'session',
    permission: 'ai.manage',
    summary: 'Modèles proposés par le serveur d’embeddings (`GET /models`)',
    body: S.ragProbeSchema,
    ok: obj({ models: arr({ type: 'string' }) }),
  },
  {
    method: 'post',
    path: '/admin/rag/reindex',
    tag: 'Administration',
    access: 'session',
    permission: 'ai.manage',
    summary: 'Indexer maintenant (ce qui a changé, ou tout avec `rebuild`)',
    description: 'L’indexation se poursuit en arrière-plan : suivez-la avec `GET /admin/rag` (`status.running`, `status.progress`).',
    body: S.ragReindexSchema,
    ok: obj({ status: { type: 'object' } }),
  },
  { method: 'put', path: '/admin/app', tag: 'Administration', access: 'session', permission: 'settings.manage', summary: "Changer le nom de l'application", body: S.appNameSchema, ok: ref('AppInfo') },
  {
    method: 'put',
    path: '/admin/app/logo',
    tag: 'Administration',
    access: 'session',
    permission: 'settings.manage',
    summary: "Changer le logo de l'application",
    rawBody: { contentType: 'image/png | image/jpeg | image/webp', description: 'Image (512 Ko maximum).' },
    ok: ref('AppInfo'),
  },
  {
    method: 'put',
    path: '/admin/app/icons',
    tag: 'Administration',
    access: 'session',
    permission: 'settings.manage',
    summary: "Icônes de l'application installée, tirées du logo",
    description: "Le serveur ne dessine pas d'image : l'interface tire ces cinq PNG du logo et les envoie ici. Retirées à chaque changement de logo (les icônes par défaut reviennent jusqu'au prochain envoi).",
    body: S.appIconsSchema,
    ok: ref('AppInfo'),
  },
  { method: 'delete', path: '/admin/app/logo', tag: 'Administration', access: 'session', permission: 'settings.manage', summary: 'Revenir au logo par défaut', ok: ref('AppInfo') },
  { method: 'get', path: '/admin/maintenance', tag: 'Administration', access: 'session', permission: 'settings.manage', summary: 'Message de maintenance (même désactivé)', ok: obj({ maintenance: ref('Maintenance') }) },
  {
    method: 'put',
    path: '/admin/maintenance',
    tag: 'Administration',
    access: 'session',
    permission: 'settings.manage',
    summary: 'Afficher ou retirer le message de maintenance',
    description: 'Diffusé immédiatement à tous les utilisateurs connectés (WebSocket `app`) et affiché sur la page de connexion.',
    body: S.maintenanceSchema,
    ok: obj({ app: ref('AppInfo'), maintenance: ref('Maintenance') }),
  },
  { method: 'get', path: '/admin/backups', tag: 'Administration', access: 'session', permission: 'backups.manage', summary: 'Configuration, état et historique des sauvegardes', ok: ref('BackupOverview') },
  {
    method: 'put',
    path: '/admin/backups',
    tag: 'Administration',
    access: 'session',
    permission: 'backups.manage',
    summary: 'Enregistrer la configuration des sauvegardes',
    description: "Remplace la liste des destinations. Conservation : `all`, `count` {keep}, `age` {days}, `smart` (1W:1D,4W:1W,12M:1M) ou `custom` {rules} (« durée:intervalle », unités s m h D W M Y, `U` = tout garder).",
    body: S.backupConfigSchema,
    ok: ref('BackupOverview'),
  },
  { method: 'post', path: '/admin/backups/test-folder', tag: 'Administration', access: 'session', permission: 'backups.manage', summary: "Vérifier qu'un dossier est accessible en écriture", body: S.folderTestSchema, ok: obj({ ok: bool(), message: str() }) },
  {
    method: 'post',
    path: '/admin/backups/{destinationId}/run',
    tag: 'Administration',
    access: 'session',
    permission: 'backups.manage',
    summary: 'Lancer une sauvegarde maintenant',
    description: 'Attend la fin de la sauvegarde ; `run.status` vaut `success` ou `failed` (`message`).',
    params: { destinationId: 'Identifiant de la destination.' },
    stringParams: ['destinationId'],
    ok: obj({ run: ref('BackupRun'), overview: ref('BackupOverview') }),
  },
  { method: 'get', path: '/admin/service', tag: 'Administration', access: 'session', permission: 'system.manage', summary: "État de l'installation en tant que service", ok: obj({ status: { type: 'object', description: 'Plateforme, installation détectée, droits, commande lancée, fichiers et commandes prévus.' } }) },
  {
    method: 'post',
    path: '/admin/service',
    tag: 'Administration',
    access: 'session',
    permission: 'system.manage',
    summary: 'Installer, retirer, démarrer ou arrêter le service',
    description: 'Windows : tâche planifiée (ouverture de session ou démarrage de la machine) ; Linux : unité systemd ; macOS : launchd. Le service relance le serveur s\'il s\'arrête. `dryRun` retourne les commandes sans rien exécuter.',
    body: S.serviceActionSchema,
    ok: obj({ ok: bool(), dryRun: bool(), commands: arr(str()), output: str(), status: { type: 'object' } }),
  },
  {
    method: 'get',
    path: '/admin/https',
    tag: 'Administration',
    access: 'session',
    permission: 'system.manage',
    summary: 'Réglages HTTP / HTTPS et état du serveur HTTPS',
    ok: obj({ settings: { type: 'object', description: 'enabled, port, format, certPath, keyPath, caPath, pfxPath, hasPassphrase, redirectHttp, hsts, hstsMaxAgeDays, trustProxy' }, status: { type: 'object', description: 'httpPort, https (listening, port, error, certificate, loadedAt), requestSecure, disabledByEnv' } }),
  },
  {
    method: 'put',
    path: '/admin/https',
    tag: 'Administration',
    access: 'session',
    permission: 'system.manage',
    summary: 'Configurer HTTPS (appliqué sans redémarrer)',
    description: "Les certificats sont vérifiés avant d'être enregistrés, puis relus automatiquement quand leurs fichiers changent. Le port HTTP reste ouvert (redirigé vers HTTPS si demandé, sauf depuis la machine elle-même). Secours : `FASTBOARD_HTTPS=0` ignore ces réglages au démarrage.",
    body: S.httpsSettingsSchema,
    ok: obj({ settings: { type: 'object' }, status: { type: 'object' } }),
  },
  {
    method: 'post',
    path: '/admin/https/test',
    tag: 'Administration',
    access: 'session',
    permission: 'system.manage',
    summary: 'Vérifier des certificats (sans les enregistrer)',
    body: S.httpsTestSchema,
    ok: obj({ ok: bool(), message: str(), certificate: { type: 'object', description: 'subject, issuer, altNames, validFrom, validTo, daysLeft, selfSigned, fingerprint (ou null)' } }),
  },
  {
    method: 'post',
    path: '/admin/https/self-signed',
    tag: 'Administration',
    access: 'session',
    permission: 'system.manage',
    summary: 'Créer un certificat auto-signé',
    description: 'RSA 2048 / SHA-256, valable 825 jours, écrit dans le dossier `certs/` à côté de la base. Pour essayer HTTPS sur le réseau local : les navigateurs l’affichent comme non sécurisé tant qu’il n’est pas approuvé.',
    body: S.selfSignedSchema,
    ok: obj({ certPath: str(), keyPath: str(), certificate: { type: 'object' } }),
  },
];

function buildOperation(operation: Operation): Schema {
  const access = operation.access ?? 'any';
  const notes: string[] = [];
  if (operation.description) notes.push(operation.description);
  if (access === 'session') notes.push("**Accès : interface uniquement** (session). Refusé avec un jeton d'API (`403 session_required`).");
  if (operation.permission) notes.push(`**Permission requise :** \`${operation.permission}\`.`);
  if (access === 'any' && operation.method !== 'get') notes.push("Nécessite un jeton d'API de portée **`write`**.");

  const parameters: Schema[] = [];
  for (const name of [...operation.path.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!)) {
    parameters.push({ name, in: 'path', required: true, description: operation.params?.[name] ?? 'Identifiant.', schema: operation.stringParams?.includes(name) ? str() : int() });
  }
  if (operation.query) parameters.push(...queryParameters(operation.query));
  if (operation.extraParams) parameters.push(...operation.extraParams);

  const responses: Record<string, Schema> = {};
  const status = String(operation.status ?? 200);
  responses[status] = operation.okRaw
    ? { description: operation.okRaw.description, content: { [operation.okRaw.contentType]: { schema: { type: 'string' } } } }
    : ok(operation.ok ?? ref('Ok'));
  if (operation.body || operation.query || operation.rawBody) responses['400'] = errorResponse('Requête invalide (voir `error.details`).');
  if (access !== 'public') responses['401'] = errorResponse("Non authentifié, jeton invalide, expiré ou révoqué.");
  if (access !== 'public') responses['403'] = errorResponse('Permission manquante, jeton en lecture seule ou opération réservée à l\'interface.');
  if (parameters.some((parameter) => parameter.in === 'path')) responses['404'] = errorResponse('Ressource introuvable (ou invisible pour vous).');

  return {
    tags: [operation.tag],
    summary: operation.summary,
    ...(notes.length ? { description: notes.join('\n\n') } : {}),
    operationId: `${operation.method}${operation.path.replace(/\{(\w+)\}/g, '_$1').replace(/[^a-zA-Z0-9_]+/g, '_')}`,
    ...(parameters.length ? { parameters } : {}),
    ...(operation.body
      ? { requestBody: { required: true, content: { 'application/json': { schema: jsonSchema(operation.body) } } } }
      : operation.rawBody
        ? { requestBody: { required: true, description: operation.rawBody.description, content: { [operation.rawBody.contentType]: { schema: { type: 'string', format: 'binary' } } } } }
        : {}),
    responses,
    security: access === 'public' ? [] : access === 'session' ? [{ cookieAuth: [] }] : [{ bearerAuth: [] }, { cookieAuth: [] }],
  };
}

const INTRO = `
API REST de **FastBoard** (suivi de projet : Kanban, liste, Gantt, activité). Tout ce que fait l'interface passe par cette API : un script ou une IA peut lire le tableau, créer et déplacer des tickets, commenter, déclarer l'avancement.

## Démarrage rapide (agent / script)

1. Un utilisateur crée un **jeton d'API** : *menu du compte → Jetons d'API*. Il choisit la portée (\`read\` ou \`write\`), les projets accessibles et l'expiration. Le secret (\`fb_…\`) n'est affiché qu'une fois.
2. Chaque requête envoie \`Authorization: Bearer fb_…\`.
3. \`GET /me\` confirme l'identité et les limites du jeton, \`GET /projects\` liste les projets accessibles, \`GET /projects/{id}\` charge un tableau complet.

## Conventions

- Corps et réponses en JSON (UTF-8). Dates \`AAAA-MM-JJ\`, horodatages ISO 8601 UTC.
- Erreurs : \`{ "error": { "code", "message", "details"? } }\` avec le statut HTTP correspondant (400 validation, 401 authentification, 403 droits, 404 introuvable, 409 conflit, 429 trop de requêtes).
- Un jeton agit **avec les droits de son propriétaire**, jamais davantage. Un jeton \`read\` ne peut appeler que des routes \`GET\`.
- Débit limité par jeton (600 requêtes par minute par défaut) ; en-têtes \`X-RateLimit-*\` et \`Retry-After\`.
- Chaque action d'un jeton est attribuée à son propriétaire dans l'historique et le journal d'activité, avec la mention « via <nom d'affichage du jeton> ».
- Mentions dans les textes (description, commentaires) : \`@[Nom](user:12)\` pour une personne, \`@[APP-12](ticket:34)\` pour un ticket.
- Guide détaillé avec recettes : \`GET /docs/guide.md\`.
`.trim();

export function buildOpenApiDocument(): Schema {
  const paths: Record<string, Record<string, Schema>> = {};
  for (const operation of OPERATIONS) {
    (paths[operation.path] ??= {})[operation.method] = buildOperation(operation);
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'FastBoard API',
      version: APP_VERSION,
      description: INTRO,
    },
    servers: [{ url: '/api', description: 'Serveur courant' }],
    tags: [
      { name: 'Documentation' },
      { name: 'Authentification' },
      { name: "Jetons d'API" },
      { name: 'Profil' },
      { name: 'Projets' },
      { name: 'Tickets' },
      { name: 'Espaces de documentation' },
      { name: 'Tableaux blancs' },
      { name: 'Pièces jointes' },
      { name: 'Commentaires' },
      { name: 'Activité' },
      { name: 'Filtres enregistrés', description: 'Filtres des vues Liste, Kanban et Gantt, gardés pour soi ou partagés avec tout le projet.' },
      { name: 'Membres' },
      { name: 'Groupes', description: 'Groupes de personnes, à ajouter d’un coup aux projets et aux espaces.' },
      { name: 'Accueil', description: 'Ce que la personne a modifié récemment, ce qui lui est assigné, ses favoris et ses notifications importantes.' },
      { name: 'Étiquettes d’espace', description: 'L’état complet d’un espace de documentation, d’un espace de tableaux blancs ou d’un projet, figé sous un nom : il ne change plus, se consulte, se télécharge et redonne un espace.' },
      { name: 'Recherche' },
      { name: 'Notifications' },
      { name: 'Assistant IA' },
      { name: 'Sous-tâches' },
      { name: 'Dépendances' },
      { name: 'Catégories' },
      { name: 'Priorités' },
      { name: 'Composants' },
      { name: 'Livraisons' },
      { name: 'Administration', description: "Interface uniquement : refusé avec un jeton d'API." },
    ],
    paths,
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'fb_…',
          description: "Jeton d'API personnel (menu du compte → Jetons d'API). Recommandé pour les scripts et les IA.",
        },
        cookieAuth: {
          type: 'apiKey',
          in: 'cookie',
          name: 'fb_session',
          description: "Session de l'interface web (cookie posé par `POST /auth/login`). Dans Swagger UI, vous êtes déjà authentifié si vous êtes connecté à FastBoard dans ce navigateur.",
        },
      },
      schemas: componentSchemas,
    },
  };
}

/** Couples (méthode, chemin) documentés — utilisés par le test de non-divergence. */
export function documentedOperations(): Array<{ method: Method; path: string }> {
  return OPERATIONS.map(({ method, path }) => ({ method, path }));
}

