# FastBoard — guide de l'API pour les IA et les scripts

Tout ce que fait l'interface (Kanban, liste, Gantt, activité) passe par une API REST JSON. Un agent IA ou un script peut donc **lire le tableau, créer et déplacer des tickets, commenter et déclarer l'avancement**, exactement comme un utilisateur, avec les mêmes droits.

- **Swagger UI** (essai en direct) : `/api/docs`
- **Description OpenAPI 3.1** (à fournir à un agent ou à importer dans Postman) : `/api/openapi.json`
- **Ce guide**, servi par le serveur : `/api/docs/guide.md`

Dans les exemples : `FASTBOARD` est l'adresse du serveur (ex. `http://localhost:3000`) et `TOKEN` votre jeton d'API.

```bash
export FASTBOARD=http://localhost:3000
export TOKEN=fb_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

---

## 1. Obtenir un jeton d'API

1. Connectez-vous à FastBoard, puis **menu du compte → Jetons d'API → Nouveau jeton**.
2. Choisissez :
   - un **nom** (ex. `agent-planning`) : il apparaît dans le journal d'activité à côté de chaque action de l'agent ;
   - la **portée** : `Lecture seule` (`read`, uniquement les routes `GET`) ou `Lecture et écriture` (`write`) ;
   - les **projets accessibles** : tous ceux auxquels vous avez accès, ou une sélection (recommandé pour un agent : un projet = un jeton) ;
   - l'**expiration** (90 jours par défaut, ou jamais).
3. Copiez le secret (`fb_…`) : **il n'est affiché qu'une seule fois**. Seul son empreinte est conservée côté serveur.

La permission « Créer des jetons d'API » (`tokens.create`) est requise ; les administrateurs voient et révoquent tous les jetons dans *Administration → Jetons d'API*. Un jeton révoqué, expiré, ou dont le propriétaire est désactivé est refusé immédiatement (`401 invalid_token`).

> **Conseil sécurité.** Créez un compte dédié à l'agent (ex. « Agent IA », rôle global *Invité*), invitez-le uniquement sur les projets utiles avec un rôle limité (*Contributeur* ou *Éditeur*), et créez le jeton depuis ce compte. Ses droits sont alors strictement ceux que vous avez décidés.

**Créer le compte.** Un administrateur le crée (*Administration → Utilisateurs*), sauf si *Administration → Authentification → Création des comptes* est sur « Inscription ouverte » : `GET /app` rend alors `"signup": true`, et `POST /auth/signup` avec `{ "name", "email", "password" }` (route publique, limitée par adresse IP) crée un compte local avec le rôle prévu pour les inscriptions et ouvre la session (`201`). Les inscriptions fermées répondent `403 signup_closed`, une adresse hors des domaines acceptés `403 signup_domain`. Le réglage se lit dans `GET /admin/auth` (`signup`) et s'écrit par `PUT /admin/auth/signup` avec `{ "mode": "none" | "ldap" | "open", "roleId": null, "domains": ["exemple.fr"] }` (session d'un compte qui a `auth.manage`).

### Ce qu'un jeton peut et ne peut pas faire

- Il agit **avec les droits de son propriétaire** (rôle global + rôle dans chaque projet), jamais davantage.
- Un jeton `read` reçoit `403 token_read_only` sur toute route autre que `GET`.
- Un jeton limité à certains projets voit les autres comme inexistants (`404`) et ne peut pas créer de projet.
- **Interdit avec un jeton** (`403 session_required`) : administration (`/admin/*`), gestion des jetons, mot de passe et profil, suppression d'un projet.
- Débit : 600 requêtes par minute et par jeton (`429 rate_limited`, en-tête `Retry-After`).

---

## 2. Premier appel

Chaque requête envoie `Authorization: Bearer <jeton>`.

```bash
# Qui suis-je ? Quelles sont les limites du jeton ?
curl -s $FASTBOARD/api/me -H "Authorization: Bearer $TOKEN"
# → { "user": {...}, "token": { "id": 3, "name": "agent-planning", "scope": "write", "projectIds": [1] } }

# Projets accessibles
curl -s $FASTBOARD/api/projects -H "Authorization: Bearer $TOKEN"
```

Les corps de requête sont en JSON **encodé en UTF-8** (`-H "Content-Type: application/json"`). Sous Windows, un terminal en codage ANSI abîme les accents d'un `curl -d` : écrivez le JSON dans un fichier UTF-8 et envoyez-le avec `-d @corps.json`, ou utilisez un client HTTP (Python, Node, Postman). Les erreurs ont toujours la forme :

```json
{ "error": { "code": "forbidden", "message": "Vous n'avez pas la permission d'effectuer cette action.", "details": [] } }
```

| Statut | `error.code` | Signification |
| --- | --- | --- |
| 400 | `bad_request` | Données invalides : `details` liste `{path, message}` |
| 401 | `unauthorized`, `invalid_token` | Pas de jeton, ou jeton inconnu / expiré / révoqué |
| 403 | `forbidden`, `token_read_only`, `session_required` | Droit manquant, jeton en lecture seule, ou route réservée à l'interface |
| 404 | `not_found` | Ressource inexistante **ou invisible pour ce jeton** |
| 409 | `conflict` | Conflit (ex. projet archivé en lecture seule, dernier propriétaire…) |
| 429 | `rate_limited` | Trop de requêtes : attendre `Retry-After` secondes |

---

## 3. Le modèle en bref

**Projet** : porte une *clé* (`APP`) ; ses tickets s'appellent `APP-1`, `APP-2`… (`ticket.number` + clé du projet). Chaque projet a ses **catégories**, ses **priorités** (ordonnées de la plus haute à la plus basse), ses **composants** (nom, icône, couleur) et ses **livraisons** (nom, `startDate`, `endDate`).

**Ticket** : `title`, `description`, `status`, `categoryId`, `priorityId`, `componentIds` (plusieurs), `deliveryId` (livraison ciblée), `startDate`/`endDate` (sinon ils suivent la livraison), des **lignes d'avancement** (`parts` : un texte, une personne facultative, un pourcentage, terminée ou non), les **assignés** qui en découlent (`assignees`, une entrée par personne), un **ticket parent** (`parentId` : c'est alors un sous-ticket) et des **dépendances** vers d'autres tickets du projet (`links` : `targetId` + `reason`). `statusChangedAt` date le dernier changement de colonne (indicateur d'inactivité) ; `deliveryAddedAt` date le rattachement à la livraison actuelle (`null` sans livraison : burn-down des tickets ajoutés en cours de sprint).

**Description en Markdown** (GitHub Flavored Markdown : titres, listes, listes de tâches, tableaux, code) avec formules KaTeX (`$…$`, `$$…$$`) et diagrammes Mermaid (bloc ```` ```mermaid ````).

**Mentions** dans `description` et les commentaires : `@[Alice Martin](user:12)` pour une personne, `@[APP-12](ticket:34)` pour un ticket (l'interface les affiche en pastilles cliquables).

**Statuts** (colonnes du Kanban) :

| `status` | Colonne |
| --- | --- |
| `backlog` | Backlog |
| `todo` | À faire |
| `in_progress` | En cours |
| `blocked` | Bloqué |
| `review` | À tester |
| `done` | Terminé |

Un projet peut ajouter ses **propres colonnes** (jusqu’à 12) dans `settings.columns` de `PATCH /projects/{id}` : leur
`status` est de la forme `col-` suivi de 4 à 12 lettres minuscules ou chiffres (`col-recette`), avec `label`, `color` et
`hidden`. Ce statut s’emploie partout comme les autres (`status` d’un ticket, filtre `?status=`, `/move`). Une colonne
ajoutée ne se retire que vide, les six statuts de base ne se retirent jamais (on les masque), et une colonne ajoutée ne
compte à 100 % que si elle figure dans `settings.completeStatuses`. `settings.columns` du projet (`GET /projects/{id}`)
donne ses colonnes, dans l’ordre du Kanban, et leur nom.

**Parts et avancement.** Chaque assigné déclare *sa part* : `done` (terminée) et/ou `progress` (0–100), et peut avoir une **mission** facultative (`note`, texte libre) qui décrit ce qu'il doit faire sur ce ticket. L'avancement global d'un ticket est :

- `100` si `status = done` ;
- sinon la moyenne des parts des assignés (une part terminée compte pour 100) ;
- sinon (aucun assigné) la valeur manuelle `progress` du ticket.

**Règles automatiques** :
- Quand **toutes** les parts sont terminées, le ticket passe tout seul à `done` ; si une part est rouverte (ou si une personne est ajoutée) sur un ticket `done`, il repasse à `in_progress`.
- `completedAt` est renseigné quand le ticket passe à `done`, et vidé quand il en sort.
- Un **projet archivé** est en lecture seule (`409`), sauf pour le désarchiver.
- Seuls les **membres actifs du projet** peuvent être assignés.

**Ordre dans une colonne.** Chaque ticket a une `position` (tri croissant). Ne la modifiez jamais directement : utilisez `POST /tickets/{id}/move` avec `beforeId`.

---

## 4. Recettes

### Lire le tableau

```bash
# Tout le projet en une requête (projet, membres, catégories, livraisons, tickets, vos permissions)
curl -s $FASTBOARD/api/projects/1 -H "Authorization: Bearer $TOKEN"

# Tickets filtrés et paginés (plus léger sur un gros projet)
curl -s "$FASTBOARD/api/projects/1/tickets?status=in_progress,blocked&assigneeId=me&limit=50" -H "Authorization: Bearer $TOKEN"
curl -s "$FASTBOARD/api/projects/1/tickets?key=APP-12" -H "Authorization: Bearer $TOKEN"
curl -s "$FASTBOARD/api/projects/1/tickets?q=paiement&deliveryId=none" -H "Authorization: Bearer $TOKEN"

# Un ticket, son historique, ses commentaires
curl -s $FASTBOARD/api/tickets/12          -H "Authorization: Bearer $TOKEN"
curl -s $FASTBOARD/api/tickets/12/history  -H "Authorization: Bearer $TOKEN"
curl -s $FASTBOARD/api/tickets/12/comments -H "Authorization: Bearer $TOKEN"
```

Filtres de `GET /projects/{id}/tickets` : `status` (liste séparée par des virgules), `categoryId`, `priorityId`, `componentId`, `deliveryId` (id ou `none`), `assigneeId` (id, `me` ou `none`), `key`, `q`, `updatedSince` (ISO 8601), `limit` (≤ 500), `offset`. La réponse contient `total` (avant pagination).

### Créer un ticket

```bash
curl -s -X POST $FASTBOARD/api/projects/1/tickets \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "title": "Corriger le calcul de TVA", "description": "Arrondi faux sur les remises.",
        "status": "todo", "categoryId": 2, "priorityId": 2, "componentIds": [5], "deliveryId": 4, "assigneeIds": [3], "endDate": "2026-11-20" }'
```

Les identifiants de priorités et de composants sont dans `GET /projects/{id}` (`priorities`, `components`).

### Déplacer un ticket (action du Kanban)

```bash
# Passer APP-12 (id 12) en « En cours », en fin de colonne
curl -s -X POST $FASTBOARD/api/tickets/12/move -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "status": "in_progress", "beforeId": null }'

# … ou juste avant le ticket 40 de la colonne cible
curl -s -X POST $FASTBOARD/api/tickets/12/move -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "status": "in_progress", "beforeId": 40 }'
```

### Modifier un ticket

Seuls les champs envoyés changent :

```bash
curl -s -X PATCH $FASTBOARD/api/tickets/12 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "startDate": "2026-11-03", "endDate": "2026-11-12", "deliveryId": 4, "assigneeIds": [3, 5] }'
```

`assigneeIds` **remplace** la liste des personnes : une personne ajoutée reçoit une ligne ; une personne retirée perd ses lignes vides, celles qui ont un texte restent sans personne. Passer `categoryId`, `deliveryId`, `startDate` ou `endDate` à `null` les vide.

### Déplacer un ticket vers un autre projet

```bash
curl -s -X POST $FASTBOARD/api/tickets/12/transfer -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "projectId": 3, "status": "todo" }'
```

Il faut `ticket.edit` dans le projet d'origine et `ticket.create` dans le projet cible. Le ticket reçoit une nouvelle clé (réponse `key`) ; catégorie, priorité, composants et livraison sont repris s'ils existent sous le même nom.

### Suivre un ticket et lire ses notifications

```bash
curl -s -X POST $FASTBOARD/api/tickets/12/watch -H "Authorization: Bearer $TOKEN"        # DELETE pour ne plus suivre
curl -s "$FASTBOARD/api/me/notifications?unread=true" -H "Authorization: Bearer $TOKEN"
curl -s -X POST $FASTBOARD/api/me/notifications/read -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{}'
# Par catégorie (mention, assigned, comment, change) ; effacer les lues, ou toutes
curl -s "$FASTBOARD/api/me/notifications?category=mention" -H "Authorization: Bearer $TOKEN"
curl -s -X DELETE "$FASTBOARD/api/me/notifications?read=true" -H "Authorization: Bearer $TOKEN"
```

Chaque réponse donne `counts` : par catégorie, le nombre de notifications et de non lues. `DELETE /me/notifications/{id}`
efface une notification ; `DELETE /me/notifications` les efface toutes (ou celles de `category`, ou seulement les lues).

Le créateur, les assignés, les commentateurs et les personnes mentionnées suivent automatiquement un ticket ; une mention `@[Nom](user:12)` notifie la personne.

Ce qui est notifié dépend du **niveau** choisi par chaque personne pour chaque projet (`GET /me/notification-settings` liste les projets visibles et leur niveau) :

```bash
curl -s $FASTBOARD/api/me/notification-settings -H "Authorization: Bearer $TOKEN"
curl -s -X PUT $FASTBOARD/api/me/notification-settings/3 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "level": "mentions" }'
```

| `level` | Notifié |
| --- | --- |
| `all` | toute l'activité des tickets du projet, suivis ou non, assignations et mentions |
| `participating` (par défaut) | changements des tickets suivis, assignations et mentions |
| `mentions` | mentions `@` et assignations |
| `none` | rien, mentions comprises |

Les mentions dans la documentation ne dépendent pas d'un projet : elles sont toujours notifiées. Les tickets que vous créez ou commentez avec un jeton d'API ne s'ajoutent pas à vos tickets suivis (un agent qui travaille pour vous ne remplit pas vos notifications) ; les personnes assignées ou mentionnées les suivent comme d'habitude.

### Lignes d'avancement

```bash
# Ajouter (texte, personne ou les deux), terminer, régler, confier, réordonner (position = rang, 0 = première), supprimer
curl -s -X POST $FASTBOARD/api/tickets/12/parts -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "note": "Écrire les tests", "userId": 3 }'
curl -s -X PATCH $FASTBOARD/api/parts/7 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{ "progress": 50 }'
# 100 % et « terminée », c'est tout un : ceci revient à { "progress": 100 }
curl -s -X PATCH $FASTBOARD/api/parts/7 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{ "done": true }'
curl -s -X DELETE $FASTBOARD/api/parts/7 -H "Authorization: Bearer $TOKEN"
```

Chaque appel retourne le ticket à jour. La progression du ticket est la moyenne de ses lignes ; quand toutes sont terminées, il passe à `done`. Modifier le texte, l'avancement ou la fin de ses propres lignes demande `ticket.update_own_part` ; le reste demande `ticket.edit`.

**Rappel d'avancement.** Avec `settings.progressReminder` (et `settings.progressReminderDays`, 2 jours par défaut) dans `PATCH /projects/{id}`, les tickets `in_progress` d'une livraison en cours signalent dans l'interface les personnes qui n'ont pas mis à jour leur avancement depuis ce délai. Chaque ticket donne `progressUpdates` : pour chaque personne, la date de sa dernière mise à jour (pourcentage, état ou texte de sa ligne, ou commentaire). Un agent qui met à jour l'avancement pour quelqu'un le fait avec le jeton de cette personne, ou laisse un commentaire de progression.

### Documentation

À activer dans *Administration → Documentation* (sinon `409 docs_disabled`). Un espace contient des notes Markdown et des images, dans des dossiers. L'identifiant d'un fichier ne change pas quand on le renomme ou le déplace.

```bash
# Créer un espace, une note (dossiers créés au besoin), puis lire et remplacer son texte
curl -s -X POST $FASTBOARD/api/documentation/spaces -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{ "name": "Technique" }'
curl -s -X POST $FASTBOARD/api/documentation/spaces/1/nodes -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "path": "Guides/Installation", "content": "# Installer" }'
curl -s $FASTBOARD/api/documentation/nodes/5 -H "Authorization: Bearer $TOKEN"
curl -s -X PUT $FASTBOARD/api/documentation/nodes/5/content -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{ "content": "# Installer\n\nÉtape 1" }'
# Renommer ou déplacer, historique, restauration
curl -s -X PATCH $FASTBOARD/api/documentation/nodes/5 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{ "path": "Guides/Déploiement" }'
curl -s $FASTBOARD/api/documentation/nodes/5/versions -H "Authorization: Bearer $TOKEN"
curl -s -X POST $FASTBOARD/api/documentation/versions/12/restore -H "Authorization: Bearer $TOKEN"
# Étiqueter la version actuelle (ou une ancienne : "versionId"), la lire, en faire une note à écrire
curl -s -X POST $FASTBOARD/api/documentation/nodes/5/tags -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{ "name": "v1.0" }'
curl -s $FASTBOARD/api/documentation/versions/12 -H "Authorization: Bearer $TOKEN"
curl -s -X POST $FASTBOARD/api/documentation/versions/12/fork -H "Authorization: Bearer $TOKEN"
# Export, puis réimport en deux temps : analyse, puis décisions
curl -s $FASTBOARD/api/documentation/spaces/1/export -H "Authorization: Bearer $TOKEN" -o espace.zip
curl -s -X POST $FASTBOARD/api/documentation/spaces/1/import -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/zip" --data-binary @espace.zip
curl -s -X POST $FASTBOARD/api/documentation/spaces/1/import/$IMPORT/apply -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "decisions": [{ "path": "Guides/Installation.md", "action": "auto" }] }'
# Un fichier seul (ou un dossier, en ZIP), et son réimport : le corps est le fichier, comparé à ce fichier-ci
curl -s $FASTBOARD/api/documentation/nodes/5/export -H "Authorization: Bearer $TOKEN" -o Installation.md
curl -s -X POST $FASTBOARD/api/documentation/nodes/5/import -H "Authorization: Bearer $TOKEN" -H "Content-Type: text/markdown" --data-binary @Installation.md
# Ce que la note cite et ce qui la cite
curl -s $FASTBOARD/api/documentation/nodes/5/links -H "Authorization: Bearer $TOKEN"
# Commenter un passage (texte sans sa syntaxe Markdown), répondre, résoudre
curl -s -X POST $FASTBOARD/api/documentation/nodes/5/comments -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "quote": "Étape 1", "before": "Installer", "after": "", "body": "À revoir @[Léa](user:12)" }'
curl -s -X POST $FASTBOARD/api/documentation/nodes/5/comments -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{ "parentId": 3, "body": "Fait" }'
curl -s -X PATCH $FASTBOARD/api/documentation/comments/3 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{ "resolved": true }'
```

**Apparence.** `PATCH /me` enregistre aussi l’apparence du compte (`appearance`) : thèmes personnalisés (`colors` : couleurs `#RRGGBB` réglées une à une, comme `background`, `text`, `mdH1`, `mdLink` ou `mdCodeBg` ; `fonts` : polices propres au thème), polices (`doc` et `docSize` pour le texte des notes) et largeur du texte des notes (`reading` : `screen`, `column` ou `full`). `GET /themes/shared` liste les thèmes partagés du site ; `POST /themes/shared` en publie un (`{ theme }`), `DELETE /themes/shared/{id}` le retire (son auteur, ou `settings.manage`). Si l’assistant IA est activé, depuis une session de l’interface (pas avec un jeton), `POST /ai/theme` avec `{ "description": "sombre, tons forêt" }` propose un thème (`{ theme }`, rien n’est enregistré) ; avec `theme` en plus, il retouche ce thème selon la demande.

**Modèles de notes.** Chaque espace a ses modèles, à part de l'arbre : `GET /documentation/spaces/{id}` les donne dans `templates` (l'arbre reste dans `nodes`). Un modèle se crée comme une note, avec `kind: "template"` et un nom sans dossier (ses noms ne gênent pas ceux des notes), puis se lit, s'écrit, se renomme et se supprime comme elle. Pour créer une note d'après un modèle, passez son identifiant dans `fromId` à la place de `content` : `{{title}}` (ou `{{titre}}`) devient le titre de la note, `{{date}}` et `{{time}}` (ou `{{heure}}`) la date et l'heure du serveur, `{{author}}` (ou `{{auteur}}`) votre nom ; un format se donne à la manière de Moment.js, comme `{{date:DD/MM/YYYY}}` ou `{{date:dddd D MMMM}}`. Les variables inconnues restent telles quelles. Avec `kind: "template"` et `fromId` d'une note, le modèle en reprend le texte. Les modèles ne sont ni dans l'export ZIP de l'espace, ni dans la recherche, ni sur son site web.

```bash
curl -s -X POST $FASTBOARD/api/documentation/spaces/1/nodes -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "path": "Compte rendu", "kind": "template", "content": "# {{title}}\n\nLe {{date:DD/MM/YYYY}}, par {{author}}" }'
curl -s -X POST $FASTBOARD/api/documentation/spaces/1/nodes -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "path": "Réunions/Point du lundi", "fromId": 42 }'
```

Le ZIP reproduit exactement l'arbre de l'espace, dossiers vides compris, sans fichier ajouté. Le texte exporté reste 90 jours sur le serveur, pour vos 20 derniers exports d'un espace : il sert de version d'origine à la fusion. Sans lui (autre serveur, archive trop ancienne), les fichiers modifiés des deux côtés sont présentés en conflit.

Chaque fichier ou dossier porte une note libre (`memo`), écrite avec `PUT /documentation/nodes/{id}/memo`. `GET /documentation/nodes/{id}/info` donne sa taille (contenu compris pour un dossier), ses dates et, pour une note, ses mots et caractères. Chacun a ses favoris : `PUT` ou `DELETE /documentation/nodes/{id}/bookmark`, liste avec `GET /documentation/bookmarks`. Un espace peut accepter la syntaxe d'Obsidian (`obsidian`, vrai par défaut) et devenir un site web en lecture seule : `PUT /documentation/spaces/{id}/site` avec `visibility` (`members`, `people` avec `people`, ou `public`). Le site se lit à l'adresse `/wiki/{slug}`, et son contenu par `GET /wiki/{slug}` et `GET /wiki/{slug}/pages/{id}` de l'API, avec une recherche dans les titres et le texte des pages (`GET /wiki/{slug}/search?q=`) : sans compte s'il est public.

**Fichiers déposés sur le serveur.** `POST /documentation/spaces/{id}/rescan` (propriétaire) relit le dossier de l'espace (`docs/<id>/`) : notes `.md`, images et dossiers ajoutés à la main y entrent, les fichiers modifiés hors de FastBoard sont relus (une version `import` garde le texte précédent) et ceux qui ont disparu passent à la corbeille. La réponse donne le bilan (`result`) et le nouvel arbre.

**Images d'une note.** `POST /documentation/spaces/{id}/images?folder=<dossier de la note>` (le corps est l'image, son nom dans l'en-tête `X-File-Name`) la range dans un sous-dossier à côté de la note : `imageFolder` de l'espace (réglé à la création ou par `PATCH /documentation/spaces/{id}`, `null` ou vide pour s'en remettre au site), sinon celui de *Administration → Documentation* (`defaultImageFolder` de l'espace ; `PUT /admin/documentation` avec `imageFolder`, `Pictures` par défaut). Le chemin retourné (`node.path`) se cite dans la note avec `![](…)` ou `![[…]]`. Changer de dossier ne déplace pas les images déjà rangées.

**Images intégrées en base64.** Une note qui contient des images en adresse `data:image/…;base64,…` (export Markdown de Google Docs ou de Word : `![][image1]` dans le texte et `[image1]: <data:image/png;base64,…>` à la fin) se range avec `POST /documentation/nodes/{id}/extract-images` (éditeur) : chaque image PNG, JPEG, WebP ou GIF devient un fichier du dossier des images, à côté de la note (nommé d'après sa légende, sinon « Titre de la note 1.png »…), la note la montre par son chemin et perd les définitions devenues inutiles. La réponse donne les images créées (`images`), celles laissées dans le texte (`kept` : SVG, illisibles ou de plus de 10 Mo) et les versions de la note avant et après (`before`, `after`, pour revenir en arrière). L'import d'un fichier Markdown (`…/import`) fait de même. L'assistant IA lit ces images abrégées (« ⟦45 Ko, image abrégée⟧ ») et, avec « Autoriser les modifications », les range avec son outil `extract_doc_images` avant de remanier la note ; son outil `create_doc_image` crée une image à côté d'une note (schéma qu'il écrit en SVG, dessiné par le panneau, ou copie d'une image lisible) et rend le lien à insérer.

**Pièces jointes d'une note.** `POST /documentation/spaces/{id}/attachments?folder=<dossier de la note>` (le corps est le fichier, son nom avec son extension dans `X-File-Name`, 50 Mo au plus) range un PDF, un document, un tableur, une archive, un son, une vidéo… dans le sous-dossier des pièces jointes : `attachmentFolder` de l'espace, sinon celui du site (`defaultAttachmentFolder`, `Attachments` par défaut ; `PUT /admin/documentation` avec `attachmentFolder`). Le nœud créé est de type `file` ; la note le cite par un lien, `[rapport.pdf](Attachments/rapport.pdf)` ou `[[rapport.pdf]]`. `GET /documentation/nodes/{id}/raw` le télécharge (`?inline=1` ouvre un PDF dans le navigateur). Les images passent par `…/images`. Pour joindre un PDF « optimisé », convertissez ses pages en images et envoyez-les par `…/images`, puis citez-les avec `![](…)`.

`POST /documentation/spaces/{id}/import` accepte aussi un fichier seul (`.md` ou image), nommé par l'en-tête `X-File-Name` : il devient une nouvelle note, ou la mise à jour de celle qui porte son nom. Avant d'appliquer, `GET …/import/{importId}/compare?path=…` donne le texte du serveur, celui de l'import et leur origine commune (`base`, ou `null`) ; le texte final retenu s'envoie dans `content`, avec l'action `auto`. De même, `POST /documentation/versions/{id}/restore` accepte un `content` pour ne reprendre qu'une partie d'une version.

Rôles : `reader` lit, `editor` écrit, `owner` gère aussi les membres et l'espace. Un texte envoyé par l'API apparaît en direct chez les personnes qui éditent la note. Pour citer un fichier dans un ticket ou une note : `@[Titre](doc:5)` ; des lignes précises : `@[Titre](doc:5#L12-18)` (plusieurs passages : `#L3-5,9`), et le lien ouvre la note sur ces lignes, surlignées (adresse directe : `/documentation/f/5?lines=12-18`). Un projet se cite avec `@[Nom](project:3)`. Recherche sémantique de l'assistant IA (si l'administrateur l'a mise en service) : `PATCH /documentation/spaces/{id}` avec `{ "rag": true }` indexe les notes de l'espace (propriétaire) ; de même `PATCH /boards/spaces/{id}` pour un espace de tableaux et `PATCH /projects/{id}` pour les tickets d'un projet (désactivé par défaut ; `false` retire aussitôt le contenu de l'index). Les réglages du modèle d'embeddings sont dans `GET|PUT /admin/rag` (`POST /admin/rag/test` pour l'essayer, `POST /admin/rag/reindex` pour indexer tout de suite). Une image se remplace sur place par `PUT /documentation/nodes/{id}/raw` (corps : la nouvelle image) : elle garde son nom, les notes qui la montrent affichent la nouvelle, et l'ancienne reste 15 jours dans la corbeille. Pour citer un tableau blanc : `@[Titre](board:7)` ; seul sur sa ligne, il s'affiche en carte (son nom et son aperçu), et `board:7#image`, `board:7#embed` ou `board:7#link` demandent son image seule, une vue intégrée où l'on se déplace et où l'on zoome, ou un simple lien. Les personnes mentionnées qui ont accès à l'espace sont notifiées. L'historique et la corbeille sont gardés 15 jours.

**Déplacer vers un autre espace.** `POST /documentation/nodes/move` avec `{ "nodeIds": [5, 8], "spaceId": 3, "folder": "Archives/2026" }` envoie des éléments d'un même espace dans un autre (à sa racine si `folder` est vide ; le dossier est créé au besoin). Il faut être éditeur des deux espaces. Un dossier emporte son contenu, un nom déjà pris à l'arrivée devient « Nom (2) », un modèle reste parmi les modèles. Chaque élément garde son identifiant, donc son historique, ses commentaires, ses étiquettes et les favoris ; la réponse donne les éléments déplacés (`nodes`). Ceux qui avaient la note ouverte reçoivent `doc.closed` avec la raison `moved` et `spaceId`. Un élément déplacé quitte aussitôt l'index du RAG de l'ancien espace, puis est réindexé dans le nouveau s'il y est activé. Les liens `[[…]]` de l'ancien espace vers lui ne le trouvent plus (ils cherchent dans leur espace) ; les mentions `@[…](doc:5)` le suivent.

**Lien vers un endroit d'une note.** L'adresse `/documentation/{espace}?file={id}#ancre` (ou `/documentation/f/{id}#ancre`) ouvre la note à un endroit : `#etape-2` (titre, à la façon de GitHub : minuscules sans accents, tirets ; `#installation-1` pour le deuxième « Installation », ou l'identifiant `{#id}` du titre), `#etape-2+12` (12 lignes du source plus bas, décimales permises), `#L57` (ligne 57). L'interface tient cette ancre à jour pendant la lecture.

`GET /documentation/search?q=…&limit=…` cherche les notes des espaces accessibles par leur chemin (jusqu'à 60 ; sans `q`, les plus récentes).

Icône et couleur d'un dossier (éditeur) : `PUT /documentation/nodes/{id}/style` avec `{ "icon": "pi pi-book", "color": "#10b981" }` ; `null` rend celle par défaut, un champ absent reste inchangé. Les icônes permises sont des classes PrimeIcons (liste dans la documentation OpenAPI) ; `icon` et `color` figurent dans chaque nœud de l'arbre.

Étiquettes de versions : `POST /documentation/nodes/{id}/tags` avec `{ "name": "v1.0" }` donne un nom à la version actuelle de la note (`versionId` pour une ancienne version ; même contenu que la dernière version : elle est reprise) ; `PUT /documentation/versions/{id}/tag` renomme l'étiquette, ou la retire avec `{ "name": null }`. Le nom est unique pour la note (sans tenir compte de la casse : `409` sinon), et une version étiquetée n'est jamais purgée de l'historique. Ses images sont figées à l'étiquetage (celles de l'espace aujourd'hui pour l'état actuel, celles d'alors pour une ancienne version) : `GET /documentation/versions/{id}` les donne dans `files` (`path`, et `url` : `GET /documentation/version-files/{id}`), même remplacées ou supprimées depuis. Copier (`fork`) ou restaurer la version remet dans l'espace celles qui ont disparu (à leur place) ou changé (à côté, « schema (v1.0).png »), et réécrit les liens du texte. Retirer l'étiquette rend ces copies. `GET /documentation/nodes/{id}/versions` donne `tag` et `taggedAt` de chaque version, `GET /documentation/versions/{id}` son contenu (`content`, `version`, `node`). Une ancienne version ne s'écrit pas : `POST /documentation/versions/{id}/fork` la copie dans une nouvelle note à côté de l'originale (`Titre (v1.0).md`), et `POST …/restore` la remet dans la note. Tout cela demande le rôle d'éditeur, sauf la lecture. Une version étiquetée se cite avec `@[Titre · v1.0](doc:5#v:12)` (`12` : l'identifiant de la version) : le lien ouvre la note sur cette version, en lecture seule (adresse directe : `/documentation/f/5?version=12`). `GET /documentation/tags?q=` cherche les étiquettes des espaces accessibles (`kind`, `id` de la note, `versionId`, `tag`, `title`, `spaceName`). Tous les membres peuvent commenter, lecteurs compris : `quote` retrouve le passage par son texte, `before` et `after` le départagent s'il figure plusieurs fois.

### Tableaux blancs

Comme la documentation : des espaces (`GET /boards/spaces`, `POST /boards/spaces`) avec les mêmes rôles, qui rangent des tableaux en dossiers (`GET /boards/spaces/{id}` donne l'arbre). Un tableau se crée avec `POST /boards/spaces/{id}/nodes` (`path`, `kind: "board"` ou `"folder"`, et éventuellement ses `elements` de départ), se lit avec `GET /boards/nodes/{id}` et s'écrit en entier avec `PUT /boards/nodes/{id}/elements` : les personnes qui l'ont ouvert voient le changement aussitôt. `GET /boards/nodes/{id}/preview` en donne une image SVG (`width`, `theme=dark` pour le thème sombre ; `x`, `y`, `w`, `h` pour une zone seulement, dans les coordonnées du tableau, dessinée à la largeur `width`), et `GET /boards/search?q=` cherche dans les noms et les textes. `GET /boards/nodes/{id}/links` donne ses rétroliens (notes et tickets qui le mentionnent, tableaux qui le montrent dans un Fast Element) et ce que montrent ses Fast Elements ; `GET /documentation/nodes/{id}/links` liste de même les tableaux (`boards`) d'une note. `GET /tickets/{id}/links` fait de même pour un ticket : notes et tickets qui le mentionnent, tableaux qui le montrent, et ce que mentionnent sa description et ses commentaires. Dans les rétroliens, une note porte `lines` (les numéros des lignes qui citent, hors blocs de code, à ouvrir avec `?lines=`) et un tableau `elements` (les `id` des Fast Elements qui montrent l'objet, à ouvrir avec `?elements=`) : l'interface ouvre ainsi à l'endroit qui cite.

Un élément a un `id` (court, unique dans le tableau), un `type`, un ordre d'empilement `z` et, sauf pour un lien, une position et une taille `x`, `y`, `w`, `h` en pixels :

```json
[
  { "id": "a", "type": "shape", "z": 1, "x": 0, "y": 0, "w": 160, "h": 80, "shape": "rounded", "text": "Client", "color": "blue", "fill": "solid", "size": "m" },
  { "id": "b", "type": "shape", "z": 2, "x": 300, "y": 0, "w": 160, "h": 80, "shape": "cylinder", "text": "Base", "color": "default", "fill": "solid", "size": "m" },
  { "id": "l", "type": "connector", "z": 3, "from": { "id": "a", "side": null, "x": 0, "y": 0 }, "to": { "id": "b", "side": null, "x": 0, "y": 0 }, "label": "lit", "route": "elbow", "dashed": false, "arrowStart": false, "arrowEnd": true, "color": "default" }
]
```

Pour ajouter, remplacer ou retirer quelques éléments sans réécrire tout le tableau : `PATCH /boards/nodes/{id}/elements` avec `upsert` (éléments, remplacés s'ils ont le même `id`) et `remove` (identifiants ; les liens accrochés partent avec eux). Ce que d'autres dessinent en même temps est gardé.

Les types : `shape` (formes `rect`, `rounded`, `ellipse`, `diamond`, `parallelogram`, `hexagon`, `cylinder`, `triangle`), `text`, `sticky` (post-it, avec `votes`), `frame` (section titrée), `mind` (nœud de carte mentale, `parent`), `path` (trait à main levée), `fast` (objet de FastBoard : `ref: { kind: "ticket" | "note" | "folder" | "space" | "board", id }`), `table` (`rows`, la première ligne étant l'en-tête), `chart` (`chart`: `bar`, `line`, `pie`, `doughnut`, `radar`, données dans `rows` ou dans le tableau `source`) et `connector`. Couleurs : `default`, `gray`, `red`, `orange`, `yellow`, `green`, `blue`, `purple`, `pink`. Un élément illisible est ignoré. Pour citer un tableau dans un ticket ou une note : `@[Titre](board:7)` ; des éléments précis : `@[Titre](board:7#el:a1b2c3,d4e5f6)` (leurs `id`), et le lien ouvre le tableau sur eux, sélectionnés et cadrés (adresse directe : `/tableaux/t/7?elements=a1b2c3,d4e5f6`).

Mise en forme du texte : une forme, un texte, un post-it ou un nœud de carte mentale peut porter `format`, qui s'applique à tout son texte : `bold`, `italic`, `underline`, `strike` (`true`), `color` (une couleur de la palette, qui suit le thème, ou `#rrggbb`), `size` (en pixels, de 6 à 200, à la place de `size` S à XL), `font` (`sans`, `serif`, `mono`, `hand`) et `align` (`left`, `center`, `right` ; un élément `text` garde son propre `align`). Exemple : `"format": { "bold": true, "color": "red", "size": 24 }`. Un réglage illisible est ignoré.

Groupes : un élément (lien compris) peut porter `group`, un identifiant libre d'au plus 40 caractères ; les éléments qui partagent le même `group` forment un groupe, que l'interface sélectionne, déplace, copie et aligne d'un bloc (un groupe d'un seul élément ne compte pas). Pour dégrouper, renvoyez les éléments sans `group`. Les nœuds de carte mentale (`mind`) ne se groupent pas : le champ y est ignoré.

Historique : chaque enregistrement d'un tableau note une version (les enregistrements rapprochés d'une même personne se regroupent ; 300 versions gardées par tableau). `GET /boards/nodes/{id}/versions` les liste de la plus ancienne à la plus récente (`id`, `createdAt`, `userId`, `kind` : `edit` ou `restore`, `elementCount`, `tag` et `taggedAt` pour une version étiquetée), avec `currentVersionId`, la version qui est l'état actuel. `GET /boards/nodes/{id}/versions/{versionId}` donne ses `elements`. `POST …/versions/{versionId}/restore` remet le tableau dans cet état (l'état d'avant reste dans l'historique) et `POST …/versions/{versionId}/fork` (`{ "name": "…" }`, facultatif) en fait un nouveau tableau à côté de l'original ; les deux demandent le rôle d'éditeur de l'espace. Étiquettes : `POST /boards/nodes/{id}/tags` avec `{ "name": "v2" }` (et `versionId` pour une ancienne version) nomme une version, `PUT /boards/nodes/{id}/versions/{versionId}/tag` la renomme ou la retire (`{ "name": null }`) ; le nom est unique pour le tableau (`409` sinon). Une version étiquetée ne compte pas dans les 300 versions gardées et n'est jamais effacée ; ses images et ses icônes ajoutées sont figées : supprimées ensuite, elles restent lisibles (`/board-assets/{key}`, `/board-icons/{id}`, aperçu de la version), et une restauration ou une copie remet les images dans l'espace sous la même clé ; la modification suivante ne la complète pas, elle crée sa propre version. Une version étiquetée peut aussi garder une image du tableau tel qu'il est dessiné, au cas où une version future de FastBoard le dessinerait autrement : `PUT /boards/nodes/{id}/versions/{versionId}/image` (éditeur) avec le fichier en corps brut, SVG autonome (ressources en `data:` seulement, sans script, gestionnaire `on…`, `javascript:`, `<iframe>`, `<object>`, `@import` ni entité) ou WebP, 64 Mo au plus ; elle remplace la précédente et la réponse donne la version (`{ version }`). Le champ `image` des versions vaut alors `{ size, format }` (`svg` ou `webp`), sinon `null`. `GET …/image` la rend (`?download` pour la télécharger, nommée « Tableau · v2.svg »), `DELETE …/image` la retire en gardant l'étiquette, et retirer l'étiquette l'emporte. Elle se cite avec `@[Architecture · v2](board:7#v:49)` : le lien ouvre le tableau en mode Historique sur cette version (adresse directe : `/tableaux/t/7?version=49`), et l'aperçu la dessine (`GET /boards/nodes/{id}/preview?version=49`). `GET /boards/tags?q=` cherche les étiquettes des espaces accessibles.

Liens, réglages facultatifs : `from.t` / `to.t` placent l'accroche le long du côté choisi (`side`), de 0 (haut ou gauche) à 1 ; `waypoints` (`[{ "x": 300, "y": 120 }]`) fait passer le lien par des points (un lien coudé y tourne à angle droit) ; `jump` (`arc`, `gap`, `sharp`) dessine un saut là où il croise un lien placé dessous (`z` plus petit) ; `animation` (`flow` : tirets qui défilent, `dots` : points qui circulent, `pulse`, `comet`) l'anime, avec `animationReverse: true` pour aller de l'arrivée vers le départ, `animationSpeed` (`slow`, `fast`) et `animationColor` (une couleur du tableau). `weight` règle l'épaisseur du trait et des pointes (`s`, `m` par défaut, `l`, `xl`, ou `block` : grosse flèche pleine et cerclée, double avec `arrowStart` et `arrowEnd`).

Maquettes (wireframes) : un élément `mockup` dessine un composant d'interface, choisi par `kind` : `browser`, `mobile`, `navbar`, `tabs`, `breadcrumb`, `heading`, `paragraph`, `link`, `button`, `input`, `search`, `select`, `checkbox`, `radio`, `toggle`, `slider`, `progress`, `rating`, `badge`, `alert`, `avatar`, `image`, `video`, `list`, `card`, `modal`, `pagination`, `divider`. `text` porte son contenu (une entrée par ligne pour `navbar`, `tabs`, `breadcrumb`, `list`, `card` et `modal`, dont une dernière ligne `Annuler | Valider` donne les boutons ; le nombre de pages pour `pagination`), `value` sa valeur de 0 à 100 (pourcentage d'un `slider` ou d'une `progress`, onglet ou page choisis en partant de 1, étoiles d'un `rating`), `checked` l'état d'une case, d'un bouton radio ou d'un interrupteur, `variant` le style d'un `button` ou d'un `badge` (`primary`, `secondary`, `outline`, `ghost`), `size` la taille du texte (`s`, `m`, `l`, `xl`) et `color` la couleur d'accent. Exemple : `{ "id": "ok", "type": "mockup", "z": 4, "x": 0, "y": 0, "w": 128, "h": 40, "kind": "button", "text": "Valider", "color": "blue", "variant": "primary", "checked": false, "value": 0, "size": "m" }`.

Icônes et images : un élément `icon` (`icon: "lucide:camera"` pour la bibliothèque intégrée, plus de 2 000 icônes Lucide ; `icon: "custom:12"` pour une icône ajoutée par un administrateur, voir `GET /boards/icons`), avec `color`, l'épaisseur `stroke` et, pour une icône intégrée, `fill` (`tint` : teintée, `solid` : pleine ; absent : au trait) ; un élément `image` (`asset` : clé d'un fichier de l'espace). L'aperçu d'un tableau (`GET /boards/nodes/{id}/preview`, celui d'un tableau cité dans une note) intègre ces images et les icônes ajoutées, jusqu'à 3 Mo par image et 8 Mo au total ; au-delà, l'image garde seulement sa place. L'interface convertit en WebP (qualité 80 %) les images PNG et JPEG qu'on y envoie ; un fichier envoyé par l'API est gardé tel quel. Les images et SVG d'un espace s'envoient avec `POST /boards/spaces/{id}/assets` (le corps est le fichier, son nom dans l'en-tête `X-File-Name`), se listent avec `GET /boards/spaces/{id}/assets` et se lisent sans compte à `/board-assets/{key}`.

Modèles : un nœud `kind: "template"` (un nom sans dossier) se crée comme un tableau, avec ses `elements`, et se lit et s'écrit de même. Une copie posée sur un tableau garde sur chacun de ses éléments un lien `tpl: { id, inst, key, v }` (le modèle, la copie, l'élément d'origine, la version copiée, c'est-à-dire le `updatedAt` du modèle) : l'interface compare la copie au modèle et propose de la remettre à jour. Chaque lecture d'un modèle (`GET /boards/nodes/{id}`) note le contenu remis sous sa version : `GET /boards/nodes/{id}/template-base?v=<tpl.v>` le rend (`{ elements, exact }`), ce qui permet de comparer à trois (modèle d'alors, modèle actuel, copie) et d'appliquer à une copie retouchée les seuls changements du modèle. Si la version n'a pas été notée (copie posée avant la 2.62.0), la réponse vient de l'historique du modèle, avec `exact: false` ; une version inconnue répond 404, un tableau qui n'est pas un modèle 400.

Déplacer vers un autre espace : `POST /boards/nodes/move` avec `{ "nodeIds": [7], "spaceId": 2, "folder": "" }`, comme pour la documentation (éditeur des deux espaces ; un dossier emporte son contenu). Le tableau garde son identifiant, son historique, ses étiquettes et son lien de partage. Les images de l'ancien espace qu'il affiche sont copiées dans le nouveau (nouvelle `asset`), et le lien `tpl` vers un modèle resté dans l'ancien espace est retiré ; ceux qui l'avaient ouvert reçoivent `board.closed` avec la raison `moved`.

Partager un tableau au-delà des membres de son espace (propriétaire de l'espace) : `PUT /boards/nodes/{id}/share` avec `audience` (`users` : toute personne connectée ; `people` : les personnes de `people` ; `public` : tout le monde, même sans compte), `role` (`reader` ou `editor`) et un `password` facultatif (absent : inchangé ; `null` : retiré). La réponse donne le `slug` de l'adresse `/t/{slug}` ; `GET` lit le partage et `DELETE` le retire (ceux qui sont entrés par l'adresse sortent aussitôt). Côté visiteur, `GET /board-shares/{slug}` décrit le tableau partagé ; s'il est protégé (`401`, code `board_password`), `POST /board-shares/{slug}/unlock` avec le `password` rend un jeton valable 7 jours, à renvoyer dans l'en-tête `X-Board-Share`. `GET /board-shares/{slug}/preview` en donne l'image.

### Tests (procédures, campagnes, exécutions)

Le module Tests (activé d'office, il se coupe dans l'administration : `PUT /admin/tests` avec `{ "enabled": false }` ; ses routes répondent alors `409`, code `tests_disabled`) range des **procédures de test** dans des espaces, comme la documentation : `GET /tests/spaces`, `POST /tests/spaces` (permission `tests.create`), membres et groupes avec les rôles `reader`, `editor`, `owner`. `GET /tests/spaces/{id}` donne l'arbre (`nodes` : dossiers `folder`, procédures `procedure` et modèles `template`, avec leur `status`, leur `itemCount` et leur dernier passage `lastRun`). Une procédure se crée avec `POST /tests/spaces/{id}/nodes` (`path`, `kind`, et un contenu de départ `procedure` ou un modèle `templateId`), se lit avec `GET /tests/nodes/{id}` (`{ node, procedure, revision }`) et se cherche avec `GET /tests/search?q=`.

Une procédure est un document JSON :

```json
{
  "description": "Vérifier la connexion.", "prerequisites": "Compte de test `demo`.", "status": "draft", "priority": "high", "requirements": [12],
  "docRequirements": [{ "id": "dr1", "nodeId": 34, "versionId": 210, "zones": [{ "kind": "lines", "from": 10, "to": 15 }, { "kind": "heading", "level": 2, "title": "Connexion" }, { "kind": "element", "id": "EX-12" }] }],
  "attachments": [{ "id": "f1", "asset": "<clé>", "name": "jeu.csv", "mime": "application/octet-stream", "size": 1824 }],
  "chapters": [
    { "id": "ch1", "title": "Connexion", "intro": "", "steps": [
      { "id": "it1", "type": "item", "action": "Importer [jeu.csv](/api/test-assets/<clé>)", "expected": "Le tableau de bord s’ouvre", "notes": [],
        "media": [{ "id": "m1", "asset": "<clé>", "name": "ecran.png", "mime": "image/png", "width": 1280, "height": 720, "caption": "Le bouton",
                    "annotations": [{ "id": "a1", "type": "arrow", "x1": 0.1, "y1": 0.1, "x2": 0.4, "y2": 0.3, "color": "red" }] }],
        "expectedMedia": [] },
      { "id": "n1", "type": "note", "kind": "warning", "text": "Ne pas utiliser un vrai compte." }
    ] }
  ]
}
```

`status` : `draft`, `review`, `approved`, `obsolete` ; `priority` : `low`, `medium`, `high`, `critical` ; un encart (`note`) a le `kind` `info`, `tip`, `warning` ou `editor` (note de rédaction, absente de la lecture et des exécutions). `requirements` : les tickets que la procédure couvre (exigences). Les textes sont en Markdown, avec les mentions `@`. Les annotations ont des coordonnées de 0 à 1 dans l'image : `arrow` (`x1`, `y1`, `x2`, `y2`), `rect`, `ellipse`, `highlight`, `blur` (`x`, `y`, `w`, `h`), `badge` (numéro, `x`, `y`), `text` (`text`, `size` `s`, `m`, `l`), `pen` (`points` : x et y à la suite) ; couleurs `red`, `orange`, `yellow`, `green`, `blue`, `purple`, `black`, `white`. Les images, GIF et vidéos s'envoient avec `POST /tests/spaces/{id}/assets` (le corps est le fichier, nom dans `X-File-Name`) et se lisent à `/test-assets/{clé}` ; `media` montre celles de l'action, `expectedMedia` celles du résultat attendu.

**Pièces jointes.** `POST /tests/spaces/{id}/assets?kind=file` (éditeur) accepte tout fichier : il s'ajoute à `attachments` et se cite dans un texte par un lien `[jeu.csv](/api/test-assets/{clé})` (ce que `@` insère dans l'interface). Un PDF s'ouvre dans le navigateur, tout autre fichier se télécharge. L'export .zip les range dans `files/` et l'import récrit les liens vers leurs nouvelles clés.

**Exigences portées par un document.** `docRequirements` : une note de la documentation (`nodeId`) à une version étiquetée (`versionId`), entière (`zones` vide) ou par zones : lignes (`lines`, `from`, `to`), chapitre Markdown (`heading`, `title`, et `level` pour un niveau précis, `null` sinon ; le chapitre va jusqu'au titre suivant de même niveau ou plus haut) ou balise HTML (`element`, l'`id` de la balise). L'interface les écrit `spec:v1:l10-15,##Connexion,<EX-12>`. `versionId: null` suit la dernière version (`latest`) : seulement si l'espace l'autorise (`PATCH /tests/spaces/{id}` avec `{ "allowLatest": true }`, propriétaire ; non par défaut), sinon `400`. La note doit être lisible par la personne et la version étiquetée ; une exigence déjà posée reste valable si le réglage change. Les liens de la note (`GET /documentation/nodes/{id}/links`) montrent les procédures qui la couvrent (`covers: true`), et `GET /documentation/nodes/{id}/coverage` donne, pour chacune, son dernier passage et ses exigences sur la note (`versionId`, `tag`, `zones`) : c'est ce qu'affiche la vue couverture de la note. Le même `PATCH` règle `failureTickets` : `false` retire le bouton « Créer un ticket » des exécutions, et un résultat ne prend alors plus de nouveau ticket (`403`).

Pour modifier une procédure sans écraser ce que d'autres écrivent en même temps : `POST /tests/nodes/{id}/ops` avec une liste d'opérations, appliquées dans l'ordre et sans effet si leur cible a disparu (`meta`, `chapter.add`, `chapter.update`, `chapter.move`, `chapter.remove`, `step.add`, `step.update`, `step.move`, `step.remove`) :

```bash
curl -s -X POST $FASTBOARD/api/tests/nodes/2/ops -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "ops": [ { "op": "step.add", "chapterId": "ch1", "index": 1, "step": { "type": "item", "action": "Se déconnecter", "expected": "Retour à l’accueil" } },
                 { "op": "meta", "patch": { "status": "review" } } ] }'
```

`PUT /tests/nodes/{id}/procedure` remplace tout le document. Chaque changement est diffusé (`tests.ops`) et noté dans l'historique : `GET /tests/nodes/{id}/versions`, `…/versions/{versionId}/restore`, étiquettes avec `POST /tests/nodes/{id}/tags`. Commentaires en fil sur un item : `GET`/`POST /tests/nodes/{id}/comments` (`target` : l'`id` d'un item ou d'un chapitre, `meta` pour l'en-tête). Liens et rétroliens : `GET /tests/nodes/{id}/links` ; une procédure se cite avec `@[Connexion](test:2)`, un item précis avec `@[Connexion · 1.1](test:2#i:it1)`, et `GET /tickets/{id}/links` donne dans `backlinks.tests` les procédures qui couvrent le ticket (`covers: true`) avec leur dernier passage.

**Campagnes et exécutions.** `POST /tests/spaces/{id}/campaigns` crée une campagne (`name`, `version`, `deliveryId` pour la relier à une livraison d'un projet visible, `nodeIds` : les procédures à passer, `assigneeId` : le testeur) ; chaque procédure y devient une exécution, qui copie la procédure du moment. `GET /tests/campaigns/{id}` donne la campagne et ses exécutions, `GET /tests/runs/{id}` une exécution (`procedure` copiée, `results`), et le testeur assigné (même lecteur) ou un éditeur pose un résultat par item :

```bash
curl -s -X PUT $FASTBOARD/api/tests/runs/7/results/it1 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "status": "failed", "comment": "Erreur 500 après validation." }'
```

`status` : `untested`, `passed`, `failed`, `blocked`, `skipped` ; `ticketIds` relie les tickets ouverts pour l'anomalie. L'état de l'exécution (`todo`, `running`, `passed`, `failed`, `blocked`) et l'avancement de la campagne se calculent seuls. `GET /tests/deliveries/{id}/campaigns` liste les campagnes d'une livraison, `GET /tests/my-runs` vos exécutions à passer.

**Export et import.** `GET /tests/spaces/{id}/export` et `GET /tests/nodes/{id}/export` rendent une archive .zip : `fastboard-tests.json` (format `fastboard-tests`, version 1 : `space`, `nodes` avec le JSON de chaque procédure, `assets`, et pour un espace ses `campaigns` avec leurs résultats), les images dans `images/` et chaque procédure en Markdown dans `procedures/`. `POST /tests/spaces/{id}/import?folder=` (corps : l'archive) recrée dossiers, procédures et modèles avec leurs images, et `POST /tests/import?name=` en fait un nouvel espace. Les étiquettes d'espace marchent aussi pour les tests (`kind: "tests"`).

### Accueil et espaces favoris

```bash
# Tout l'accueil en un appel : récemment modifié, assigné, favoris, documents favoris, notifications importantes
curl -s "$FASTBOARD/api/me/home" -H "Authorization: Bearer $TOKEN"
# Mettre un espace (docs, boards) ou un projet (project) en favori, ou l'en retirer (DELETE)
curl -s -X PUT "$FASTBOARD/api/me/favorites/project/3" -H "Authorization: Bearer $TOKEN"
```

`assigned` donne les tickets ouverts dont une part de la personne n'est pas finie, par échéance : une bonne liste de
travail pour un agent qui agit au nom de quelqu'un.

**Disposition de l'accueil.** `layout` (dans `GET /me/home`) dit quels blocs la personne a choisis, dans l'ordre, avec
leur largeur (`third`, `half`, `twoThirds`, `full`), leur hauteur (`compact`, `normal`, `tall`), un titre et leurs
réglages : blocs d'origine (`favorites`, `assigned`, `notifications`, `recent`, `bookmarks`) et blocs de suivi
(`status`, `overdue`, `upcoming`, `project`, `deliveries`, `savedFilter`, `activity`). `PUT /me/home-layout` la
remplace (`{ "layout": null }` revient à celle par défaut) ; les autres onglets de la personne reçoivent
`homeLayout.changed`.

```bash
# Un accueil de suivi : mes tickets par statut, mes échéances à 14 jours et l'avancement du projet 3
curl -s -X PUT "$FASTBOARD/api/me/home-layout" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"layout":{"blocks":[{"id":"s","type":"status","size":"third"},{"id":"u","type":"upcoming","size":"third","options":{"days":14}},{"id":"p","type":"project","size":"third","options":{"projectId":3}}]}}'
```

**Mon tableau.** `GET /me/board` rassemble les tickets assignés à la personne (une ligne d'avancement à son nom) dans
tous ses projets non archivés, avec les listes de chaque projet (`categories`, `priorities`, `components`,
`deliveries`, chacune avec son `projectId`), ses personnes et, par projet, `permissions` et `memberIds` : un ticket se
modifie selon les droits de son projet. `GET /me/activity` donne l'activité qui la concerne (ses actions, et ce qui
touche ses tickets), avec les mêmes filtres et la même pagination que l'activité d'un projet. En WebSocket,
`{ "t": "subscribe.mine" }` reçoit les évènements de tous les projets que l'on voit.

```bash
curl -s "$FASTBOARD/api/me/board" -H "Authorization: Bearer $TOKEN"
curl -s "$FASTBOARD/api/me/activity?limit=50" -H "Authorization: Bearer $TOKEN"
```

### Filtres enregistrés et liens filtrés

Les vues Liste, Kanban et Gantt lisent leurs filtres dans l'adresse : `q` (texte), `categories`, `livraisons`,
`personnes` (identifiants séparés par des virgules ; `sans` : sans catégorie, sans livraison, non assigné), `statuts`
(`todo,in_progress`…), `retard=1`, `mes=1` (« Mes tickets ») et, dans « Mon tableau », `projets`. Exemple :
`/p/3/kanban?categories=7,sans&statuts=todo,blocked&retard=1`.

```bash
# Les filtres enregistrés du projet : les vôtres, puis ceux partagés par les autres (avec createdByName et description)
curl -s "$FASTBOARD/api/projects/3/filters" -H "Authorization: Bearer $TOKEN"
# Enregistrer un filtre, partagé avec tout le projet (shared) ; le modifier, le supprimer
curl -s -X POST "$FASTBOARD/api/projects/3/filters" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "name": "Bugs à tester", "description": "Revue du vendredi", "shared": true, "filters": { "categoryIds": [7], "statuses": ["review"] } }'
curl -s -X PATCH "$FASTBOARD/api/filters/12" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{ "name": "Bugs à tester (v2)" }'
curl -s -X DELETE "$FASTBOARD/api/filters/12" -H "Authorization: Bearer $TOKEN"
```

Un filtre partagé se modifie et se supprime par son auteur, ou par qui gère le projet (`project.edit`) ; seul l'auteur
peut ne plus le partager (il le garde). Les filtres partagés sont diffusés en direct (`filter.saved`, `filter.deleted`).

### Étiquettes d'espace (état figé d'un espace ou d'un projet)

Une étiquette d'espace fige tout le contenu d'un espace de documentation (`docs`), d'un espace de tableaux blancs
(`boards`) ou d'un projet (`project`), fichiers compris ; elle ne change plus ensuite.

```bash
# Poser une étiquette (éditeur de l'espace ; « Configurer le projet » pour un projet)
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"kind":"docs","spaceId":3,"name":"v1.0","description":"Livré au client"}' "$BASE/api/snapshots"
# Les étiquettes d'un espace, puis le contenu d'une étiquette
curl -H "Authorization: Bearer $TOKEN" "$BASE/api/snapshots?kind=docs&spaceId=3"
curl -H "Authorization: Bearer $TOKEN" "$BASE/api/snapshots/12"
# Un fichier figé (texte d'une note : ?as=json rend { text }), ou toute l'étiquette en ZIP
curl -H "Authorization: Bearer $TOKEN" "$BASE/api/snapshots/12/files/<empreinte>?as=json"
curl -H "Authorization: Bearer $TOKEN" -o v1.0.zip "$BASE/api/snapshots/12/download"
```

`GET /snapshots/{id}` rend `content`, selon `kind` : pour `docs`, `nodes` (chemin, type, note, icône, couleur et `file`,
l'empreinte du texte ou de l'image) ; pour `boards`, `nodes` (`file` : les éléments en JSON) et `files` (images et
icônes) ; pour `project`, `file` (l'export complet du projet, comme `GET /projects/{id}/export?format=json`, avec
`users`) et `attachments`. `POST /snapshots/{id}/restore` recrée un espace de documentation ou de tableaux blancs à
partir de l'étiquette (il faut pouvoir créer un espace) ; `DELETE /snapshots/{id}` la retire.

### Champs personnalisés

Chaque projet peut définir ses propres champs (`settings.customFields` dans `GET /projects/{id}`) : `id` (`cf_…`), `label`, `type` (`text`, `longtext`, `number`, `date`, `select`, `multiselect`, `checkbox`, `url`, `user`) et `options` pour les listes. Les valeurs sont dans `ticket.customFields`.

```bash
# Renseigner (ou effacer avec null) des champs personnalisés ; les autres valeurs ne changent pas
curl -s -X PATCH $FASTBOARD/api/tickets/12 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "customFields": { "cf_budget": 1200, "cf_client": "Acme", "cf_valide": true, "cf_recette": "2026-12-01", "cf_referent": 3 } }'
```

Une valeur qui ne convient pas au type (choix absent de la liste, date mal écrite, personne non membre…) est refusée (`400`), sauf pour une liste ouverte (`allowNewOptions`) : le nouveau choix est alors ajouté à la liste du projet. Avec `settings.allowNewComponents`, `POST /projects/{id}/components` est permis à qui peut modifier les tickets. `settings.ticketFields` indique les champs standard affichés dans l'interface (un champ masqué garde ses valeurs).

### Sous-tickets (comme les sous-tâches de Jira)

Un sous-ticket est un ticket complet (colonne, assignés, dates, priorité…) rattaché à un ticket parent par `parentId`.

```bash
# Créer un sous-ticket de APP-12 (id 12)
curl -s -X POST $FASTBOARD/api/projects/1/tickets -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "title": "Maquettes", "parentId": 12 }'
# Rattacher un ticket existant, ou le détacher (null)
curl -s -X PATCH $FASTBOARD/api/tickets/15 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{ "parentId": 12 }'
curl -s -X PATCH $FASTBOARD/api/tickets/15 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{ "parentId": null }'
```

Les sous-tickets d'un ticket sont ceux dont `parentId` vaut son identifiant (`GET /projects/{id}` → `tickets`). Règles : même projet, un seul niveau (un sous-ticket n'a pas de sous-tickets, un ticket qui en a ne peut pas en devenir un). Supprimer le parent ou le déplacer dans un autre projet détache ses sous-tickets, qui restent.

L'avancement d'un ticket qui a des sous-tickets est, par défaut, la moyenne de l'avancement de ses sous-tickets (un parent dans une colonne « terminée » vaut toujours 100 %). Le champ `progressFromChildren` (vrai par défaut) règle ce calcul ticket par ticket ; `false` rend au ticket son avancement propre (parts des assignés ou valeur manuelle) :

```bash
curl -s -X PATCH $FASTBOARD/api/tickets/12 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{ "progressFromChildren": false }'
```


`POST /tickets/{id}/parts/split` transforme d'un coup chaque ligne d'avancement du ticket en sous-ticket (personne,
avancement, catégorie, priorité, livraison, composants et dates repris) ; le ticket suit ensuite l'avancement de ses
sous-tickets. Il faut `ticket.edit` et `ticket.create`.
### Dépendances entre tickets

```bash
# APP-12 (id 12) est bloqué par le ticket 9 ; raisons proposées : « Bloqué par », « Bloque », « Dépend de »,
# « Est requis par », « Lié à », « Duplique », « Est dupliqué par », « Cause », « Est causé par » — ou un texte libre
curl -s -X POST $FASTBOARD/api/tickets/12/links -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "targetId": 9, "reason": "Bloqué par" }'
curl -s -X DELETE $FASTBOARD/api/links/4 -H "Authorization: Bearer $TOKEN"
```

Une dépendance est portée par un ticket (`links`) ; les dépendances *entrantes* se lisent sur les autres tickets du projet (`links[].targetId`).

### Déclarer l'avancement ou la fin d'une part

```bash
# Ma part est terminée (l'agent n'agit que pour le compte dont il porte le jeton)
curl -s -X PATCH $FASTBOARD/api/tickets/12/assignees/3 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "done": true }'

# Avancement personnel à 60 %
curl -s -X PATCH $FASTBOARD/api/tickets/12/assignees/3 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "progress": 60 }'
```

Chacun gère sa propre part (permission `ticket.update_own_part`) ; corriger celle d'un autre demande `ticket.edit`.

### Décrire la mission d'un assigné

```bash
# Ce que « test » (id 3) doit faire sur le ticket 12 ; une chaîne vide efface la mission
curl -s -X PATCH $FASTBOARD/api/tickets/12/assignees/3 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "note": "Écrire les tests d intégration du paiement et corriger les arrondis." }'
```

La mission est visible de tous les membres du projet (`assignees[].note` sur le ticket) et apparaît dans l'historique et le journal d'activité. La personne assignée peut éditer la sienne ; modifier celle d'un autre demande `ticket.edit`.

### Joindre un fichier à un ticket

```bash
# Le corps de la requête EST le fichier (octets bruts, pas de multipart/form-data).
# Le nom peut être donné par X-File-Name (encodé) ou par ?name=
curl -s -X POST $FASTBOARD/api/tickets/12/attachments -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/pdf" -H "X-File-Name: rapport-juin.pdf" --data-binary @rapport-juin.pdf

# Lister, télécharger, supprimer
curl -s $FASTBOARD/api/tickets/12/attachments -H "Authorization: Bearer $TOKEN"
curl -s -o rapport.pdf $FASTBOARD/api/attachments/5/download -H "Authorization: Bearer $TOKEN"
curl -s -X DELETE $FASTBOARD/api/attachments/5 -H "Authorization: Bearer $TOKEN"

# Remplacer l'image d'une pièce jointe (elle garde sa place et son identifiant)
curl -s -X PUT $FASTBOARD/api/attachments/5/file -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: image/png" -H "X-File-Name: capture-v2.png" --data-binary @capture-v2.png
```

Lien web ou chemin vers un fichier / dossier (poste ou partage réseau) :

```bash
curl -s -X POST $FASTBOARD/api/tickets/12/attachment-links -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "kind": "url", "target": "https://exemple.fr/specification", "name": "Spécification" }'
```

25 Mo maximum par fichier (réponse `413`), 30 pièces jointes par ticket. Envoyer demande la permission `attachment.create` ; supprimer, celle d'en être l'auteur ou `attachment.moderate` (remplacer une image : les deux). Les images sont reconnues d'après leur contenu ; tout autre fichier est toujours servi en téléchargement.

### Commenter, répondre

```bash
curl -s -X POST $FASTBOARD/api/tickets/12/comments -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "body": "Analyse terminée : cause = arrondi appliqué avant la remise." }'

# Répondre à un commentaire
curl -s -X POST $FASTBOARD/api/tickets/12/comments -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "body": "Merci, je prépare le correctif.", "parentId": 87 }'
```

### Vue en graphe (liens entre notes, tickets, tableaux et tests)

`GET /graph` rend les liens d'un coup, comme la vue en graphe d'Obsidian : `nodes` (notes `doc:12`, tickets `ticket:4`, tableaux `board:7`, procédures de test `test:3`, avec leur espace ou projet) et `edges` (`link` entre notes, `mention` @, `embed` Fast Element, `dependency`, `parent` d'un sous-ticket, `covers` d'une procédure vers le ticket qu'elle couvre). Avec `scope=doc|ticket|board|test`, c'est le graphe local de l'élément jusqu'à `depth` pas (1 à 3) ; avec `scope=docSpace|boardSpace|testSpace|project`, tout l'espace, plus ce qui le relie à l'extérieur (`inScope: false`). Utile à un agent pour trouver d'un appel ce qui touche à un élément.

```bash
curl -s "$FASTBOARD/api/graph?scope=ticket&id=12&depth=2" -H "Authorization: Bearer $TOKEN"
curl -s "$FASTBOARD/api/graph?scope=docSpace&id=3" -H "Authorization: Bearer $TOKEN"
```

### Réagir d'un emoji

Un ticket, une note de la documentation ou un tableau blanc reçoit des réactions emoji. `PUT` est une bascule : il pose l'emoji s'il n'y est pas encore pour vous, le retire sinon, et renvoie la liste à jour (`[{ "emoji": "👍", "userIds": [3, 7] }]`). Sur un ticket, il faut le droit de commenter (projet non archivé) ; sur une note ou un tableau, il suffit de pouvoir les lire. Au plus 20 emojis différents par élément ; du texte est refusé (400).

```bash
curl -s -X PUT $FASTBOARD/api/tickets/12/reactions -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{ "emoji": "👍" }'
curl -s $FASTBOARD/api/documentation/nodes/5/reactions -H "Authorization: Bearer $TOKEN"
curl -s -X PUT $FASTBOARD/api/boards/nodes/9/reactions -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{ "emoji": "🚀" }'
```

Les personnes qui regardent le projet reçoivent l'évènement `reactions.changed` ; celles qui regardent l'espace, `docs.reactions` ou `boards.reactions`.

Les commentaires se réagissent de même : `PUT /comments/{id}/reactions` (commentaire d'un ticket, droit de commenter) et `PUT /documentation/comments/{id}/reactions` (commentaire d'une note, lecture suffit). Chaque commentaire porte ses `reactions` dans les listes (`GET /tickets/{id}/comments`, `GET /documentation/nodes/{id}/comments`), et ses changements arrivent par `comment.updated` ou `docs.comments`.

### Suivre l'activité du tableau

```bash
# Les 50 derniers évènements
curl -s "$FASTBOARD/api/projects/1/activity" -H "Authorization: Bearer $TOKEN"

# Page suivante (plus anciens) : réutiliser nextBefore tant qu'il n'est pas null
curl -s "$FASTBOARD/api/projects/1/activity?before=420" -H "Authorization: Bearer $TOKEN"

# Filtres : group=ticket,comment,config,member · userId · source=api (actions des agents) ou source=ui · ticketId
curl -s "$FASTBOARD/api/projects/1/activity?group=ticket&ticketId=12&limit=20" -H "Authorization: Bearer $TOKEN"
```

Chaque évènement a un `group`, un `data.kind` (`ticket`, `ticket_deleted`, `comment`, `category`, `priority`, `component`, `delivery`, `member`, `project`), l'auteur (`userId`) et `via` (nom d'affichage du jeton si l'action vient de l'API). L'historique d'un ticket (`GET /tickets/{id}/history`) porte aussi `via`. Pour surveiller le tableau en continu, interrogez toutes les 10–30 secondes en mémorisant le plus grand `id` déjà vu, ou utilisez le WebSocket (§5).

Chaque évènement porte aussi sa discussion (`comments`). Pour commenter un évènement (les personnes mentionnées sont notifiées) :

```bash
curl -s -X POST $FASTBOARD/api/activities/420/comments -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "body": "Validé avec @[Alice](user:3)" }'
# Modifier (son propre commentaire) ou supprimer
curl -s -X PATCH $FASTBOARD/api/activity-comments/7 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{ "body": "Validé" }'
curl -s -X DELETE $FASTBOARD/api/activity-comments/7 -H "Authorization: Bearer $TOKEN"
```

### Exporter un projet

```bash
curl -s -o projet.json "$FASTBOARD/api/projects/1/export?format=json" -H "Authorization: Bearer $TOKEN"   # projet complet
curl -s -o tickets.csv "$FASTBOARD/api/projects/1/export?format=csv"  -H "Authorization: Bearer $TOKEN"   # tableau des tickets
```

### Recherche globale

```bash
# Projets, tickets, documents et utilisateurs visibles ; une clé exacte arrive en tête
curl -s "$FASTBOARD/api/search?q=paiement&type=tickets&limit=20" -H "Authorization: Bearer $TOKEN"
curl -s "$FASTBOARD/api/search?q=installation&type=docs" -H "Authorization: Bearer $TOKEN"
```

### Groupes

Un groupe rassemble des personnes ; on l'ajoute d'un coup à un projet, un espace de documentation ou de tableaux
blancs, avec un rôle. Les droits d'une personne sont l'**union** de son rôle direct et des rôles de ses groupes (le plus
large l'emporte) : un groupe « Lecteur » plus un rôle direct « Éditeur » pour une personne donne Éditeur à cette
personne seulement. Un groupe n'est jamais propriétaire. Ajouter ou retirer quelqu'un d'un groupe change ses accès
aussitôt, partout : API, jetons, temps réel, assistant IA et recherche sémantique.

```bash
# Lister les groupes, en créer un (vous en êtes gestionnaire), voir ses membres et ses accès
curl -s $FASTBOARD/api/groups -H "Authorization: Bearer $TOKEN"
curl -s -X POST $FASTBOARD/api/groups -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "name": "Comptabilité", "description": "Équipe finance", "memberIds": [4, 7] }'
curl -s $FASTBOARD/api/groups/3 -H "Authorization: Bearer $TOKEN"   # { group, access: [{ kind, id, name, role }] }

# Ajouter ou retirer une personne (role : member ou manager), renommer, supprimer
curl -s -X PUT $FASTBOARD/api/groups/3/members/9 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{ "role": "member" }'
curl -s -X DELETE $FASTBOARD/api/groups/3/members/9 -H "Authorization: Bearer $TOKEN"
curl -s -X PATCH $FASTBOARD/api/groups/3 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{ "name": "Finance" }'

# Donner un accès au groupe : rôle de projet (roleId, pas propriétaire), ou reader / editor sur un espace
curl -s -X PUT $FASTBOARD/api/projects/1/groups/3 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{ "roleId": 5 }'
curl -s -X PUT $FASTBOARD/api/documentation/spaces/2/groups/3 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{ "role": "reader" }'
curl -s -X PUT $FASTBOARD/api/boards/spaces/1/groups/3 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{ "role": "editor" }'
curl -s -X DELETE $FASTBOARD/api/projects/1/groups/3 -H "Authorization: Bearer $TOKEN"
```

Seuls les gestionnaires du groupe (ou la permission `groups.manage`) le modifient ; créer un groupe demande
`groups.create`. Donner un accès à un groupe demande les mêmes droits que d'ajouter un membre (`project.members`,
propriétaire de l'espace), et jamais un rôle plus large que le sien.

### Catégories, priorités, composants et livraisons

```bash
curl -s -X POST $FASTBOARD/api/projects/1/categories -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "name": "Sécurité", "color": "#ef4444" }'

curl -s -X POST $FASTBOARD/api/projects/1/components -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "name": "API", "color": "#0ea5e9", "icon": "pi pi-server" }'

curl -s -X POST $FASTBOARD/api/projects/1/deliveries -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "name": "V1.2 — Paiement", "startDate": "2026-12-01", "endDate": "2027-01-31", "color": "#10b981" }'
```

---

## 5. Temps réel (facultatif)

Le serveur diffuse les évènements d'un projet en WebSocket : `ws://<hôte>/ws` avec l'en-tête `Authorization: Bearer <jeton>` (non disponible dans le `WebSocket` du navigateur, mais présent dans les clients Node/Python). Messages JSON :

```jsonc
// client → serveur
{ "t": "subscribe", "projectId": 1 }
// serveur → client
{ "t": "subscribed", "projectId": 1 }
{ "t": "event", "projectId": 1, "event": { "type": "ticket.updated", "ticket": { … } }, "actorId": 3, "origin": null, "at": "2026-10-15T10:00:00.000Z" }
{ "t": "event", "projectId": 1, "event": { "type": "activity.created", "activity": { … } }, … }
```

Types d'évènements : `filter.saved`, `filter.deleted` (filtres partagés du projet), `ticket.created|updated|deleted`, `tickets.reordered`, `comment.created|updated|deleted`, `history.created`, `activity.created`, `category.*`, `priority.*`, `component.*`, `delivery.*`, `project.updated`, `members.changed`. La définition complète est dans `shared/realtime.ts`.

Hors projet, le serveur envoie aussi `{ "t": "projects.refresh" }` et `{ "t": "spaces.refresh" }` quand la liste des
projets ou des espaces visibles change (par exemple après un ajout à un groupe), `{ "t": "project.revoked", … }`
quand un accès est perdu, et `{ "t": "groups.changed" }` quand un groupe change.

---

## 6. Bonnes pratiques pour un agent

1. **Commencez par `GET /me`** pour connaître la portée et les projets du jeton, puis `GET /projects/{id}` pour comprendre le tableau (catégories, livraisons, membres) avant d'écrire.
2. **N'inventez pas d'identifiants** : utilisez ceux lus dans les réponses (`categoryId`, `deliveryId`, ids des membres…). La clé `APP-12` n'est pas un id : `GET /projects/{id}/tickets?key=APP-12` donne l'`id`.
3. **Relisez avant de modifier** : un collègue a peut-être changé le ticket. Les `PATCH` ne touchent que les champs envoyés, ce qui limite les conflits.
4. **Une intention = un appel.** Préférez `POST /tickets/{id}/move` à un `PATCH` de `status` quand vous déplacez une carte (c'est ce que fait l'interface, et le rang est géré).
5. **Expliquez vos actions** par un commentaire court sur le ticket : l'équipe verra « via <nom du jeton> » dans l'activité.
6. **Respectez le débit** (`X-RateLimit-Remaining`, `Retry-After`) et paginez (`limit`, `offset`, `before`) au lieu de tout recharger.
7. **Gérez les erreurs** : `409`/`403`/`404` sont normaux (projet archivé, droit manquant, ticket supprimé) ; ne réessayez pas en boucle, remontez le message.
8. **Moindre privilège** : un jeton par agent, limité aux projets utiles, en lecture seule tant que l'agent n'a pas besoin d'écrire.

### Exemple de consigne système pour un agent

> Tu es l'assistant de planification de l'équipe. Tu travailles sur le projet FastBoard n°1 via l'API (`$FASTBOARD/api`, jeton dans l'en-tête `Authorization: Bearer`). Avant d'agir, lis `GET /me` et `GET /projects/1`. Tu peux créer des tickets, les déplacer (`POST /tickets/{id}/move`), ajuster leurs dates et commenter. Tu ne supprimes jamais de ticket. Après chaque modification, ajoute un commentaire d'une phrase expliquant pourquoi. Si une requête échoue en 403/409, arrête et explique la raison à l'utilisateur. La documentation complète est dans `$FASTBOARD/api/docs/guide.md` et `$FASTBOARD/api/openapi.json`.
