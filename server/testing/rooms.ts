import type { ReactionDTO } from '../../shared/reactions.ts';
import type { ClientMessage, ServerMessage } from '../../shared/realtime.ts';
import { TEST_ID, type TestCommentDTO, type TestOp, type TestPresenceDTO, type TestResultDTO, type TestRunDTO } from '../../shared/testing.ts';
import type { Actor, AppContext } from '../context.ts';
import type { DocPeer } from '../docs/collab.ts';
import { getAuthUser } from '../services/access.ts';
import { listTestNodes, testRole, testsEnabled } from './store.ts';

/**
 * Temps réel du module Tests : chaque connexion suit au plus un espace (son arbre, ses procédures, ses campagnes) et
 * dit ce qu'elle modifie. Toutes les modifications passent par l'API REST ; elles repartent d'ici vers ceux qui suivent
 * l'espace. Une procédure se modifie item par item : chacun voit qui édite quel chapitre ou quelle étape.
 */
export class TestRooms {
  readonly #ctx: AppContext;
  /** Espace suivi par chaque connexion. */
  readonly #watching = new Map<DocPeer, number>();
  /** Ce que chaque connexion modifie (procédure et cible). */
  readonly #focus = new Map<DocPeer, { nodeId: number | null; target: string | null }>();

  constructor(ctx: AppContext) {
    this.#ctx = ctx;
  }

  stats(): { peers: number } {
    return { peers: this.#watching.size };
  }

  onMessage(peer: DocPeer, message: Extract<ClientMessage, { t: `tests.${string}` }>): void {
    if (message.t === 'tests.watch') this.#watch(peer, message.spaceId);
    else if (message.t === 'tests.focus') this.#setFocus(peer, message.nodeId, message.target);
  }

  drop(peer: DocPeer): void {
    const spaceId = this.#watching.get(peer);
    this.#watching.delete(peer);
    const hadFocus = this.#focus.delete(peer);
    if (spaceId !== undefined && hadFocus) this.#publishPresence(spaceId);
  }

  #roleOf(peer: DocPeer, spaceId: number) {
    const user = getAuthUser(this.#ctx.db, peer.userId);
    return user?.isActive && testsEnabled(this.#ctx.db) ? testRole(this.#ctx.db, user, spaceId) : null;
  }

  #peers(spaceId: number): DocPeer[] {
    return [...this.#watching].filter(([, id]) => id === spaceId).map(([peer]) => peer);
  }

  #watch(peer: DocPeer, spaceId: unknown): void {
    const previous = this.#watching.get(peer);
    this.#watching.delete(peer);
    const hadFocus = this.#focus.delete(peer);
    if (previous !== undefined && hadFocus) this.#publishPresence(previous);
    if (peer.guest || typeof spaceId !== 'number' || !this.#roleOf(peer, spaceId)) return;
    this.#watching.set(peer, spaceId);
    // Qui modifie déjà quoi : la nouvelle venue le voit tout de suite.
    peer.send({ t: 'tests.presence', spaceId, editors: this.#editors(spaceId) });
  }

  #setFocus(peer: DocPeer, nodeId: unknown, target: unknown): void {
    const spaceId = this.#watching.get(peer);
    if (spaceId === undefined || peer.readOnly) return;
    const next = {
      nodeId: typeof nodeId === 'number' && Number.isInteger(nodeId) ? nodeId : null,
      target: typeof target === 'string' && (target === 'meta' || TEST_ID.test(target)) ? target : null,
    };
    const current = this.#focus.get(peer);
    if (current && current.nodeId === next.nodeId && current.target === next.target) return;
    if (next.nodeId === null) this.#focus.delete(peer);
    else this.#focus.set(peer, next);
    this.#publishPresence(spaceId);
  }

  #editors(spaceId: number): TestPresenceDTO[] {
    return this.#peers(spaceId).flatMap((peer) => {
      const focus = this.#focus.get(peer);
      return focus ? [{ userId: peer.userId, nodeId: focus.nodeId, target: focus.target }] : [];
    });
  }

  #publishPresence(spaceId: number): void {
    this.#send(spaceId, { t: 'tests.presence', spaceId, editors: this.#editors(spaceId) });
  }

  #send(spaceId: number, message: ServerMessage): void {
    for (const peer of this.#peers(spaceId)) peer.send(message);
  }

  publishTree(spaceId: number): void {
    if (!this.#peers(spaceId).length) return;
    this.#send(spaceId, { t: 'tests.tree', spaceId, nodes: listTestNodes(this.#ctx.db, spaceId) });
  }

  publishOps(spaceId: number, nodeId: number, revision: number, ops: readonly TestOp[], actor: Actor): void {
    this.#send(spaceId, { t: 'tests.ops', spaceId, nodeId, revision, ops: [...ops], actorId: actor.userId, origin: actor.origin });
  }

  publishReplace(spaceId: number, nodeId: number, revision: number, actor: Actor): void {
    this.#send(spaceId, { t: 'tests.ops', spaceId, nodeId, revision, ops: [], replaced: true, actorId: actor.userId, origin: actor.origin });
  }

  publishCampaigns(spaceId: number): void {
    this.#send(spaceId, { t: 'tests.campaigns', spaceId });
  }

  publishRun(spaceId: number, run: TestRunDTO, results?: TestResultDTO[], deleted = false): void {
    this.#send(spaceId, { t: 'tests.run', spaceId, run, ...(results ? { results } : {}), ...(deleted ? { deleted } : {}) });
  }

  publishComments(spaceId: number, nodeId: number, comments: TestCommentDTO[]): void {
    this.#send(spaceId, { t: 'tests.comments', spaceId, nodeId, comments });
  }

  publishReactions(spaceId: number, nodeId: number, reactions: ReactionDTO[]): void {
    this.#send(spaceId, { t: 'tests.reactions', spaceId, nodeId, reactions });
  }

  /** Espace supprimé : ceux qui le suivent en sortent. */
  closeSpace(spaceId: number): void {
    for (const peer of this.#peers(spaceId)) {
      peer.send({ t: 'tests.revoked', spaceId });
      this.#watching.delete(peer);
      this.#focus.delete(peer);
    }
  }

  /** Rôle changé pour une personne : elle relit ses droits, ou sort de l'espace si elle n'y a plus accès. */
  refreshAccess(spaceId: number, userId: number): void {
    let changed = false;
    for (const peer of this.#peers(spaceId).filter((entry) => entry.userId === userId)) {
      if (this.#roleOf(peer, spaceId)) {
        peer.send({ t: 'tests.access', spaceId });
        continue;
      }
      peer.send({ t: 'tests.revoked', spaceId });
      this.#watching.delete(peer);
      changed = this.#focus.delete(peer) || changed;
    }
    if (changed) this.#publishPresence(spaceId);
  }

  refreshSpace(spaceId: number): void {
    this.#send(spaceId, { t: 'tests.access', spaceId });
  }

  closeAllSpaces(): void {
    for (const spaceId of new Set(this.#watching.values())) this.closeSpace(spaceId);
  }

  close(): void {
    this.#watching.clear();
    this.#focus.clear();
  }
}
