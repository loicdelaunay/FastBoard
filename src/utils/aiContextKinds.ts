import type { AiContextKind } from '@shared/ai';

/**
 * Éléments du contexte de l'assistant : icône de chaque type, et couleur de son module (celle de la barre latérale et
 * du rond des onglets) : projets et tickets, documentation, tableaux blancs, tests.
 */
export const CONTEXT_ICONS: Record<AiContextKind, string> = {
  project: 'pi pi-folder',
  ticket: 'pi pi-ticket',
  space: 'pi pi-book',
  note: 'pi pi-file',
  board: 'pi pi-objects-column',
  test: 'pi pi-verified',
  campaign: 'pi pi-flag',
};

export const CONTEXT_COLORS: Record<AiContextKind, string> = {
  project: 'var(--fb-module-projects)',
  ticket: 'var(--fb-module-projects)',
  space: 'var(--fb-module-docs)',
  note: 'var(--fb-module-docs)',
  board: 'var(--fb-module-boards)',
  test: 'var(--fb-module-tests)',
  campaign: 'var(--fb-module-tests)',
};
