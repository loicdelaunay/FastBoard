import { computed, onBeforeUnmount, shallowReactive, watch } from 'vue';
import type { RouteLocationNormalizedLoaded, Router } from 'vue-router';
import { t } from '@/i18n';
import { useAppStore } from '@/stores/app';
import { useAuthStore } from '@/stores/auth';

/**
 * Titre de l'onglet du navigateur : le nom de ce qu'on regarde (ticket, note, tableau blanc, procédure de test…) puis
 * celui de l'application, pour retrouver un onglet parmi d'autres. Avec l'option « Rond de couleur » (Apparence, par
 * compte), un rond de la couleur du module précède le nom et se pose sur l'icône de l'onglet.
 */

/** Module de l'élément : sa couleur (celle de la barre latérale) et le rond qui la rend dans un titre. */
export type TabKind = 'projects' | 'docs' | 'boards' | 'tests';
export const TAB_KINDS: Record<TabKind, { color: string; emoji: string; label: string }> = {
  projects: { color: '#3b82f6', emoji: '🔵', label: 'Projets et tickets' },
  docs: { color: '#10b981', emoji: '🟢', label: 'Documentation' },
  boards: { color: '#f59e0b', emoji: '🟠', label: 'Tableaux blancs' },
  tests: { color: '#8b5cf6', emoji: '🟣', label: 'Tests' },
};

export interface TabTitle {
  label: string;
  kind: TabKind | null;
}

interface Entry {
  read: () => TabTitle | null;
}

/** Titres demandés par les écrans ouverts : le dernier monté qui a un nom l'emporte (un ticket sur son projet). */
const entries = shallowReactive<Entry[]>([]);

/** À appeler dans le `setup` d'un écran : son titre suit `read` tant qu'il est affiché (`null` : il laisse la main). */
export function useTabTitle(read: () => TabTitle | null): void {
  const entry: Entry = { read };
  entries.push(entry);
  onBeforeUnmount(() => {
    const index = entries.indexOf(entry);
    if (index >= 0) entries.splice(index, 1);
  });
}

/** Pages sans élément : leur nom, et leur module s'il y en a un. */
function routeTitle(route: RouteLocationNormalizedLoaded): TabTitle | null {
  const name = String(route.name ?? '');
  if (name === 'home') return { label: t('Accueil'), kind: null };
  if (name.startsWith('my-')) return { label: t('Mon tableau'), kind: 'projects' };
  if (name === 'projects') return { label: t('Projets'), kind: 'projects' };
  if (name === 'docs') return { label: t('Documentation'), kind: 'docs' };
  if (name === 'boards') return { label: t('Tableaux blancs'), kind: 'boards' };
  if (name === 'tests') return { label: t('Tests'), kind: 'tests' };
  if (name === 'search') return { label: t('Recherche'), kind: null };
  if (name === 'notifications') return { label: t('Notifications'), kind: null };
  if (name === 'groups') return { label: t('Groupes'), kind: null };
  if (name === 'assistant') return { label: t('Assistant IA'), kind: null };
  if (name.startsWith('admin')) return { label: t('Administration'), kind: null };
  return null;
}

/** Icône de l'onglet avec un rond de couleur en bas à droite (mise en cache par logo et couleur). */
const badges = new Map<string, Promise<string>>();
function badgeIcon(logo: string, color: string): Promise<string> {
  const key = `${logo}|${color}`;
  let made = badges.get(key);
  if (!made) {
    made = (async () => {
      const size = 64;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext('2d');
      if (!context) return logo;
      try {
        const image = new Image();
        image.src = logo;
        await image.decode();
        context.drawImage(image, 0, 0, size, size);
      } catch {
        // Logo illisible : le rond seul, plus grand.
        context.beginPath();
        context.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2);
        context.fillStyle = color;
        context.fill();
        return canvas.toDataURL('image/png');
      }
      const radius = 15;
      const center = size - radius - 1;
      context.beginPath();
      context.arc(center, center, radius, 0, Math.PI * 2);
      context.fillStyle = '#ffffff';
      context.fill();
      context.beginPath();
      context.arc(center, center, radius - 4, 0, Math.PI * 2);
      context.fillStyle = color;
      context.fill();
      return canvas.toDataURL('image/png');
    })();
    badges.set(key, made);
  }
  return made;
}

/** À appeler une fois, Pinia et le routeur prêts : tient le titre et l'icône de l'onglet à jour. */
export function startTabTitle(router: Router): void {
  const app = useAppStore();
  const auth = useAuthStore();
  const current = computed<TabTitle | null>(() => {
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const title = entries[index]!.read();
      if (title?.label.trim()) return title;
    }
    return routeTitle(router.currentRoute.value);
  });
  const dot = computed(() => auth.user?.appearance.tabDot === true);
  let generation = 0;
  watch(
    [current, () => app.name, () => app.logoUrl, dot],
    ([title, name, logo, withDot]) => {
      const kind = withDot && title?.kind ? TAB_KINDS[title.kind] : null;
      document.title = title ? `${kind ? `${kind.emoji} ` : ''}${title.label.trim()} · ${name}` : name;
      const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (!icon) return;
      const mine = ++generation;
      if (!kind) {
        icon.href = logo;
        icon.type = logo.endsWith('.svg') ? 'image/svg+xml' : 'image/png';
        return;
      }
      void badgeIcon(logo, kind.color).then((url) => {
        if (mine !== generation) return;
        icon.href = url;
        icon.type = 'image/png';
      });
    },
    { immediate: true },
  );
}
