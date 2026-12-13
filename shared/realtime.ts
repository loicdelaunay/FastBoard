/** Protocole WebSocket (JSON). */

import type { BoardNodeDTO } from './boards.ts';
import type { ProjectGroupDTO } from './groups.ts';
import type { NotificationLevel } from './constants.ts';
import type { DocNodeDTO } from './docs.ts';
import type { DocCommentDTO } from './docComments.ts';
import type { SnapshotKind } from './snapshots.ts';
import type { FavoriteSpaceDTO } from './home.ts';
import type { HomeLayout } from './homeLayout.ts';
import type { SavedFilterDTO } from './ticketFilters.ts';
import type { ReactionDTO } from './reactions.ts';
import type { TestCommentDTO, TestNodeDTO, TestOp, TestPresenceDTO, TestResultDTO, TestRunDTO } from './testing.ts';
import type { NotificationCategory, NotificationCounts } from './notificationCategories.ts';
import type {
  ActivityCommentDTO,
  ActivityDTO,
  AppInfoDTO,
  NotificationDTO,
  AttachmentDTO,
  CategoryDTO,
  CommentDTO,
  ComponentDTO,
  PriorityDTO,
  DeliveryDTO,
  HistoryEntryDTO,
  ProjectDTO,
  ProjectMemberDTO,
  TicketDTO,
  UserSummaryDTO,
} from './types.ts';

export type ProjectEvent =
  | { type: 'ticket.created'; ticket: TicketDTO }
  | { type: 'ticket.updated'; ticket: TicketDTO }
  | { type: 'ticket.deleted'; ticketId: number }
  | { type: 'tickets.reordered'; positions: Array<{ id: number; position: number }> }
  | { type: 'comment.created'; comment: CommentDTO; commentCount: number }
  | { type: 'comment.updated'; comment: CommentDTO; commentCount: number }
  | { type: 'comment.deleted'; comment: CommentDTO; commentCount: number }
  | { type: 'attachment.created'; attachment: AttachmentDTO; attachmentCount: number }
  | { type: 'attachment.deleted'; attachment: AttachmentDTO; attachmentCount: number }
  /** Image d'une pièce jointe remplacée : même pièce jointe (même place), nouveau fichier. */
  | { type: 'attachment.updated'; attachment: AttachmentDTO; attachmentCount: number }
  | { type: 'history.created'; entry: HistoryEntryDTO }
  | { type: 'activity.created'; activity: ActivityDTO }
  /** Commentaire ajouté, modifié ou supprimé sur un évènement du journal. */
  | { type: 'activity.comment'; comment: ActivityCommentDTO }
  | { type: 'category.upserted'; category: CategoryDTO }
  | { type: 'category.deleted'; categoryId: number }
  | { type: 'priority.upserted'; priority: PriorityDTO }
  | { type: 'priority.deleted'; priorityId: number }
  | { type: 'component.upserted'; component: ComponentDTO }
  | { type: 'component.deleted'; componentId: number }
  | { type: 'delivery.upserted'; delivery: DeliveryDTO }
  | { type: 'delivery.deleted'; deliveryId: number }
  | { type: 'project.updated'; project: ProjectDTO }
  /** `members` : membres directs ; `groups` : groupes ajoutés ; `users` : toutes les personnes qui ont accès. */
  | { type: 'members.changed'; members: ProjectMemberDTO[]; groups: ProjectGroupDTO[]; users: UserSummaryDTO[] }
  /** Filtre enregistré partagé avec le projet (créé, modifié, ou qui vient d'être partagé). */
  | { type: 'filter.saved'; filter: SavedFilterDTO }
  /** Filtre partagé supprimé, ou qui ne l'est plus : `keepFor` est son auteur, qui le garde pour lui. */
  | { type: 'filter.deleted'; filterId: number; keepFor: number | null }
  /** Réactions emoji d'un ticket, après un ajout ou un retrait. */
  | { type: 'reactions.changed'; ticketId: number; reactions: ReactionDTO[] };

export interface PresenceUser {
  userId: number;
  /** Tickets actuellement ouverts par cet utilisateur (un par onglet au plus). */
  ticketIds: number[];
  /** Vues consultées (analyzer, list, kanban, gantt…). */
  views: string[];
}

export type ServerMessage =
  | { t: 'hello'; userId: number }
  | { t: 'subscribed'; projectId: number }
  | { t: 'presence'; projectId: number; users: PresenceUser[] }
  | { t: 'event'; projectId: number; event: ProjectEvent; origin: string | null; actorId: number | null; at: string }
  /** Le profil ou les permissions de l'utilisateur ont changé : recharger `/api/me`. */
  | { t: 'me.refresh' }
  /** La liste des projets accessibles a changé. */
  | { t: 'projects.refresh' }
  /** La liste des espaces (documentation, tableaux blancs) accessibles a changé : un groupe a été ajouté ou retiré. */
  | { t: 'spaces.refresh' }
  /** Un groupe a été créé, modifié ou supprimé : la liste des groupes se relit. */
  | { t: 'groups.changed' }
  /** L'accès à un projet a été retiré (ou le projet supprimé). */
  | { t: 'project.revoked'; projectId: number }
  /** Nom, logo ou message de maintenance de l'application modifiés. */
  | { t: 'app'; app: AppInfoDTO }
  /** Nouvelle notification pour l'utilisateur connecté. */
  | { t: 'notification'; notification: NotificationDTO; unread: number; counts: NotificationCounts }
  /** Notifications lues (depuis un autre onglet). */
  | { t: 'notifications.read'; unread: number; counts: NotificationCounts; ids: number[] | null; category: NotificationCategory | null }
  /** Notifications effacées (depuis un autre onglet ou par l'API). */
  | { t: 'notifications.removed'; ids: number[]; unread: number; counts: NotificationCounts }
  /** Niveau de notification d'un projet modifié (depuis un autre onglet ou par l'API). */
  | { t: 'notifications.settings'; projectId: number; level: NotificationLevel }
  /** Arborescence d'un espace de documentation modifiée. */
  | { t: 'docs.tree'; spaceId: number; nodes: DocNodeDTO[]; templates: DocNodeDTO[] }
  /** Rôle changé dans un espace : relire ses droits. */
  | { t: 'docs.access'; spaceId: number }
  /** Accès à un espace retiré (ou espace supprimé). */
  | { t: 'docs.revoked'; spaceId: number }
  /** Commentaires d'une note de l'espace, après un ajout, une réponse ou une suppression. */
  | { t: 'docs.comments'; spaceId: number; nodeId: number; comments: DocCommentDTO[] }
  /** Réactions emoji d'une note, après un ajout ou un retrait. */
  | { t: 'docs.reactions'; spaceId: number; nodeId: number; reactions: ReactionDTO[] }
  /** Réponse à `doc.join` : ce qui manque au client, et ce que le serveur connaît déjà. */
  | { t: 'doc.sync'; nodeId: number; update: string; stateVector: string; canWrite: boolean; awareness: string | null }
  /** Modification du texte (Yjs, base64). */
  | { t: 'doc.update'; nodeId: number; update: string }
  /** Curseurs et sélections des participants (Yjs, base64). */
  | { t: 'doc.awareness'; nodeId: number; update: string }
  | { t: 'doc.saved'; nodeId: number; at: string }
  /** Fichier supprimé, accès retiré pendant l'édition, ou fichier déplacé vers un autre espace (`spaceId` : celui d'arrivée). */
  | { t: 'doc.closed'; nodeId: number; reason: 'deleted' | 'revoked' | 'moved'; spaceId?: number }
  /** Arborescence d'un espace de tableaux blancs modifiée. */
  | { t: 'boards.tree'; spaceId: number; nodes: BoardNodeDTO[] }
  /** Rôle ou réglages changés dans un espace de tableaux : relire ses droits. */
  | { t: 'boards.access'; spaceId: number }
  | { t: 'boards.revoked'; spaceId: number }
  /** Réactions emoji d'un tableau blanc, après un ajout ou un retrait. */
  | { t: 'boards.reactions'; spaceId: number; boardId: number; reactions: ReactionDTO[] }
  /** Réponse à `board.join` : ce qui manque au client, et ce que le serveur connaît déjà. */
  | { t: 'board.sync'; boardId: number; update: string; stateVector: string; canWrite: boolean; awareness: string | null }
  | { t: 'board.update'; boardId: number; update: string }
  | { t: 'board.awareness'; boardId: number; update: string }
  | { t: 'board.saved'; boardId: number; at: string }
  /** `changed` : les droits ont changé, se raccorder ; `moved` : tableau déplacé vers un autre espace (`spaceId`). */
  | { t: 'board.closed'; boardId: number; reason: 'deleted' | 'revoked' | 'changed' | 'moved'; spaceId?: number }
  /** Arborescence d'un espace de tests modifiée. */
  | { t: 'tests.tree'; spaceId: number; nodes: TestNodeDTO[] }
  /** Rôle ou réglages changés dans un espace de tests : relire ses droits. */
  | { t: 'tests.access'; spaceId: number }
  | { t: 'tests.revoked'; spaceId: number }
  /**
   * Opérations appliquées à une procédure (`revision` : celle d'après). Le client les applique s'il en est à
   * `revision - 1`, sinon il relit la procédure. `replaced` : tout le contenu a changé (restauration, import) : la relire.
   */
  | { t: 'tests.ops'; spaceId: number; nodeId: number; revision: number; ops: TestOp[]; replaced?: boolean; actorId: number | null; origin: string | null }
  /** Qui modifie quoi dans l'espace (procédure et chapitre ou étape en cours d'édition). */
  | { t: 'tests.presence'; spaceId: number; editors: TestPresenceDTO[] }
  /** Campagnes de l'espace créées, modifiées ou supprimées : leur liste se relit. */
  | { t: 'tests.campaigns'; spaceId: number }
  /** Exécution créée ou modifiée (`results` : ceux qui viennent de changer), ou supprimée (`deleted`). */
  | { t: 'tests.run'; spaceId: number; run: TestRunDTO; results?: TestResultDTO[]; deleted?: boolean }
  /** Commentaires d'une procédure, après un ajout, une réponse, une résolution ou une suppression. */
  | { t: 'tests.comments'; spaceId: number; nodeId: number; comments: TestCommentDTO[] }
  /** Réactions emoji d'une procédure, après un ajout ou un retrait. */
  | { t: 'tests.reactions'; spaceId: number; nodeId: number; reactions: ReactionDTO[] }
  /** Espaces favoris de la personne changés (depuis un autre onglet ou par l'API). */
  | { t: 'favorites.changed'; favorites: FavoriteSpaceDTO[] }
  /** Disposition de l'Accueil de la personne changée (depuis un autre onglet ou par l'API). */
  | { t: 'homeLayout.changed'; layout: HomeLayout }
  /** Étiquettes d'un espace (ou d'un projet) posées ou retirées : leur liste se relit. */
  | { t: 'snapshots.changed'; kind: SnapshotKind; spaceId: number }
  | { t: 'pong' }
  | { t: 'error'; message: string };

export type ClientMessage =
  | { t: 'subscribe'; projectId: number }
  /** « Mon tableau » : les évènements de tous les projets que l'on voit (le client garde ce qui le concerne). */
  | { t: 'subscribe.mine' }
  | { t: 'unsubscribe' }
  | { t: 'presence'; ticketId: number | null; view: string }
  | { t: 'ping' }
  /** Suit l'arborescence d'un espace (`null` : plus aucun). */
  | { t: 'docs.watch'; spaceId: number | null }
  | { t: 'doc.join'; nodeId: number; stateVector: string }
  | { t: 'doc.update'; nodeId: number; update: string }
  | { t: 'doc.awareness'; nodeId: number; update: string }
  | { t: 'doc.leave'; nodeId: number }
  /** Suit l'arborescence d'un espace de tableaux (`null` : plus aucun). */
  | { t: 'boards.watch'; spaceId: number | null }
  /** `share` : accès par le lien de partage du tableau (mot de passe déjà vérifié : `token`). */
  | { t: 'board.join'; boardId: number; stateVector: string; share?: { slug: string; token: string | null } }
  | { t: 'board.update'; boardId: number; update: string }
  | { t: 'board.awareness'; boardId: number; update: string }
  | { t: 'board.leave'; boardId: number }
  /** Suit un espace de tests : son arbre, ses procédures, ses campagnes (`null` : plus aucun). */
  | { t: 'tests.watch'; spaceId: number | null }
  /** Ce que la personne modifie dans l'espace suivi : une procédure et son chapitre, son étape ou `meta` (`null` : rien). */
  | { t: 'tests.focus'; nodeId: number | null; target: string | null };
