<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import Button from 'primevue/button';
import ContextMenu from 'primevue/contextmenu';
import IconField from 'primevue/iconfield';
import InputIcon from 'primevue/inputicon';
import InputText from 'primevue/inputtext';
import type { MenuItem } from 'primevue/menuitem';
import { useConfirm } from 'primevue/useconfirm';
import type { TestSpaceDTO } from '@shared/testing';
import { api } from '@/api';
import FavoriteStar from '@/components/common/FavoriteStar.vue';
import OfflinePinBadge from '@/components/common/OfflinePinBadge.vue';
import SpaceRoleIcon from '@/components/common/SpaceRoleIcon.vue';
import TestSpaceDialog from '@/components/testing/TestSpaceDialog.vue';
import { t } from '@/i18n';
import { connection } from '@/offline/connection';
import { useAuthStore } from '@/stores/auth';
import { useFavoritesStore } from '@/stores/favorites';
import { useTestingStore } from '@/stores/testing';
import { formatRelative } from '@/utils/format';
import { notifyError } from '@/utils/notify';
import { matchesQuery } from '@/utils/search';
import { testSpaceMenuExtras } from '@/components/testing/spaceMenu';
import { pinnedMenuItems } from '@/composables/usePinnedMenu';
import { notifyTestImport, pickTestArchive } from '@/components/testing/transfer';

/** Page « Tests » : les espaces de procédures et de campagnes accessibles. */
const store = useTestingStore();
const auth = useAuthStore();
const router = useRouter();
const confirm = useConfirm();
const favorites = useFavoritesStore();

const search = ref('');
const createOpen = ref(false);
const settingsOpen = ref(false);
const target = ref<TestSpaceDTO | null>(null);
const menu = ref<InstanceType<typeof ContextMenu> | null>(null);

const visible = computed(() => favorites.favoritesFirst('tests', store.spaces.filter((space) => matchesQuery(search.value, [space.name, space.description]))));

onMounted(() => void store.fetchSpaces().catch((error) => notifyError(error)));

function open(space: TestSpaceDTO): void {
  void router.push({ name: 'test-space', params: { spaceId: space.id } });
}

const menuItems = computed<MenuItem[]>(() => {
  const space = target.value;
  if (!space) return [];
  return [
    { label: t('Ouvrir'), icon: 'pi pi-folder-open', command: () => open(space) },
    {
      label: favorites.isFavorite('tests', space.id) ? t('Retirer des favoris') : t('Ajouter aux favoris'),
      icon: favorites.isFavorite('tests', space.id) ? 'pi pi-star-fill' : 'pi pi-star',
      disabled: connection.offline,
      command: () => void favorites.toggle('tests', space.id).catch((error) => notifyError(error)),
    },
    ...(space.role === 'owner' ? [{ label: t('Modifier l’espace'), icon: 'pi pi-pencil', command: () => (settingsOpen.value = true) }] : []),
    ...testSpaceMenuExtras(space),
    { separator: true },
    ...pinnedMenuItems('tests', space.id, space.name),
    ...(space.role === 'owner' ? [{ separator: true }, { label: t('Supprimer l’espace'), icon: 'pi pi-trash', class: 'menu-danger', command: () => remove(space) }] : []),
  ];
});

function openMenu(event: MouseEvent, space: TestSpaceDTO): void {
  target.value = space;
  menu.value?.show(event);
}

function remove(space: TestSpaceDTO): void {
  confirm.require({
    header: t('Supprimer l’espace « {name} » ?', { name: space.name }),
    message: t('Ses procédures, campagnes, exécutions et images sont supprimées définitivement.'),
    icon: 'pi pi-trash',
    acceptLabel: t('Supprimer'),
    rejectLabel: t('Annuler'),
    acceptProps: { severity: 'danger' },
    rejectProps: { severity: 'secondary', text: true },
    accept: async () => {
      try {
        await api.testDeleteSpace(space.id);
        await store.fetchSpaces();
      } catch (error) {
        notifyError(error);
      }
    },
  });
}

const refresh = () => store.fetchSpaces().catch(() => undefined);

/** Nouvel espace tiré d'une archive exportée (espace ou procédure), ouvert aussitôt. */
const importing = ref(false);
async function importSpace(): Promise<void> {
  const archive = await pickTestArchive();
  if (!archive) return;
  importing.value = true;
  try {
    const result = await api.testImportSpace(archive);
    notifyTestImport(result);
    await store.fetchSpaces();
    open(result.space);
  } catch (error) {
    notifyError(error);
  } finally {
    importing.value = false;
  }
}
</script>

<template>
  <div class="page">
    <header class="head">
      <div>
        <h1 class="page-title">{{ $t('Tests') }}</h1>
        <p class="muted">{{ $t('Procédures de test écrites chapitre par chapitre, avec des images annotées, puis passées en campagnes.') }}</p>
      </div>
      <div v-if="auth.can('tests.create')" class="head-actions">
        <Button v-tooltip.bottom="$t('Créer un espace à partir d’une archive exportée')" :label="$t('Importer (.zip)')" icon="pi pi-upload" severity="secondary" outlined :loading="importing" :disabled="connection.offline" data-test="tests-import-space" @click="importSpace" />
        <Button :label="$t('Nouvel espace')" icon="pi pi-plus" :disabled="connection.offline" @click="createOpen = true" />
      </div>
    </header>

    <IconField v-if="store.spaces.length" class="search">
      <InputIcon class="pi pi-search" />
      <InputText v-model="search" :placeholder="$t('Rechercher un espace…')" fluid />
    </IconField>

    <div v-if="store.loading && !store.loaded" class="empty muted"><i class="pi pi-spin pi-spinner"></i> {{ $t('Chargement…') }}</div>

    <div v-else-if="visible.length" class="grid">
      <button v-for="space in visible" :key="space.id" type="button" class="card space module-card module-tests" @click="open(space)" @contextmenu.prevent="openMenu($event, space)">
        <div class="top">
          <i class="pi pi-verified icon"></i>
          <strong class="truncate" :title="space.name">{{ space.name }}</strong>
          <OfflinePinBadge kind="tests" :id="space.id" />
          <FavoriteStar kind="tests" :id="space.id" />
          <SpaceRoleIcon :role="space.role" :admin-access="space.adminAccess" />
        </div>
        <p class="muted small description">{{ space.description || $t('Aucune description.') }}</p>
        <p class="muted small meta">
          <span><i class="pi pi-list-check"></i> {{ $t('{n} procédure|{n} procédures', { n: space.procedureCount }) }}</span>
          <span><i class="pi pi-flag"></i> {{ $t('{n} campagne|{n} campagnes', { n: space.campaignCount }) }}</span>
          <span><i class="pi pi-users"></i> {{ space.memberCount }}</span>
          <span>{{ $t('modifié {when}', { when: formatRelative(space.updatedAt) }) }}</span>
        </p>
      </button>
    </div>

    <div v-else class="empty card">
      <i class="pi pi-verified icon"></i>
      <template v-if="store.spaces.length">
        <h3>{{ $t('Aucun espace ne correspond') }}</h3>
      </template>
      <template v-else>
        <h3>{{ $t('Aucun espace de tests') }}</h3>
        <p class="muted">{{ auth.can('tests.create') ? $t('Créez un espace pour écrire vos procédures de test et organiser vos campagnes de recette.') : $t('Demandez à un collègue de vous inviter dans un espace.') }}</p>
        <Button v-if="auth.can('tests.create')" :label="$t('Créer un espace')" icon="pi pi-plus" :disabled="connection.offline" @click="createOpen = true" />
      </template>
    </div>

    <TestSpaceDialog v-model:visible="createOpen" @saved="open" />
    <TestSpaceDialog v-model:visible="settingsOpen" :space="target" @saved="refresh" />
    <ContextMenu ref="menu" :model="menuItems" />
  </div>
</template>

<style scoped>
.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 1rem;
}
.head-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.search {
  max-width: 26rem;
  margin-bottom: 1rem;
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr));
  gap: 1rem;
}
.space {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 1rem;
  border: 1px solid var(--fb-border);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.15s,
    box-shadow 0.15s;
}
.space:hover {
  border-color: var(--fb-accent);
  box-shadow: var(--fb-shadow-lg);
}
.top {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.top strong {
  flex: 1;
  min-width: 0;
}
.description {
  flex: 1;
  margin: 0;
  overflow-wrap: anywhere;
}
.meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 0.8rem;
  margin: 0;
}
.icon {
  color: var(--fb-module-tests);
}
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  padding: 3rem 1rem;
  text-align: center;
}
.empty .icon {
  font-size: 2rem;
}
.empty h3 {
  margin: 0;
}
</style>
