import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { isCustomStatus, type TicketStatus } from '@shared/constants';
import { todayISO } from '@shared/dates';
import { progressReminderUsers, withProgressUpdate } from '@shared/progressReminder';
import { columnMeta, defaultSettings, type ColumnConfig, type ProjectSettingsDTO } from '@shared/settings';
import type { PresenceUser, ProjectEvent } from '@shared/realtime';
import type { TicketFieldKey } from '@shared/ticketFields';
import type { SavedFilterDTO } from '@shared/ticketFilters';
import type { PersonalBoardDTO, PersonalProjectDTO } from '@shared/personalBoard';
import type { ProjectGroupDTO } from '@shared/groups';
import type {
  AttachmentDTO,
  CategoryDTO,
  CommentDTO,
  DeliveryDTO,
  HistoryEntryDTO,
  ProjectDTO,
  ProjectListItemDTO,
  ProjectMemberDTO,
  ProjectSnapshotDTO,
  TicketDTO,
  UserSummaryDTO,
} from '@shared/types';
import { api, uploadAttachment, type DeliveryInput, type TicketInput } from '@/api';
import { ApiError, clientId, errorMessage } from '@/api/http';
import { useUndoStack } from '@/composables/useUndoStack';
import { realtime, type EventMeta } from '@/realtime/socket';
import { useAuthStore } from '@/stores/auth';
import { launchConfetti } from '@/utils/confetti';
import { registerProjectKeys } from '@/utils/tickets';

import { t } from '@/i18n';
const POSITION_STEP = 1024;
const FLASH_MS = 2200;

/** Champs appliqués tout de suite en local (le serveur confirme ensuite). */
const OPTIMISTIC_KEYS = ['title', 'description', 'status', 'categoryId', 'priorityId', 'componentIds', 'deliveryId', 'startDate', 'endDate', 'progress', 'parentId', 'progressFromChildren'] as const;

export type ListKind = 'priority' | 'component';

type ProjectStatus = 'idle' | 'loading' | 'ready' | 'error' | 'revoked';
/** D'où vient le ticket « en cours » de « Mon tableau » (voir `setContext`). */
type ContextSource = 'dialog' | 'menu' | 'quick';

function byPosition(a: Pick<TicketDTO, 'position' | 'id'>, b: Pick<TicketDTO, 'position' | 'id'>): number {
  return a.position - b.position || a.id - b.id;
}

export const useProjectStore = defineStore('project', () => {
  const projectId = ref<number | null>(null);
  /**
   * « Mon tableau » (Accueil) : les tickets assignés à la personne dans tous ses projets, montrés par les mêmes vues
   * qu'un projet. Chaque ticket garde son projet : ses listes, ses réglages et ses droits s'appliquent quand il est ouvert
   * (`contextProjectId`).
   */
  const personal = ref(false);
  const personalProjects = ref<PersonalProjectDTO[]>([]);
  /**
   * Projet du ticket en cours dans « Mon tableau » (null ailleurs) : celui du menu ou de l'édition rapide s'ils sont
   * ouverts, sinon celui de la fenêtre du ticket.
   */
  const contextSources = ref<Record<ContextSource, number | null>>({ dialog: null, menu: null, quick: null });
  const contextProjectId = computed(() => (personal.value ? (contextSources.value.menu ?? contextSources.value.quick ?? contextSources.value.dialog) : null));
  const contextEntry = computed(() => (personal.value && contextProjectId.value !== null ? (personalProjects.value.find((entry) => entry.project.id === contextProjectId.value) ?? null) : null));
  /** Dans « Mon tableau », un ticket ouvert ne propose que les listes de son projet. */
  function inContext<T extends { projectId: number }>(list: T[]): T[] {
    return contextEntry.value ? list.filter((item) => item.projectId === contextProjectId.value) : list;
  }
  const project = ref<ProjectDTO | null>(null);
  const members = ref<ProjectMemberDTO[]>([]);
  /** Groupes ajoutés au projet (leurs membres y ont accès avec le rôle du groupe). */
  const groups = ref<ProjectGroupDTO[]>([]);
  const allUsers = ref<UserSummaryDTO[]>([]);
  /** Personnes du projet (dans « Mon tableau » : de tous mes projets, ou de celui du ticket ouvert). */
  const users = computed<UserSummaryDTO[]>({
    get: () => {
      const entry = contextEntry.value;
      if (!entry) return allUsers.value;
      const ids = new Set(entry.memberIds);
      return allUsers.value.filter((user) => ids.has(user.id));
    },
    set: (value) => (allUsers.value = value),
  });
  const rawCategories = ref<CategoryDTO[]>([]);
  /** Catégories ; les noms par défaut (créés avec le projet) sont affichés dans la langue de l'interface. */
  const allCategories = computed(() => rawCategories.value.map((category) => ({ ...category, name: t(category.name) })));
  const categories = computed(() => inContext(allCategories.value));
  const rawPriorities = ref<ProjectListItemDTO[]>([]);
  /** Priorités, de la plus haute à la plus basse ; les noms par défaut sont traduits. */
  const allPriorities = computed(() => rawPriorities.value.map((priority) => ({ ...priority, name: t(priority.name) })));
  const priorities = computed(() => inContext(allPriorities.value));
  const allComponents = ref<ProjectListItemDTO[]>([]);
  const components = computed(() => inContext(allComponents.value));
  const allDeliveries = ref<DeliveryDTO[]>([]);
  const deliveries = computed(() => inContext(allDeliveries.value));
  const tickets = ref<TicketDTO[]>([]);
  const permissions = ref<string[]>([]);
  const presence = ref<PresenceUser[]>([]);
  const status = ref<ProjectStatus>('idle');
  const error = ref('');
  /** Tickets modifiés par un collègue : identifiant → horodatage (sert à l'animation de mise en évidence). */
  const flashes = ref<Record<number, number>>({});
  const comments = ref<Record<number, CommentDTO[]>>({});
  const history = ref<Record<number, HistoryEntryDTO[]>>({});
  const attachments = ref<Record<number, AttachmentDTO[]>>({});
  /** Évènements d'activité survenus (par d'autres) pendant que l'onglet « Activités » n'était pas affiché. */
  /** Filtres enregistrés du projet : les siens, et ceux partagés avec le projet. */
  const savedFilters = ref<SavedFilterDTO[]>([]);
  const unseenActivity = ref(0);
  const activityViewOpen = ref(false);
  const deletedLocally = new Set<number>();
  const undoStack = useUndoStack();

  const ticketsById = computed(() => new Map(tickets.value.map((ticket) => [ticket.id, ticket])));
  /** Sous-tickets de chaque ticket parent, par numéro. */
  const childrenByParent = computed(() => {
    const map = new Map<number, TicketDTO[]>();
    for (const ticket of tickets.value) {
      if (ticket.parentId === null) continue;
      const list = map.get(ticket.parentId) ?? [];
      list.push(ticket);
      map.set(ticket.parentId, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.number - b.number);
    return map;
  });
  const childrenOf = (ticketId: number): TicketDTO[] => childrenByParent.value.get(ticketId) ?? [];
  /** Champ standard affiché dans ce projet (onglet « Ticket » des réglages). */
  const fieldOn = (key: TicketFieldKey): boolean => settings.value.ticketFields?.[key] !== false;
  const usersById = computed(() => new Map(allUsers.value.map((user) => [user.id, user])));
  const categoriesById = computed(() => new Map(allCategories.value.map((category) => [category.id, category])));
  const deliveriesById = computed(() => new Map(allDeliveries.value.map((delivery) => [delivery.id, delivery])));
  /**
   * Livraison en cours (aujourd'hui dans sa période ; la première à finir s'il y en a plusieurs), à défaut la prochaine :
   * raccourcis de l'analyseur et du ticket.
   */
  const currentDelivery = computed<{ delivery: DeliveryDTO; upcoming: boolean } | null>(() => {
    const today = todayISO();
    const running = deliveries.value.filter((delivery) => delivery.startDate <= today && today <= delivery.endDate).sort((a, b) => a.endDate.localeCompare(b.endDate))[0];
    if (running) return { delivery: running, upcoming: false };
    const next = upcomingDeliveries.value[0];
    return next ? { delivery: next, upcoming: true } : null;
  });
  /** Livraisons à venir (début après aujourd'hui), de la plus proche à la plus lointaine. */
  const upcomingDeliveries = computed(() => {
    const today = todayISO();
    return deliveries.value.filter((delivery) => delivery.startDate > today).sort((a, b) => a.startDate.localeCompare(b.startDate));
  });
  /** Livraison qui suit la « version en cours » (raccourci du ticket). */
  const nextDelivery = computed(() => upcomingDeliveries.value.find((delivery) => delivery.id !== currentDelivery.value?.delivery.id) ?? null);
  const prioritiesById = computed(() => new Map(allPriorities.value.map((priority) => [priority.id, priority])));
  const componentsById = computed(() => new Map(allComponents.value.map((component) => [component.id, component])));
  /** Rang d'une priorité (0 = la plus haute) ; les tickets sans priorité passent en dernier. */
  const priorityRank = computed(() => new Map(priorities.value.map((priority, index) => [priority.id, index])));

  // --- Réglages : automatisations et colonnes personnalisées ---
  const settings = computed<ProjectSettingsDTO>(() => (personal.value ? (contextEntry.value?.project.settings ?? defaultSettings()) : (project.value?.settings ?? defaultSettings())));
  /**
   * Les colonnes dans l'ordre choisi par le projet (masquées comprises, colonnes ajoutées incluses) ; les noms par
   * défaut sont traduits. « Mon tableau » mêle plusieurs projets : il garde les colonnes par défaut, plus, avant
   * « Terminé », les colonnes ajoutées par ses projets qui contiennent de ses tickets.
   */
  const columns = computed<ColumnConfig[]>(() => {
    if (!personal.value) return settings.value.columns.map((column) => ({ ...column, label: t(column.label) }));
    const base = defaultSettings().columns.map((column) => ({ ...column, label: t(column.label) }));
    const used = new Set<TicketStatus>(tickets.value.map((ticket) => ticket.status).filter(isCustomStatus));
    const added = new Map<TicketStatus, ColumnConfig>();
    for (const entry of personalProjects.value) {
      for (const column of entry.project.settings.columns) {
        if (used.has(column.status) && !added.has(column.status)) added.set(column.status, { ...column, hidden: false });
      }
    }
    const done = base.findIndex((column) => column.status === 'done');
    return [...base.slice(0, done), ...added.values(), ...base.slice(done)];
  });
  const visibleColumns = computed(() => columns.value.filter((column) => !column.hidden));
  const statusOrder = computed(() => new Map(columns.value.map((column, index) => [column.status, index])));

  // --- Rappel d'avancement ---
  /** Horloge à la minute : un rappel apparaît sans attendre une autre modification. */
  const clock = ref(Date.now());
  setInterval(() => (clock.value = Date.now()), 60_000);
  /** Tickets « En cours » d'une livraison en cours, avec les personnes qui devraient mettre à jour leur avancement. */
  const progressReminders = computed(() => {
    const map = new Map<number, number[]>();
    if (!settings.value.progressReminder) return map;
    const today = todayISO(new Date(clock.value));
    for (const ticket of tickets.value) {
      const delivery = ticket.deliveryId === null ? undefined : deliveriesById.value.get(ticket.deliveryId);
      const people = progressReminderUsers(ticket, delivery, settings.value, today, clock.value);
      if (people.length) map.set(ticket.id, people);
    }
    return map;
  });
  /** Tickets dont cette personne devrait mettre à jour l'avancement. */
  function remindersFor(userId: number | null | undefined): TicketDTO[] {
    if (!userId) return [];
    return [...progressReminders.value].filter(([, people]) => people.includes(userId)).map(([ticketId]) => ticketsById.value.get(ticketId)!).filter(Boolean);
  }

  /** Libellé, couleur et icône d'un statut dans ce projet (les noms et couleurs sont personnalisables). */
  function statusMeta(statusKey: TicketStatus): { label: string; color: string; icon: string } {
    return columnMeta(columns.value, statusKey);
  }

  /** Confettis quand un ticket arrive dans « Terminé » (si le projet les active). */
  function celebrate(previous: TicketStatus | undefined, next: TicketStatus): void {
    if (next === 'done' && previous !== undefined && previous !== 'done' && settings.value.confetti) {
      launchConfetti();
    }
  }

  function can(permission: string): boolean {
    if (personal.value) {
      // Ticket ouvert : les droits de son projet. Ailleurs : ce que permet au moins un projet (le serveur vérifie ticket
      // par ticket) ; on ne crée pas de ticket et on ne règle pas de projet depuis « Mon tableau ».
      if (contextEntry.value) return contextEntry.value.permissions.includes(permission);
      if (permission === 'ticket.create' || permission.startsWith('project.')) return false;
      return personalProjects.value.some((entry) => entry.permissions.includes(permission));
    }
    return permissions.value.includes(permission);
  }
  const readOnly = computed(() => !can('ticket.edit'));
  const archived = computed(() => project.value?.archived === true);

  // -------------------------------------------------------------------------------------------------------------------
  // Chargement
  // -------------------------------------------------------------------------------------------------------------------

  function clearData(): void {
    project.value = null;
    members.value = [];
    groups.value = [];
    allUsers.value = [];
    rawCategories.value = [];
    rawPriorities.value = [];
    allComponents.value = [];
    allDeliveries.value = [];
    personalProjects.value = [];
    contextSources.value = { dialog: null, menu: null, quick: null };
    tickets.value = [];
    permissions.value = [];
    presence.value = [];
    comments.value = {};
    history.value = {};
    attachments.value = {};
    flashes.value = {};
    savedFilters.value = [];
    unseenActivity.value = 0;
    undoStack.clear();
  }

  /** Appelé par l'onglet « Activités » à l'ouverture / fermeture : remet le compteur de nouveautés à zéro. */
  function setActivityViewOpen(open: boolean): void {
    activityViewOpen.value = open;
    if (open) {
      unseenActivity.value = 0;
    }
  }

  function applySnapshot(snapshot: ProjectSnapshotDTO): void {
    project.value = snapshot.project;
    members.value = snapshot.members;
    groups.value = snapshot.groups;
    allUsers.value = snapshot.users;
    rawCategories.value = snapshot.categories;
    rawPriorities.value = snapshot.priorities ?? [];
    allComponents.value = snapshot.components ?? [];
    allDeliveries.value = snapshot.deliveries;
    tickets.value = snapshot.tickets;
    permissions.value = snapshot.permissions;
  }

  /** « Mon tableau » : un projet de synthèse, et les listes de tous mes projets. */
  function applyPersonal(board: PersonalBoardDTO): void {
    personalProjects.value = board.projects;
    registerProjectKeys(board.projects.map((entry) => [entry.project.id, entry.project.key]));
    project.value = { id: 0, name: t('Mon tableau'), key: '', description: '', archived: false, ownerId: null, settings: defaultSettings(), rag: false, createdAt: '', updatedAt: '' };
    members.value = [];
    groups.value = [];
    allUsers.value = board.users;
    rawCategories.value = board.categories;
    rawPriorities.value = board.priorities;
    allComponents.value = board.components;
    allDeliveries.value = [...board.deliveries].sort((a, b) => a.startDate.localeCompare(b.startDate) || a.position - b.position);
    tickets.value = board.tickets;
    permissions.value = [...new Set(board.projects.flatMap((entry) => entry.permissions))];
  }

  /** Ouvre « Mon tableau » (ou le relit, `silent`). */
  async function loadPersonal(options: { silent?: boolean } = {}): Promise<void> {
    if (!personal.value) {
      if (projectId.value !== null) realtime.unsubscribe();
      clearData();
      projectId.value = null;
      personal.value = true;
    }
    if (!options.silent) {
      status.value = 'loading';
      error.value = '';
    }
    try {
      const { board } = await api.myBoard();
      if (!personal.value) return;
      applyPersonal(board);
      status.value = 'ready';
      realtime.subscribeMine();
    } catch (cause) {
      if (!personal.value || options.silent) return;
      status.value = 'error';
      error.value = errorMessage(cause);
    }
  }

  /** Relecture groupée (plusieurs évènements rapprochés n'en font qu'une). */
  let personalTimer: number | undefined;
  function reloadPersonalSoon(): void {
    window.clearTimeout(personalTimer);
    personalTimer = window.setTimeout(() => personal.value && void loadPersonal({ silent: true }), 400);
  }

  /** Ticket ouvert (fenêtre, menu, édition rapide) dans « Mon tableau » : ses listes, réglages et droits sont ceux de son projet. */
  function setContext(source: ContextSource, ticketProjectId: number | null): void {
    if (contextSources.value[source] !== ticketProjectId) contextSources.value = { ...contextSources.value, [source]: ticketProjectId };
  }

  async function load(id: number, options: { silent?: boolean } = {}): Promise<void> {
    if (projectId.value !== id || personal.value) {
      clearData();
    }
    personal.value = false;
    projectId.value = id;
    if (!options.silent) {
      status.value = 'loading';
      error.value = '';
    }
    try {
      const snapshot = await api.snapshot(id);
      if (projectId.value !== id) {
        return;
      }
      applySnapshot(snapshot);
      status.value = 'ready';
      realtime.subscribe(id);
      void loadSavedFilters(id);
    } catch (cause) {
      if (projectId.value !== id || options.silent) {
        return;
      }
      status.value = 'error';
      error.value = cause instanceof ApiError && cause.status === 404 ? t(t(t("Ce projet n'existe pas ou vous n'y avez pas accès."))) : errorMessage(cause);
    }
  }

  /** Filtres enregistrés : chargés à part (un échec n'empêche pas d'ouvrir le projet). */
  async function loadSavedFilters(id: number): Promise<void> {
    try {
      const { filters } = await api.projectFilters(id);
      if (projectId.value === id) savedFilters.value = filters;
    } catch {
      // Hors ligne sans copie, ou erreur passagère : la liste reste vide.
    }
  }

  const currentUserId = (): number | null => useAuthStore().user?.id ?? null;

  function upsertSavedFilter(filter: SavedFilterDTO): void {
    upsertBy(savedFilters.value, filter);
  }

  function removeSavedFilter(filterId: number): void {
    savedFilters.value = savedFilters.value.filter((filter) => filter.id !== filterId);
  }

  function reload(): Promise<void> {
    if (personal.value) return loadPersonal({ silent: true });
    return projectId.value === null ? Promise.resolve() : load(projectId.value, { silent: true });
  }

  function leave(): void {
    if (projectId.value !== null || personal.value) {
      realtime.unsubscribe();
    }
    window.clearTimeout(personalTimer);
    personal.value = false;
    projectId.value = null;
    status.value = 'idle';
    clearData();
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Évènements temps réel
  // -------------------------------------------------------------------------------------------------------------------

  function flash(ticketId: number): void {
    flashes.value = { ...flashes.value, [ticketId]: Date.now() };
    window.setTimeout(() => {
      const { [ticketId]: _removed, ...rest } = flashes.value;
      flashes.value = rest;
    }, FLASH_MS);
  }

  function upsertTicket(ticket: TicketDTO): void {
    const index = tickets.value.findIndex((entry) => entry.id === ticket.id);
    if (index < 0) {
      tickets.value.push(ticket);
    } else if (ticket.updatedAt >= tickets.value[index]!.updatedAt) {
      celebrate(tickets.value[index]!.status, ticket.status);
      tickets.value[index] = ticket;
    }
  }

  function patchLocal(ticketId: number, patch: Partial<TicketDTO>): void {
    const ticket = ticketsById.value.get(ticketId);
    if (ticket) {
      Object.assign(ticket, patch);
    }
  }

  function upsertBy<T extends { id: number }>(list: T[], item: T): void {
    const index = list.findIndex((entry) => entry.id === item.id);
    if (index < 0) {
      list.push(item);
    } else {
      list[index] = item;
    }
  }

  function upsertComment(comment: CommentDTO): void {
    const list = comments.value[comment.ticketId];
    if (list) {
      upsertBy(list, comment);
    }
  }

  /** « Mon tableau » : ne garde que ce qui le concerne ; vrai si l'évènement est traité ici. */
  function applyPersonalEvent(event: ProjectEvent, meta: EventMeta): boolean {
    const me = currentUserId();
    const known = personalProjects.value.some((entry) => entry.project.id === meta.projectId);
    switch (event.type) {
      case 'ticket.created':
      case 'ticket.updated': {
        const mine = event.ticket.assignees.some((assignee) => assignee.userId === me);
        if (!mine) {
          tickets.value = tickets.value.filter((ticket) => ticket.id !== event.ticket.id);
          return true;
        }
        // Un ticket d'un projet encore absent : ses listes et ses droits viennent avec une relecture.
        if (!known) {
          reloadPersonalSoon();
          return true;
        }
        return false;
      }
      case 'category.upserted':
      case 'priority.upserted':
      case 'component.upserted':
      case 'delivery.upserted':
        return !known;
      case 'project.updated':
      case 'members.changed':
        if (known) reloadPersonalSoon();
        return true;
      case 'filter.saved':
      case 'filter.deleted':
        return true;
      default:
        return false;
    }
  }

  function applyEvent(event: ProjectEvent, meta: EventMeta): void {
    const foreign = meta.origin !== clientId;
    if (personal.value && applyPersonalEvent(event, meta)) return;
    switch (event.type) {
      case 'ticket.created':
      case 'ticket.updated':
        upsertTicket(event.ticket);
        if (foreign) {
          flash(event.ticket.id);
        }
        break;
      case 'ticket.deleted':
        if (!foreign) {
          deletedLocally.add(event.ticketId);
        }
        tickets.value = tickets.value.filter((ticket) => ticket.id !== event.ticketId);
        delete comments.value[event.ticketId];
        delete history.value[event.ticketId];
        delete attachments.value[event.ticketId];
        break;
      case 'reactions.changed':
        patchLocal(event.ticketId, { reactions: event.reactions });
        break;
      case 'tickets.reordered':
        for (const entry of event.positions) {
          patchLocal(entry.id, { position: entry.position });
        }
        break;
      case 'comment.created':
      case 'comment.updated':
      case 'comment.deleted':
        upsertComment(event.comment);
        patchLocal(event.comment.ticketId, { commentCount: event.commentCount });
        if (event.type === 'comment.created') noteCommentUpdate(event.comment);
        break;
      case 'attachment.created':
      case 'attachment.updated': {
        const list = attachments.value[event.attachment.ticketId];
        if (list) {
          upsertBy(list, event.attachment);
        }
        patchLocal(event.attachment.ticketId, { attachmentCount: event.attachmentCount });
        break;
      }
      case 'attachment.deleted': {
        const list = attachments.value[event.attachment.ticketId];
        if (list) {
          attachments.value[event.attachment.ticketId] = list.filter((entry) => entry.id !== event.attachment.id);
        }
        patchLocal(event.attachment.ticketId, { attachmentCount: event.attachmentCount });
        break;
      }
      case 'activity.created':
        if (foreign && !activityViewOpen.value) {
          unseenActivity.value += 1;
        }
        break;
      case 'history.created': {
        const list = history.value[event.entry.ticketId];
        if (list && !list.some((entry) => entry.id === event.entry.id)) {
          list.unshift(event.entry);
        }
        break;
      }
      case 'category.upserted':
        upsertBy(rawCategories.value, event.category);
        rawCategories.value.sort((a, b) => a.position - b.position || a.id - b.id);
        break;
      case 'category.deleted':
        rawCategories.value = rawCategories.value.filter((category) => category.id !== event.categoryId);
        for (const ticket of tickets.value) {
          if (ticket.categoryId === event.categoryId) {
            ticket.categoryId = null;
          }
        }
        break;
      case 'priority.upserted':
        upsertBy(rawPriorities.value, event.priority);
        rawPriorities.value.sort((a, b) => a.position - b.position || a.id - b.id);
        break;
      case 'priority.deleted':
        rawPriorities.value = rawPriorities.value.filter((priority) => priority.id !== event.priorityId);
        for (const ticket of tickets.value) {
          if (ticket.priorityId === event.priorityId) ticket.priorityId = null;
        }
        break;
      case 'component.upserted':
        upsertBy(allComponents.value, event.component);
        allComponents.value.sort((a, b) => a.position - b.position || a.id - b.id);
        break;
      case 'component.deleted':
        allComponents.value = allComponents.value.filter((component) => component.id !== event.componentId);
        for (const ticket of tickets.value) {
          if (ticket.componentIds.includes(event.componentId)) ticket.componentIds = ticket.componentIds.filter((id) => id !== event.componentId);
        }
        break;
      case 'delivery.upserted':
        upsertBy(allDeliveries.value, event.delivery);
        allDeliveries.value.sort((a, b) => a.startDate.localeCompare(b.startDate) || a.position - b.position);
        break;
      case 'delivery.deleted':
        allDeliveries.value = allDeliveries.value.filter((delivery) => delivery.id !== event.deliveryId);
        for (const ticket of tickets.value) {
          if (ticket.deliveryId === event.deliveryId) {
            ticket.deliveryId = null;
          }
          if (ticket.initialDeliveryId === event.deliveryId) {
            ticket.initialDeliveryId = null;
          }
        }
        break;
      case 'project.updated':
        project.value = event.project;
        break;
      case 'filter.saved':
        upsertSavedFilter(event.filter);
        break;
      case 'filter.deleted':
        // Qui ne le partage plus le garde pour lui.
        if (event.keepFor === null || event.keepFor !== currentUserId()) removeSavedFilter(event.filterId);
        break;
      case 'members.changed': {
        members.value = event.members;
        groups.value = event.groups;
        allUsers.value = event.users;
        // Les personnes du projet : membres directs et membres de ses groupes.
        const memberIds = new Set(event.users.map((user) => user.id));
        for (const ticket of tickets.value) {
          if (ticket.assignees.some((assignee) => !memberIds.has(assignee.userId))) {
            ticket.assignees = ticket.assignees.filter((assignee) => memberIds.has(assignee.userId));
            ticket.parts = ticket.parts.map((part) => (part.userId !== null && !memberIds.has(part.userId) ? { ...part, userId: null } : part));
          }
        }
        // Mes propres permissions ont pu changer.
        void reload();
        break;
      }
    }
  }

  realtime.on('event', (event, meta) => {
    // « Mon tableau » reçoit les évènements de tous les projets que l'on voit.
    if (meta.projectId === projectId.value || personal.value) {
      applyEvent(event, meta);
    }
  });
  realtime.on('presence', (id, list) => {
    if (id === projectId.value) {
      presence.value = list;
    }
  });
  realtime.on('revoked', (id) => {
    if (personal.value) {
      reloadPersonalSoon();
      return;
    }
    if (id === projectId.value) {
      status.value = 'revoked';
      clearData();
    }
  });
  realtime.on('resync', () => {
    if ((projectId.value !== null || personal.value) && status.value === 'ready') {
      void reload();
    }
  });

  // -------------------------------------------------------------------------------------------------------------------
  // Actions sur les tickets
  // -------------------------------------------------------------------------------------------------------------------

  function requireTicket(ticketId: number): TicketDTO {
    const ticket = ticketsById.value.get(ticketId);
    if (!ticket) {
      throw new Error(t('Ticket introuvable.'));
    }
    return ticket;
  }

  async function createTicket(input: TicketInput & { title: string }): Promise<TicketDTO> {
    // Dans « Mon tableau », un sous-ticket se crée dans le projet du ticket ouvert.
    const target = personal.value ? contextProjectId.value : projectId.value;
    if (target === null) {
      throw new Error(t('Aucun projet ouvert.'));
    }
    const { ticket } = await api.createTicket(target, input);
    upsertTicket(ticket);
    return ticket;
  }

  /** Valeurs actuelles des champs d'un patch : sert de patch inverse pour « annuler ». */
  function inversePatch(ticket: TicketDTO, patch: TicketInput): TicketInput {
    const inverse: Record<string, unknown> = {};
    for (const key of Object.keys(patch) as Array<keyof TicketInput>) {
      if (key === 'customFields') {
        // Seuls les champs modifiés reviennent à leur valeur d'avant (null : ils étaient vides).
        inverse[key] = Object.fromEntries(Object.keys(patch.customFields ?? {}).map((id) => [id, ticket.customFields[id] ?? null]));
        continue;
      }
      inverse[key] = key === 'assigneeIds' ? ticket.assignees.map((assignee) => assignee.userId) : ticket[key];
    }
    return inverse as TicketInput;
  }

  async function sendPatch(ticketId: number, patch: TicketInput): Promise<TicketDTO> {
    const ticket = requireTicket(ticketId);
    const previous = { ...ticket };
    for (const key of OPTIMISTIC_KEYS) {
      if (key in patch) {
        (ticket as unknown as Record<string, unknown>)[key] = patch[key];
      }
    }
    if (patch.status) {
      celebrate(previous.status, patch.status);
    }
    try {
      const { ticket: fresh } = await api.updateTicket(ticketId, patch);
      upsertTicket(fresh);
      return fresh;
    } catch (cause) {
      for (const key of OPTIMISTIC_KEYS) {
        if (key in patch) {
          (ticket as unknown as Record<string, unknown>)[key] = previous[key];
        }
      }
      throw cause;
    }
  }

  async function updateTicket(ticketId: number, patch: TicketInput, options: { undoable?: boolean; label?: string } = {}): Promise<TicketDTO> {
    const inverse = inversePatch(requireTicket(ticketId), patch);
    const fresh = await sendPatch(ticketId, patch);
    if (options.undoable !== false) {
      undoStack.push({
        label: options.label ?? t('Modification du ticket'),
        undo: async () => void (await sendPatch(ticketId, inverse)),
        redo: async () => void (await sendPatch(ticketId, patch)),
      });
    }
    return fresh;
  }

  function columnOf(statusKey: TicketStatus, excludeId?: number): TicketDTO[] {
    return tickets.value.filter((ticket) => ticket.status === statusKey && ticket.id !== excludeId).sort(byPosition);
  }

  function localPosition(ticketId: number, target: TicketStatus, beforeId: number | null): number {
    const siblings = columnOf(target, ticketId);
    const index = beforeId === null ? -1 : siblings.findIndex((ticket) => ticket.id === beforeId);
    if (index < 0) {
      return (siblings.at(-1)?.position ?? 0) + POSITION_STEP;
    }
    const before = siblings[index]!;
    const previous = siblings[index - 1];
    return previous ? (previous.position + before.position) / 2 : before.position - POSITION_STEP;
  }

  async function sendMove(ticketId: number, target: TicketStatus, beforeId: number | null): Promise<void> {
    const ticket = requireTicket(ticketId);
    const previous = { status: ticket.status, position: ticket.position, completedAt: ticket.completedAt };
    celebrate(previous.status, target);
    ticket.status = target;
    ticket.position = localPosition(ticketId, target, beforeId);
    try {
      const { ticket: fresh } = await api.moveTicket(ticketId, target, beforeId);
      upsertTicket(fresh);
    } catch (cause) {
      Object.assign(ticket, previous);
      throw cause;
    }
  }

  /** Déplace un ticket (colonne + rang) ; `beforeId` = ticket devant lequel l'insérer, `null` = fin de colonne. */
  async function moveTicket(ticketId: number, target: TicketStatus, requestedBeforeId: number | null, options: { undoable?: boolean } = {}): Promise<void> {
    const ticket = requireTicket(ticketId);
    // « Mon tableau » mêle les projets : on ne se range que devant un ticket du même projet (sinon en fin de colonne).
    const anchor = requestedBeforeId === null ? undefined : ticketsById.value.get(requestedBeforeId);
    const beforeId = personal.value && anchor && anchor.projectId !== ticket.projectId ? null : requestedBeforeId;
    const originColumn = columnOf(ticket.status);
    const originIndex = originColumn.findIndex((entry) => entry.id === ticketId);
    const originalBeforeId = originColumn[originIndex + 1]?.id ?? null;
    const originalStatus = ticket.status;
    if (originalStatus === target && originalBeforeId === beforeId) {
      return;
    }
    await sendMove(ticketId, target, beforeId);
    if (options.undoable !== false) {
      undoStack.push({
        label: t('Déplacement du ticket'),
        undo: async () => {
          try {
            await sendMove(ticketId, originalStatus, originalBeforeId);
          } catch (cause) {
            if (cause instanceof ApiError && cause.status === 400) {
              await sendMove(ticketId, originalStatus, null);
              return;
            }
            throw cause;
          }
        },
        redo: () => sendMove(ticketId, target, beforeId),
      });
    }
  }

  // --- Lignes d'avancement et dépendances ---

  async function addPart(ticketId: number, input: { note?: string; userId?: number | null }): Promise<void> {
    upsertTicket((await api.addPart(ticketId, input)).ticket);
  }

  /** Chaque ligne d'avancement du ticket devient un sous-ticket ; rend les sous-tickets créés. */
  async function splitParts(ticketId: number): Promise<TicketDTO[]> {
    const { ticket, children } = await api.splitParts(ticketId);
    for (const child of children) upsertTicket(child);
    upsertTicket(ticket);
    return children;
  }

  async function updatePart(ticketId: number, partId: number, patch: { note?: string; userId?: number | null; done?: boolean; progress?: number; position?: number }): Promise<void> {
    const part = requireTicket(ticketId).parts.find((entry) => entry.id === partId);
    const previous = part ? { ...part } : null;
    if (part && patch.done !== undefined) part.done = patch.done;
    if (part && patch.note !== undefined) part.note = patch.note;
    if (part && patch.progress !== undefined) {
      part.progress = patch.progress;
      part.done = patch.progress >= 100;
    }
    try {
      upsertTicket((await api.updatePart(partId, patch)).ticket);
    } catch (cause) {
      if (part && previous) Object.assign(part, previous);
      throw cause;
    }
  }

  async function deletePart(partId: number): Promise<void> {
    upsertTicket((await api.deletePart(partId)).ticket);
  }

  async function addLink(ticketId: number, targetId: number, reason: string): Promise<void> {
    upsertTicket((await api.addLink(ticketId, targetId, reason)).ticket);
  }

  async function deleteLink(linkId: number): Promise<void> {
    upsertTicket((await api.deleteLink(linkId)).ticket);
  }

  /** Dépendances d'un ticket : celles qu'il porte et celles des autres tickets qui pointent vers lui. */
  function linksOf(ticketId: number): Array<{ id: number; reason: string; other: TicketDTO; incoming: boolean }> {
    const result: Array<{ id: number; reason: string; other: TicketDTO; incoming: boolean }> = [];
    const ticket = ticketsById.value.get(ticketId);
    for (const link of ticket?.links ?? []) {
      const other = ticketsById.value.get(link.targetId);
      if (other) result.push({ id: link.id, reason: link.reason, other, incoming: false });
    }
    for (const other of tickets.value) {
      for (const link of other.links) {
        if (link.targetId === ticketId) result.push({ id: link.id, reason: link.reason, other, incoming: true });
      }
    }
    return result;
  }

  async function setWatching(ticketId: number, watch: boolean): Promise<void> {
    upsertTicket((await api.watchTicket(ticketId, watch)).ticket);
  }

  async function deleteTicket(ticketId: number): Promise<void> {
    await api.deleteTicket(ticketId);
    deletedLocally.add(ticketId);
    tickets.value = tickets.value.filter((ticket) => ticket.id !== ticketId);
  }

  /** Retire un ticket parti dans un autre projet (sans le considérer comme supprimé par un collègue). */
  function forgetTicket(ticketId: number): void {
    deletedLocally.add(ticketId);
    tickets.value = tickets.value.filter((ticket) => ticket.id !== ticketId);
  }

  /** Vrai si ce ticket a été supprimé par cet onglet (et non par un collègue). */
  function wasDeletedLocally(ticketId: number): boolean {
    return deletedLocally.has(ticketId);
  }

  // --- Commentaires et historique (chargés à l'ouverture d'un ticket) ---

  async function loadComments(ticketId: number): Promise<void> {
    comments.value[ticketId] = (await api.comments(ticketId)).comments;
  }

  async function loadHistory(ticketId: number): Promise<void> {
    history.value[ticketId] = (await api.history(ticketId)).history;
  }

  // --- Pièces jointes (chargées à l'ouverture d'un ticket) ---

  async function loadAttachments(ticketId: number): Promise<void> {
    attachments.value[ticketId] = (await api.attachments(ticketId)).attachments;
  }

  /** Envoie un fichier ; l'évènement temps réel confirme ensuite pour les collègues (l'application est idempotente). */
  async function addAttachment(ticketId: number, file: File, onProgress?: (ratio: number) => void): Promise<AttachmentDTO> {
    const attachment = await uploadAttachment(ticketId, file, onProgress);
    const list = attachments.value[ticketId];
    if (list) {
      upsertBy(list, attachment);
      patchLocal(ticketId, { attachmentCount: list.length });
    }
    return attachment;
  }

  async function addAttachmentLink(ticketId: number, input: { kind: 'url' | 'path'; target: string; name?: string }): Promise<AttachmentDTO> {
    const { attachment } = await api.addAttachmentLink(ticketId, input);
    const list = attachments.value[ticketId];
    if (list) {
      upsertBy(list, attachment);
      patchLocal(ticketId, { attachmentCount: list.length });
    }
    return attachment;
  }

  /** Remplace l'image d'une pièce jointe ; elle garde sa place dans la liste. */
  async function replaceAttachmentImage(attachment: AttachmentDTO, file: File): Promise<AttachmentDTO> {
    const { attachment: updated } = await api.replaceAttachmentImage(attachment.id, file);
    const list = attachments.value[attachment.ticketId];
    if (list) upsertBy(list, updated);
    return updated;
  }

  async function removeAttachment(attachment: AttachmentDTO): Promise<void> {
    await api.deleteAttachment(attachment.id);
    const list = attachments.value[attachment.ticketId];
    if (list) {
      const next = list.filter((entry) => entry.id !== attachment.id);
      attachments.value[attachment.ticketId] = next;
      patchLocal(attachment.ticketId, { attachmentCount: next.length });
    }
  }

  async function addComment(ticketId: number, body: string, parentId: number | null): Promise<void> {
    const { comment } = await api.addComment(ticketId, body, parentId);
    upsertComment(comment);
    noteCommentUpdate(comment);
  }

  /** Un commentaire compte comme une mise à jour de l'avancement de son auteur (rappel d'avancement). */
  function noteCommentUpdate(comment: CommentDTO): void {
    const ticket = ticketsById.value.get(comment.ticketId);
    if (ticket && comment.userId !== null) ticket.progressUpdates = withProgressUpdate(ticket.progressUpdates ?? [], comment.userId, comment.createdAt);
  }

  async function editComment(comment: CommentDTO, body: string): Promise<void> {
    upsertComment((await api.editComment(comment.id, body)).comment);
  }

  async function removeComment(comment: CommentDTO): Promise<void> {
    upsertComment((await api.deleteComment(comment.id)).comment);
  }

  // --- Configuration du projet ---

  async function updateProjectInfo(patch: { name?: string; key?: string; description?: string; archived?: boolean; settings?: Partial<ProjectSettingsDTO>; rag?: boolean }): Promise<void> {
    if (projectId.value === null) {
      return;
    }
    project.value = (await api.updateProject(projectId.value, patch)).project;
  }

  async function saveCategory(input: { name: string; color: string }, categoryId?: number): Promise<void> {
    if (projectId.value === null) {
      return;
    }
    const { category } = categoryId
      ? await api.updateCategory(projectId.value, categoryId, input)
      : await api.createCategory(projectId.value, input);
    applyEvent({ type: 'category.upserted', category }, { projectId: projectId.value, origin: clientId, actorId: null, at: '' });
  }

  async function deleteCategory(categoryId: number): Promise<void> {
    if (projectId.value === null) {
      return;
    }
    await api.deleteCategory(projectId.value, categoryId);
    applyEvent({ type: 'category.deleted', categoryId }, { projectId: projectId.value, origin: clientId, actorId: null, at: '' });
  }

  async function saveListItem(kind: ListKind, input: { name?: string; color?: string; icon?: string; position?: number }, itemId?: number): Promise<void> {
    if (projectId.value === null) {
      return;
    }
    const meta = { projectId: projectId.value, origin: clientId, actorId: null, at: '' };
    const item = itemId
      ? await api.updateListItem(projectId.value, kind, itemId, input)
      : await api.createListItem(projectId.value, kind, { name: input.name ?? '', color: input.color ?? '#64748b', icon: input.icon ?? 'pi pi-tag' });
    applyEvent(kind === 'priority' ? { type: 'priority.upserted', priority: item } : { type: 'component.upserted', component: item }, meta);
    if (input.position !== undefined) {
      // Les autres éléments ont été renumérotés côté serveur : leurs évènements arrivent aussi, on recharge l'ordre local.
      const list = kind === 'priority' ? rawPriorities.value : allComponents.value;
      const others = list.filter((entry) => entry.id !== item.id);
      others.splice(input.position, 0, item);
      others.forEach((entry, index) => (entry.position = index));
    }
  }

  async function deleteListItem(kind: ListKind, itemId: number): Promise<void> {
    if (projectId.value === null) {
      return;
    }
    await api.deleteListItem(projectId.value, kind, itemId);
    const meta = { projectId: projectId.value, origin: clientId, actorId: null, at: '' };
    applyEvent(kind === 'priority' ? { type: 'priority.deleted', priorityId: itemId } : { type: 'component.deleted', componentId: itemId }, meta);
  }

  async function saveDelivery(input: DeliveryInput, deliveryId?: number): Promise<void> {
    if (projectId.value === null) {
      return;
    }
    const { delivery } = deliveryId
      ? await api.updateDelivery(projectId.value, deliveryId, input)
      : await api.createDelivery(projectId.value, input);
    applyEvent({ type: 'delivery.upserted', delivery }, { projectId: projectId.value, origin: clientId, actorId: null, at: '' });
  }

  async function deleteDelivery(deliveryId: number): Promise<void> {
    if (projectId.value === null) {
      return;
    }
    await api.deleteDelivery(projectId.value, deliveryId);
    applyEvent({ type: 'delivery.deleted', deliveryId }, { projectId: projectId.value, origin: clientId, actorId: null, at: '' });
  }

  /** Réactions d'un ticket, aussitôt une réaction donnée ou retirée (l'évènement temps réel les confirme). */
  function setTicketReactions(ticketId: number, reactions: TicketDTO['reactions']): void {
    patchLocal(ticketId, { reactions });
  }

  return {
    setTicketReactions,
    // état
    projectId, project, settings, columns, visibleColumns, statusOrder, statusMeta, members, groups, users, categories, priorities, rawPriorities, components, deliveries, tickets, permissions, presence, status, error, flashes, comments, history, attachments,
    unseenActivity, setActivityViewOpen,
    savedFilters, upsertSavedFilter, removeSavedFilter,
    // Mon tableau
    personal, personalProjects, contextProjectId, loadPersonal, setContext,
    // index
    ticketsById, usersById, categoriesById, deliveriesById, prioritiesById, componentsById, priorityRank, currentDelivery, nextDelivery,
    progressReminders, remindersFor,
    // droits
    can, readOnly, archived,
    // cycle de vie
    load, reload, leave,
    // tickets
    createTicket, updateTicket, moveTicket, deleteTicket, forgetTicket, wasDeletedLocally,
    setWatching, addPart, splitParts, updatePart, deletePart, addLink, deleteLink, linksOf, childrenOf, fieldOn,
    loadComments, loadHistory, loadAttachments, addAttachment, addAttachmentLink, replaceAttachmentImage, removeAttachment, addComment, editComment, removeComment,
    // configuration
    updateProjectInfo, saveCategory, deleteCategory, saveListItem, deleteListItem, saveDelivery, deleteDelivery,
    // annuler / rétablir
    canUndo: undoStack.canUndo,
    canRedo: undoStack.canRedo,
    undoLabel: undoStack.undoLabel,
    redoLabel: undoStack.redoLabel,
    undo: undoStack.undo,
    redo: undoStack.redo,
  };
});
