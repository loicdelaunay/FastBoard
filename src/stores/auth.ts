import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import type { MeDTO } from '@shared/types';
import { api } from '@/api';
import { ApiError, setCurrentUserId } from '@/api/http';
import { realtime } from '@/realtime/socket';
import { clearOffline, offlineKey, readOffline, writeOffline } from '@/offline/cache';
import type { Locale } from '@shared/locales';
import { currentLocale, rememberLocale } from '@/i18n';
import type { AppearanceDTO } from '@shared/themes';
import { applyFonts, applyReading, applySpellcheck, applyTheme, customThemes } from '@/theme/themeManager';

export const useAuthStore = defineStore('auth', () => {
  const user = ref<MeDTO | null>(null);
  const ready = ref(false);
  /** La session n'a pas pu être vérifiée faute de réseau (application installée ouverte hors connexion). */
  const offline = ref(false);
  const isAuthenticated = computed(() => user.value !== null);

  function can(permission: string): boolean {
    const granted = user.value?.permissions ?? [];
    return granted.includes('*') || granted.includes(permission);
  }

  const canAdmin = computed(
    () => can('admin.access') && ['users.view', 'users.create', 'users.edit', 'roles.manage', 'tokens.manage', 'monitoring.view', 'logs.view', 'backups.manage', 'system.manage', 'settings.manage', 'ai.manage'].some((permission) => can(permission)),
  );

  function setUser(next: MeDTO | null): void {
    user.value = next;
    setCurrentUserId(next?.id ?? null);
    if (next) {
      customThemes.value = next.appearance.customThemes;
      applyFonts(next.appearance.fonts);
      applyTheme(next.theme);
      applyReading(next.appearance.reading);
      applySpellcheck(next.appearance.spellcheck);
      // La langue du compte l'emporte : on la mémorise et on recharge, les textes étant lus au chargement.
      if (next.locale && next.locale !== currentLocale()) {
        rememberLocale(next.locale);
        window.location.reload();
      }
    }
  }

  async function init(): Promise<void> {
    try {
      setUser((await api.me()).user);
      offline.value = false;
      realtime.connect();
    } catch (error) {
      setUser(null);
      offline.value = error instanceof ApiError && error.code === 'network';
    } finally {
      ready.value = true;
    }
  }

  async function login(email: string, password: string): Promise<void> {
    await signedIn((await api.login(email, password)).user);
  }

  /** Inscription (ouverte par l'administrateur) : le compte créé, la session est ouverte comme après une connexion. */
  async function signup(input: { name: string; email: string; password: string }): Promise<void> {
    await signedIn((await api.signup(input)).user);
  }

  async function signedIn(next: MeDTO): Promise<void> {
    // Ce qu'un autre compte avait gardé sur cet appareil pour la lecture hors ligne ne doit pas lui rester ; le même
    // compte qui revient (session expirée) retrouve ses espaces gardés hors ligne.
    const previous = (await readOffline<{ user: { id: number } }>(offlineKey(0, 'api:/me')))?.payload.user.id;
    if (previous !== next.id) await clearOffline();
    // Le compte est gardé tout de suite (comme le ferait `/me`) : rechargée sans serveur, l'application le retrouve.
    void writeOffline(offlineKey(0, 'api:/me'), { user: next, token: null });
    setUser(next);
    realtime.connect();
    announceAccountChange();
  }

  async function logout(): Promise<void> {
    try {
      await api.logout();
    } finally {
      // Déconnexion voulue : tout ce qui était gardé sur l'appareil pour la lecture hors ligne part avec elle.
      void clearOffline();
      expire();
    }
  }

  /** Efface la session locale (déconnexion volontaire ou session expirée). */
  function expire(): void {
    realtime.disconnect();
    setUser(null);
    announceAccountChange();
  }

  async function refresh(): Promise<void> {
    try {
      setUser((await api.me()).user);
    } catch {
      /* la gestion d'une session expirée est faite par le handler 401 global */
    }
  }

  async function updateProfile(patch: { name?: string; theme?: string; locale?: Locale; appearance?: AppearanceDTO }): Promise<void> {
    const previous = { themes: customThemes.value, theme: user.value?.theme, appearance: user.value?.appearance };
    if (patch.appearance) {
      customThemes.value = patch.appearance.customThemes;
      applyFonts(patch.appearance.fonts);
      applyReading(patch.appearance.reading);
      applySpellcheck(patch.appearance.spellcheck);
    }
    if (patch.theme) {
      applyTheme(patch.theme);
    }
    let fresh: MeDTO | null;
    try {
      ({ user: fresh } = await api.updateMe(patch));
    } catch (error) {
      // Refusé : l'apparence d'avant revient.
      customThemes.value = previous.themes;
      if (previous.appearance) {
        applyFonts(previous.appearance.fonts);
        applyReading(previous.appearance.reading);
        applySpellcheck(previous.appearance.spellcheck);
      }
      applyTheme(previous.theme);
      throw error;
    }
    user.value = fresh;
    if (fresh) {
      // Le serveur a pu revenir au thème par défaut (thème personnalisé supprimé).
      customThemes.value = fresh.appearance.customThemes;
      if (fresh.theme !== patch.theme) applyTheme(fresh.theme);
    }
  }

  async function uploadAvatar(blob: Blob): Promise<void> {
    user.value = (await api.uploadAvatar(blob)).user;
  }

  async function removeAvatar(): Promise<void> {
    user.value = (await api.removeAvatar()).user;
  }

  realtime.on('meRefresh', () => void refresh());

  // Le cookie de session est partagé par tous les onglets : si l'on se (dé)connecte ou change de compte dans l'un d'eux,
  // les autres rechargent pour refléter le compte réellement actif (sinon ils agiraient avec le mauvais compte).
  const SYNC_KEY = 'fb.account-sync';

  function announceAccountChange(): void {
    try {
      localStorage.setItem(SYNC_KEY, `${Date.now()}:${user.value?.id ?? 'none'}`);
    } catch {
      /* stockage indisponible : la détection côté serveur (401 session_changed) prend le relais */
    }
  }

  window.addEventListener('storage', (event) => {
    if (event.key !== SYNC_KEY || !event.newValue) {
      return;
    }
    const announced = event.newValue.split(':')[1];
    if (announced !== String(user.value?.id ?? 'none')) {
      window.location.reload();
    }
  });

  return { user, ready, offline, isAuthenticated, canAdmin, can, init, login, signup, logout, expire, refresh, updateProfile, uploadAvatar, removeAvatar };
});
