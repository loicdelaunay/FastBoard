/**
 * Vue en graphe, comme celle d'Obsidian : les notes, tickets, tableaux blancs et procédures de test sont des points, leurs
 * liens des traits.
 * Le graphe d'un espace (documentation, tableaux blancs, tests, projet) montre tout ce qu'il contient et ce que cela cite
 * ailleurs ; le graphe local d'un élément montre ses voisins, jusqu'à trois pas. Toujours limité à ce que la personne
 * peut voir.
 */

import type { TicketStatus } from './constants.ts';
import type { TestProcedureStatus } from './testing.ts';

/** Un élément (graphe local) ou un espace (graphe de l'espace). */
export const GRAPH_SCOPES = ['doc', 'ticket', 'board', 'test', 'docSpace', 'boardSpace', 'testSpace', 'project'] as const;
export type GraphScope = (typeof GRAPH_SCOPES)[number];

export type GraphNodeKind = 'doc' | 'ticket' | 'board' | 'test';

/**
 * Nature d'un lien : `link` lien Markdown ou `[[wiki]]` entre notes, `mention` mention `@`, `embed` Fast Element d'un
 * tableau, `dependency` dépendance entre tickets, `parent` sous-ticket vers son parent, `covers` procédure de test vers
 * le ticket (exigence) qu'elle couvre.
 */
export type GraphEdgeKind = 'link' | 'mention' | 'embed' | 'dependency' | 'parent' | 'covers';

export interface GraphNodeDTO {
  /** `doc:12`, `ticket:4`, `board:7`, `test:3`. */
  id: string;
  kind: GraphNodeKind;
  refId: number;
  title: string;
  /** Espace ou projet de l'élément. */
  group: string;
  /** `docSpace:3`, `boardSpace:2`, `testSpace:5`, `project:1`. */
  groupId: string;
  /** Clé lisible d'un ticket (`APP-12`). */
  key?: string;
  status?: TicketStatus;
  /** État de rédaction d'une procédure de test. */
  testStatus?: TestProcedureStatus;
  /** Faux pour un voisin hors de l'espace demandé. */
  inScope: boolean;
}

export interface GraphEdgeDTO {
  source: string;
  target: string;
  kind: GraphEdgeKind;
}

export interface GraphDTO {
  scope: GraphScope;
  /** Point de départ d'un graphe local. */
  rootId: string | null;
  /** Nom de l'élément ou de l'espace. */
  title: string;
  nodes: GraphNodeDTO[];
  edges: GraphEdgeDTO[];
  /** Vrai si des points ont été laissés de côté (les moins reliés), au-delà de `GRAPH_LIMITS.nodes`. */
  truncated: boolean;
}

export const GRAPH_LIMITS = {
  /** Au-delà, le dessin n'apprend plus rien et devient lent. */
  nodes: 800,
  /** Pas du graphe local. */
  maxDepth: 3,
} as const;

export const graphNodeId = (kind: GraphNodeKind, id: number): string => `${kind}:${id}`;
