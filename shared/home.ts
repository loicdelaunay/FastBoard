import type { TicketStatus } from './constants.ts';
import type { DocBookmarkDTO } from './docs.ts';
import type { HomeLayout } from './homeLayout.ts';
import type { NotificationDTO } from './types.ts';

/**
 * Accueil : ce qu'on a modifié récemment, ce qui nous est assigné, nos espaces et nos documents favoris, et les
 * notifications importantes (mentions et assignations non lues), pour tout retrouver d'un coup d'œil.
 */

export type FavoriteKind = 'docs' | 'boards' | 'project' | 'tests';
export const FAVORITE_KINDS: readonly FavoriteKind[] = ['docs', 'boards', 'project', 'tests'];

/** Au plus (chaque bloc de l'Accueil en montre le nombre choisi). */
export const HOME_LIMITS = {
  recent: 50,
  assigned: 50,
  notifications: 20,
} as const;

/** Espace (ou projet) mis en favori. */
export interface FavoriteSpaceDTO {
  kind: FavoriteKind;
  id: number;
  name: string;
  description: string;
  /** Clé du projet ; `null` pour un espace. */
  key: string | null;
  /** Mis en favori le. */
  createdAt: string;
}

/** Élément modifié récemment par la personne. */
export interface HomeRecentDTO {
  kind: 'note' | 'board' | 'ticket';
  /** Note, tableau ou ticket. */
  id: number;
  title: string;
  /** Espace ou projet qui le contient. */
  spaceId: number;
  spaceName: string;
  /** Clé du ticket (`WEB-12`). */
  key: string | null;
  at: string;
}

/** Ticket ouvert assigné à la personne (sa part n'est pas finie). */
export interface HomeTicketDTO {
  id: number;
  projectId: number;
  projectKey: string;
  projectName: string;
  key: string;
  title: string;
  status: TicketStatus;
  /** Nom et couleur de la colonne dans son projet (renommée, ou ajoutée au projet). */
  statusLabel: string;
  statusColor: string;
  startDate: string | null;
  endDate: string | null;
  /** Avancement de sa part (0–100). */
  progress: number;
}

export interface HomeDTO {
  recent: HomeRecentDTO[];
  assigned: HomeTicketDTO[];
  favorites: FavoriteSpaceDTO[];
  bookmarks: DocBookmarkDTO[];
  /** Mentions et assignations non lues, les plus récentes. */
  notifications: NotificationDTO[];
  unread: number;
  /** Disposition choisie de l'Accueil (celle par défaut tant qu'on ne l'a pas changée). */
  layout: HomeLayout;
}
