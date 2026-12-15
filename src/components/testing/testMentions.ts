import type { ComputedRef, InjectionKey } from 'vue';
import { docFileIcon } from '@shared/docs';
import type { MentionExtra } from '@/utils/mentionSources';

/**
 * Ce que `@` propose en plus dans les textes d'une procédure ouverte : ses pièces jointes. L'éditeur les fournit, chaque
 * champ de texte de la procédure les lit.
 */
export const TEST_MENTION_EXTRA: InjectionKey<ComputedRef<MentionExtra[]>> = Symbol('test-mention-extra');

/** Lien vers une pièce jointe d'une procédure : son icône, et il s'ouvre (PDF) ou se télécharge dans un autre onglet. */
export function decorateTestFiles(html: string): string {
  if (!html.includes('/api/test-assets/')) return html;
  const box = document.createElement('div');
  box.innerHTML = html;
  for (const link of box.querySelectorAll<HTMLAnchorElement>('a[href^="/api/test-assets/"]')) {
    link.classList.add('md-attachment');
    link.target = '_blank';
    link.rel = 'noopener';
    link.insertAdjacentHTML('afterbegin', `<i class="${docFileIcon(link.textContent ?? '')}" aria-hidden="true"></i>`);
  }
  return box.innerHTML;
}
