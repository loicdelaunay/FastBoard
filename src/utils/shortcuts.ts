interface ShortcutEvent {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  getModifierState(key: string): boolean;
}

export function isSearchShortcut(event: ShortcutEvent): boolean {
  return event.ctrlKey !== event.metaKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k';
}

export const LINK_SHORTCUT = 'Ctrl+Alt+K';

/** Raccourci de la barre Markdown correspondant à la frappe, le cas échéant. */
export function markdownShortcut(event: ShortcutEvent): string | null {
  if (event.shiftKey || event.ctrlKey === event.metaKey) return null;
  const key = event.key.toLowerCase();
  if (event.altKey) {
    // Sur Mac, Option peut changer le caractère et Cmd + Option + K ouvre la console de Firefox.
    const isK = key === 'k' || (event.code === 'KeyK' && !event.getModifierState('AltGraph'));
    return event.ctrlKey && isK ? LINK_SHORTCUT : null;
  }
  return key === 'b' || key === 'i' ? `Ctrl+${key.toUpperCase()}` : null;
}
