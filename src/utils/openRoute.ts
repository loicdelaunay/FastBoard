import type { Directive } from 'vue';
import type { RouteLocationRaw } from 'vue-router';
import { api } from '@/api';
import router from '@/router';
import { t } from '@/i18n';
import { notifyError } from '@/utils/notify';

/**
 * Ouvrir à part : Ctrl ou Cmd clic, ou clic molette (bouton du milieu), ouvre la page dans un autre onglet du
 * navigateur, comme sur un lien ; un clic simple navigue dans l'onglet en cours.
 */
export function opensNewTab(event?: Event | null): boolean {
  const mouse = event as MouseEvent | null | undefined;
  return Boolean(mouse && (mouse.ctrlKey || mouse.metaKey || mouse.button === 1));
}

/** Ouvre une page de l'application dans un autre onglet du navigateur. */
export function openInNewTab(to: RouteLocationRaw): void {
  window.open(router.resolve(to).href, '_blank', 'noopener');
}

/** Ouvre une page : dans un autre onglet avec Ctrl / Cmd clic ou clic molette, sinon dans l'onglet en cours. */
export function openRoute(to: RouteLocationRaw, event?: Event | null): void {
  if (opensNewTab(event)) openInNewTab(to);
  else void router.push(to);
}

/** Pages qu'on ouvre souvent depuis une liste de liens. */
export const boardRoute = (boardId: number): RouteLocationRaw => ({ name: 'board-file', params: { boardId } });
export const noteRoute = (nodeId: number): RouteLocationRaw => ({ name: 'doc-file', params: { nodeId } });
/** Page d'un espace (documentation, tableaux blancs, tests) ou d'un projet. */
export const spaceRoute = (kind: 'docs' | 'boards' | 'tests' | 'project', spaceId: number): RouteLocationRaw =>
  kind === 'docs' ? { name: 'doc-space', params: { spaceId } } : kind === 'boards' ? { name: 'board-space', params: { spaceId } } : kind === 'tests' ? { name: 'test-space', params: { spaceId } } : `/p/${spaceId}`;
export const ticketRoute = (ticket: { id: number; projectId: number }): RouteLocationRaw => ({ name: 'project', params: { projectId: ticket.projectId }, query: { ticket: String(ticket.id) } });

/** Ouvre un ticket, connu par son seul identifiant, dans un autre onglet du navigateur. */
export async function openTicketInNewTab(ticketId: number): Promise<void> {
  try {
    openInNewTab(ticketRoute((await api.ticket(ticketId)).ticket));
  } catch (error) {
    notifyError(error, t('Ticket inaccessible'));
  }
}

type Target = RouteLocationRaw | null | undefined;
interface Wired {
  to: Target;
  click: (event: MouseEvent) => void;
  aux: (event: MouseEvent) => void;
  down: (event: MouseEvent) => void;
}
const wired = new WeakMap<HTMLElement, Wired>();

/**
 * `v-open-route="page"` : sur un bouton qui ouvre une page, Ctrl / Cmd clic et clic molette l'ouvrent dans un autre
 * onglet du navigateur, sans passer par son clic habituel (qui reste celui d'un clic simple). Les écouteurs sont posés
 * en capture : ils passent avant le `@click` du bouton et de ce qu'il contient.
 */
export const vOpenRoute: Directive<HTMLElement, Target> = {
  mounted(element, binding) {
    const state: Wired = {
      to: binding.value,
      click: (event) => {
        if (!state.to || !(event.ctrlKey || event.metaKey)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        openInNewTab(state.to);
      },
      aux: (event) => {
        if (!state.to || event.button !== 1) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        openInNewTab(state.to);
      },
      // Pas de défilement automatique du navigateur au clic molette.
      down: (event) => {
        if (state.to && event.button === 1) event.preventDefault();
      },
    };
    element.addEventListener('click', state.click, true);
    element.addEventListener('auxclick', state.aux, true);
    element.addEventListener('mousedown', state.down, true);
    wired.set(element, state);
  },
  updated(element, binding) {
    const state = wired.get(element);
    if (state) state.to = binding.value;
  },
  unmounted(element) {
    const state = wired.get(element);
    if (!state) return;
    element.removeEventListener('click', state.click, true);
    element.removeEventListener('auxclick', state.aux, true);
    element.removeEventListener('mousedown', state.down, true);
    wired.delete(element);
  },
};
