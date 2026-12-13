import express, { type Router } from 'express';
import { isSubsetOfPermissions } from '../../shared/permissions.ts';
import type { AppContext } from '../context.ts';
import { forbidden } from '../http/errors.ts';
import { actorOf, currentUser, sessionOnly } from '../http/middleware.ts';
import {
  activityCommentSchema,
  activityQuerySchema,
  categoryPatchSchema,
  categorySchema,
  createProjectSchema,
  createTicketSchema,
  deliveryPatchSchema,
  exportQuerySchema,
  deliverySchema,
  listItemPatchSchema,
  listItemSchema,
  memberRoleSchema,
  memberSchema,
  projectGroupSchema,
  ticketQuerySchema,
  updateProjectSchema,
} from '../http/schemas.ts';
import { idParam, parse } from '../http/validate.ts';
import { requireGlobal, requireProject } from '../services/access.ts';
import { listProjectGroups } from '../services/groupRows.ts';
import { removeProjectGroup, setProjectGroup } from '../services/groups.ts';
import { listActivities } from '../services/activity.ts';
import { createActivityComment, deleteActivityComment, requireActivity, requireActivityComment, updateActivityComment } from '../services/activityComments.ts';
import {
  addMember,
  buildSnapshot,
  changeMemberRole,
  createProject,
  deleteProject,
  listProjectSummaries,
  removeMember,
  updateProject,
} from '../services/projects.ts';
import {
  createCategory,
  createDelivery,
  deleteCategory,
  deleteDelivery,
  updateCategory,
  updateDelivery,
} from '../services/projectConfig.ts';
import { parsePermissions, toDeliveryDTO, type DeliveryRow } from '../services/rows.ts';
import { createItem, deleteItem, updateItem } from '../services/projectLists.ts';
import { exportFileName, exportProjectCsv, exportProjectJson } from '../services/export.ts';
import { createTicket, queryTickets } from '../services/tickets.ts';
import { getProjectSettings } from '../services/projectSettings.ts';
import { setRagScope } from '../rag/index.ts';

export function projectsRouter(ctx: AppContext): Router {
  const router = express.Router();

  router.get('/projects', (_req, res) => {
    res.json({ projects: listProjectSummaries(ctx.db, currentUser(res)) });
  });

  router.post('/projects', (req, res) => {
    const user = currentUser(res);
    requireGlobal(user, 'projects.create');
    if (user.token?.projectIds) {
      throw forbidden('Ce jeton est limité à certains projets : il ne peut pas en créer de nouveau.');
    }
    const project = createProject(ctx, user, parse(createProjectSchema, req.body));
    res.status(201).json({ project });
  });

  router.get('/projects/:id', (req, res) => {
    const access = requireProject(ctx, currentUser(res), idParam(req.params.id));
    res.json(buildSnapshot(ctx.db, access));
  });

  router.get('/projects/:id/export', (req, res) => {
    const access = requireProject(ctx, currentUser(res), idParam(req.params.id));
    const { format } = parse(exportQuerySchema, req.query);
    const fileName = exportFileName(access.project.key, format);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.send(exportProjectCsv(ctx.db, access));
    } else {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.send(JSON.stringify(exportProjectJson(ctx.db, access), null, 2));
    }
  });

  router.patch('/projects/:id', (req, res) => {
    const projectId = idParam(req.params.id);
    requireProject(ctx, currentUser(res), projectId, 'project.edit');
    const input = parse(updateProjectSchema, req.body);
    // Recherche sémantique : ses tickets entrent dans l'index (ou en sortent aussitôt).
    if (input.rag !== undefined) setRagScope(ctx, 'project', projectId, input.rag, currentUser(res).id);
    const project = updateProject(ctx, actorOf(req, res), projectId, input);
    res.json({ project });
  });

  router.delete('/projects/:id', sessionOnly(), (req, res) => {
    const projectId = idParam(req.params.id);
    requireProject(ctx, currentUser(res), projectId, 'project.delete');
    deleteProject(ctx, projectId);
    res.json({ ok: true });
  });

  // --- Membres -------------------------------------------------------------------------------------------------------

  /** Un membre ne peut attribuer / modifier que des rôles dont les permissions sont un sous-ensemble des siennes. */
  function assertCanGrant(roleId: number, actorPermissions: Set<string>): void {
    const role = ctx.db.get<{ permissions: string }>("SELECT permissions FROM roles WHERE id = ? AND scope = 'project'", roleId);
    if (!role || !isSubsetOfPermissions(parsePermissions(role.permissions), [...actorPermissions])) {
      throw forbidden("Vous ne pouvez pas attribuer un rôle plus privilégié que le vôtre.");
    }
  }

  router.post('/projects/:id/members', (req, res) => {
    const projectId = idParam(req.params.id);
    const access = requireProject(ctx, currentUser(res), projectId, 'project.members');
    const { userId, roleId } = parse(memberSchema, req.body);
    assertCanGrant(roleId, access.permissions);
    addMember(ctx, actorOf(req, res), projectId, userId, roleId);
    res.status(201).json({ ok: true });
  });

  router.patch('/projects/:id/members/:userId', (req, res) => {
    const projectId = idParam(req.params.id);
    const access = requireProject(ctx, currentUser(res), projectId, 'project.members');
    const userId = idParam(req.params.userId);
    const { roleId } = parse(memberRoleSchema, req.body);
    assertCanGrant(roleId, access.permissions);
    const current = ctx.db.get<{ permissions: string }>(
      'SELECT r.permissions FROM project_members m JOIN roles r ON r.id = m.role_id WHERE m.project_id = ? AND m.user_id = ?',
      projectId,
      userId,
    );
    if (current && !isSubsetOfPermissions(parsePermissions(current.permissions), [...access.permissions])) {
      throw forbidden('Vous ne pouvez pas modifier un membre plus privilégié que vous.');
    }
    changeMemberRole(ctx, actorOf(req, res), projectId, userId, roleId);
    res.json({ ok: true });
  });

  router.delete('/projects/:id/members/:userId', (req, res) => {
    const projectId = idParam(req.params.id);
    const user = currentUser(res);
    const userId = idParam(req.params.userId);
    if (userId === user.id) {
      // Quitter un projet est toujours permis (sauf pour le dernier propriétaire, vérifié par le service).
      requireProject(ctx, user, projectId);
    } else {
      const access = requireProject(ctx, user, projectId, 'project.members');
      const target = ctx.db.get<{ permissions: string }>(
        'SELECT r.permissions FROM project_members m JOIN roles r ON r.id = m.role_id WHERE m.project_id = ? AND m.user_id = ?',
        projectId,
        userId,
      );
      if (target && !isSubsetOfPermissions(parsePermissions(target.permissions), [...access.permissions])) {
        throw forbidden('Vous ne pouvez pas retirer un membre plus privilégié que vous.');
      }
    }
    removeMember(ctx, actorOf(req, res), projectId, userId);
    res.json({ ok: true });
  });

  // --- Groupes ------------------------------------------------------------------------------------------------------

  /** Le groupe a déjà un rôle plus large que celui de la personne qui le change : elle n'y touche pas. */
  function assertGroupNotAbove(projectId: number, groupId: number, actorPermissions: Set<string>): void {
    const current = ctx.db.get<{ permissions: string }>(
      'SELECT r.permissions FROM project_groups g JOIN roles r ON r.id = g.role_id WHERE g.project_id = ? AND g.group_id = ?',
      projectId,
      groupId,
    );
    if (current && !isSubsetOfPermissions(parsePermissions(current.permissions), [...actorPermissions])) {
      throw forbidden('Vous ne pouvez pas modifier un groupe plus privilégié que vous.');
    }
  }

  router.put('/projects/:id/groups/:groupId', (req, res) => {
    const projectId = idParam(req.params.id);
    const access = requireProject(ctx, currentUser(res), projectId, 'project.members');
    const groupId = idParam(req.params.groupId);
    const { roleId } = parse(projectGroupSchema, req.body);
    assertCanGrant(roleId, access.permissions);
    assertGroupNotAbove(projectId, groupId, access.permissions);
    setProjectGroup(ctx, actorOf(req, res), projectId, groupId, roleId);
    res.json({ groups: listProjectGroups(ctx.db, projectId) });
  });

  router.delete('/projects/:id/groups/:groupId', (req, res) => {
    const projectId = idParam(req.params.id);
    const access = requireProject(ctx, currentUser(res), projectId, 'project.members');
    const groupId = idParam(req.params.groupId);
    assertGroupNotAbove(projectId, groupId, access.permissions);
    removeProjectGroup(ctx, actorOf(req, res), projectId, groupId);
    res.json({ groups: listProjectGroups(ctx.db, projectId) });
  });

  // --- Catégories ----------------------------------------------------------------------------------------------------

  router.post('/projects/:id/categories', (req, res) => {
    const projectId = idParam(req.params.id);
    requireProject(ctx, currentUser(res), projectId, 'project.edit');
    res.status(201).json({ category: createCategory(ctx, actorOf(req, res), projectId, parse(categorySchema, req.body)) });
  });

  router.patch('/projects/:id/categories/:categoryId', (req, res) => {
    const projectId = idParam(req.params.id);
    requireProject(ctx, currentUser(res), projectId, 'project.edit');
    const category = updateCategory(ctx, actorOf(req, res), projectId, idParam(req.params.categoryId), parse(categoryPatchSchema, req.body));
    res.json({ category });
  });

  router.delete('/projects/:id/categories/:categoryId', (req, res) => {
    const projectId = idParam(req.params.id);
    requireProject(ctx, currentUser(res), projectId, 'project.edit');
    deleteCategory(ctx, actorOf(req, res), projectId, idParam(req.params.categoryId));
    res.json({ ok: true });
  });

  // --- Priorités et composants (même forme : nom, couleur, icône, ordre) --------------------------------------------

  router.post('/projects/:id/priorities', (req, res) => {
    const projectId = idParam(req.params.id);
    requireProject(ctx, currentUser(res), projectId, 'project.edit');
    res.status(201).json({ priority: createItem(ctx, actorOf(req, res), 'priority', projectId, parse(listItemSchema, req.body)) });
  });

  router.patch('/projects/:id/priorities/:priorityId', (req, res) => {
    const projectId = idParam(req.params.id);
    requireProject(ctx, currentUser(res), projectId, 'project.edit');
    res.json({ priority: updateItem(ctx, actorOf(req, res), 'priority', projectId, idParam(req.params.priorityId), parse(listItemPatchSchema, req.body)) });
  });

  router.delete('/projects/:id/priorities/:priorityId', (req, res) => {
    const projectId = idParam(req.params.id);
    requireProject(ctx, currentUser(res), projectId, 'project.edit');
    deleteItem(ctx, actorOf(req, res), 'priority', projectId, idParam(req.params.priorityId));
    res.json({ ok: true });
  });

  router.post('/projects/:id/components', (req, res) => {
    const projectId = idParam(req.params.id);
    // Réglage du projet : créer un composant depuis un ticket suffit d'avoir le droit de modifier les tickets.
    const access = requireProject(ctx, currentUser(res), projectId);
    if (!access.permissions.has('project.edit')) {
      requireProject(ctx, currentUser(res), projectId, getProjectSettings(ctx.db, projectId).allowNewComponents ? 'ticket.edit' : 'project.edit');
    }
    res.status(201).json({ component: createItem(ctx, actorOf(req, res), 'component', projectId, parse(listItemSchema, req.body)) });
  });

  router.patch('/projects/:id/components/:componentId', (req, res) => {
    const projectId = idParam(req.params.id);
    requireProject(ctx, currentUser(res), projectId, 'project.edit');
    res.json({ component: updateItem(ctx, actorOf(req, res), 'component', projectId, idParam(req.params.componentId), parse(listItemPatchSchema, req.body)) });
  });

  router.delete('/projects/:id/components/:componentId', (req, res) => {
    const projectId = idParam(req.params.id);
    requireProject(ctx, currentUser(res), projectId, 'project.edit');
    deleteItem(ctx, actorOf(req, res), 'component', projectId, idParam(req.params.componentId));
    res.json({ ok: true });
  });

  // --- Livraisons ----------------------------------------------------------------------------------------------------

  /** Livraisons du projet seules (sans ses tickets) : pour en choisir une ailleurs (campagne de tests…). */
  router.get('/projects/:id/deliveries', (req, res) => {
    const projectId = idParam(req.params.id);
    requireProject(ctx, currentUser(res), projectId);
    res.json({ deliveries: ctx.db.all<DeliveryRow>('SELECT * FROM deliveries WHERE project_id = ? ORDER BY start_date, position, id', projectId).map(toDeliveryDTO) });
  });

  router.post('/projects/:id/deliveries', (req, res) => {
    const projectId = idParam(req.params.id);
    requireProject(ctx, currentUser(res), projectId, 'project.edit');
    res.status(201).json({ delivery: createDelivery(ctx, actorOf(req, res), projectId, parse(deliverySchema, req.body)) });
  });

  router.patch('/projects/:id/deliveries/:deliveryId', (req, res) => {
    const projectId = idParam(req.params.id);
    requireProject(ctx, currentUser(res), projectId, 'project.edit');
    const delivery = updateDelivery(ctx, actorOf(req, res), projectId, idParam(req.params.deliveryId), parse(deliveryPatchSchema, req.body));
    res.json({ delivery });
  });

  router.delete('/projects/:id/deliveries/:deliveryId', (req, res) => {
    const projectId = idParam(req.params.id);
    requireProject(ctx, currentUser(res), projectId, 'project.edit');
    deleteDelivery(ctx, actorOf(req, res), projectId, idParam(req.params.deliveryId));
    res.json({ ok: true });
  });

  // --- Tickets (création) --------------------------------------------------------------------------------------------

  /** Liste filtrée et paginée des tickets (pratique pour un agent : évite de charger tout le projet). */
  router.get('/projects/:id/tickets', (req, res) => {
    const user = currentUser(res);
    const projectId = idParam(req.params.id);
    requireProject(ctx, user, projectId);
    const query = parse(ticketQuerySchema, req.query);
    res.json(
      queryTickets(ctx.db, projectId, {
        statuses: query.status,
        categoryId: query.categoryId,
        priorityId: query.priorityId,
        componentId: query.componentId,
        deliveryId: query.deliveryId === 'none' ? null : query.deliveryId,
        assigneeId: query.assigneeId === 'me' ? user.id : query.assigneeId,
        key: query.key,
        text: query.q,
        updatedSince: query.updatedSince,
        limit: query.limit,
        offset: query.offset,
      }),
    );
  });

  /** Journal d'activité du projet (le plus récent d'abord), paginé par curseur. */
  // --- Commentaires du journal d'activité ---

  router.post('/activities/:id/comments', (req, res) => {
    const activity = requireActivity(ctx.db, idParam(req.params.id));
    requireProject(ctx, currentUser(res), activity.project_id, 'comment.create');
    const { body } = parse(activityCommentSchema, req.body);
    res.status(201).json({ comment: createActivityComment(ctx, actorOf(req, res), activity.id, body) });
  });

  router.patch('/activity-comments/:id', (req, res) => {
    const comment = requireActivityComment(ctx.db, idParam(req.params.id));
    requireProject(ctx, currentUser(res), comment.project_id, 'comment.create');
    const { body } = parse(activityCommentSchema, req.body);
    res.json({ comment: updateActivityComment(ctx, actorOf(req, res), comment.id, body) });
  });

  router.delete('/activity-comments/:id', (req, res) => {
    const comment = requireActivityComment(ctx.db, idParam(req.params.id));
    const access = requireProject(ctx, currentUser(res), comment.project_id);
    res.json({ comment: deleteActivityComment(ctx, actorOf(req, res), comment.id, access.permissions.has('comment.moderate')) });
  });

  router.get('/projects/:id/activity', (req, res) => {
    const projectId = idParam(req.params.id);
    requireProject(ctx, currentUser(res), projectId);
    const query = parse(activityQuerySchema, req.query);
    res.json(
      listActivities(ctx.db, projectId, {
        limit: query.limit,
        before: query.before,
        groups: query.group,
        userId: query.userId,
        source: query.source ?? (query.viaApi ? 'api' : undefined),
        ticketId: query.ticketId,
      }),
    );
  });

  router.post('/projects/:id/tickets', (req, res) => {
    const projectId = idParam(req.params.id);
    requireProject(ctx, currentUser(res), projectId, 'ticket.create');
    const ticket = createTicket(ctx, actorOf(req, res), projectId, parse(createTicketSchema, req.body));
    res.status(201).json({ ticket });
  });

  return router;
}
