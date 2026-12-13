<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import InputText from 'primevue/inputtext';
import { useConfirm } from 'primevue/useconfirm';
import type { TestProcedure, TestVersionDTO } from '@shared/testing';
import type { UserSummaryDTO } from '@shared/types';
import { VERSION_TAG_LIMITS } from '@shared/versionTags';
import { api } from '@/api';
import { t } from '@/i18n';
import { connection } from '@/offline/connection';
import { useTestingStore } from '@/stores/testing';
import { formatDateTime, formatRelative } from '@/utils/format';
import { notify, notifyError } from '@/utils/notify';
import TestProcedureReadOnly from './TestProcedureReadOnly.vue';

/**
 * Historique d'une procédure : chaque version (les modifications rapprochées d'une même personne en font une seule),
 * son aperçu, et le retour à elle. Une version étiquetée (« Validée v2.3 ») n'est jamais effacée.
 */
const props = defineProps<{ nodeId: number; title: string; users: readonly UserSummaryDTO[] }>();
const visible = defineModel<boolean>('visible', { required: true });

const store = useTestingStore();
const confirm = useConfirm();
const versions = ref<TestVersionDTO[]>([]);
const currentId = ref<number | null>(null);
const selectedId = ref<number | null>(null);
const preview = ref<TestProcedure | null>(null);
const loading = ref(false);
const tagName = ref('');
const tagging = ref(false);
const writable = computed(() => store.canEdit && !connection.offline);
const ordered = computed(() => [...versions.value].reverse());
const selected = computed(() => versions.value.find((version) => version.id === selectedId.value) ?? null);
const userName = (id: number | null): string => (id === null ? t('Inconnu') : (props.users.find((user) => user.id === id)?.name ?? t('Utilisateur supprimé')));

async function load(): Promise<void> {
  loading.value = true;
  try {
    const result = await api.testVersions(props.nodeId);
    versions.value = result.versions;
    currentId.value = result.currentVersionId;
    if (selectedId.value === null || !versions.value.some((version) => version.id === selectedId.value)) selectedId.value = ordered.value[0]?.id ?? null;
  } catch (error) {
    notifyError(error);
  } finally {
    loading.value = false;
  }
}

watch(visible, (open) => {
  if (open) {
    selectedId.value = null;
    void load();
  }
});

watch(selectedId, async (id) => {
  preview.value = null;
  if (id === null) return;
  try {
    const result = await api.testVersion(props.nodeId, id);
    if (selectedId.value === id) preview.value = result.procedure;
  } catch (error) {
    notifyError(error);
  }
});

function restore(): void {
  const version = selected.value;
  if (!version) return;
  confirm.require({
    header: t('Revenir à cette version ?'),
    message: t('La procédure reprend son contenu du {date}. L’état actuel reste dans l’historique.', { date: formatDateTime(version.createdAt) }),
    icon: 'pi pi-history',
    acceptLabel: t('Revenir à cette version'),
    rejectLabel: t('Annuler'),
    rejectProps: { severity: 'secondary', text: true },
    accept: async () => {
      try {
        await api.testRestoreVersion(props.nodeId, version.id);
        notify('success', t('Version restaurée'));
        await load();
      } catch (error) {
        notifyError(error);
      }
    },
  });
}

async function tag(): Promise<void> {
  const name = tagName.value.trim();
  if (!name || !selected.value) return;
  tagging.value = true;
  try {
    await api.testTagVersion(props.nodeId, name, selected.value.id);
    tagName.value = '';
    await load();
  } catch (error) {
    notifyError(error, t('Étiquette non posée'));
  } finally {
    tagging.value = false;
  }
}

async function untag(version: TestVersionDTO): Promise<void> {
  try {
    await api.testSetVersionTag(props.nodeId, version.id, null);
    await load();
  } catch (error) {
    notifyError(error);
  }
}
</script>

<template>
  <Dialog v-model:visible="visible" modal :header="$t('Historique de « {name} »', { name: title })" :style="{ width: 'min(72rem, calc(100vw - 2rem))' }">
    <div class="history">
      <ol class="versions">
        <li v-if="loading && !versions.length" class="muted small"><i class="pi pi-spin pi-spinner"></i> {{ $t('Chargement…') }}</li>
        <li v-for="version in ordered" :key="version.id">
          <button type="button" class="version" :class="{ selected: version.id === selectedId }" @click="selectedId = version.id">
            <span class="when">{{ formatRelative(version.createdAt) }}<span v-if="version.id === currentId" class="current">{{ $t('actuelle') }}</span></span>
            <span class="muted small">{{ userName(version.userId) }} · {{ $t('{n} item|{n} items', { n: version.itemCount }) }}<template v-if="version.kind === 'restore'"> · {{ $t('restauration') }}</template></span>
            <span v-if="version.tag" class="tag"><i class="pi pi-tag"></i> {{ version.tag }}</span>
          </button>
        </li>
        <li v-if="!loading && !versions.length" class="muted small">{{ $t('Pas encore d’historique.') }}</li>
      </ol>
      <section class="preview">
        <header v-if="selected" class="preview-head">
          <strong>{{ formatDateTime(selected.createdAt) }}</strong>
          <span class="grow"></span>
          <template v-if="writable">
            <Button v-if="selected.tag" :label="$t('Retirer l’étiquette')" icon="pi pi-tag" text size="small" severity="secondary" @click="untag(selected)" />
            <form v-else class="tag-form" @submit.prevent="tag">
              <InputText v-model="tagName" size="small" :maxlength="VERSION_TAG_LIMITS.nameMax" :placeholder="$t('Étiquette (« Validée v2.3 »)')" :aria-label="$t('Nom de l’étiquette')" />
              <Button type="submit" icon="pi pi-tag" size="small" severity="secondary" :loading="tagging" :disabled="!tagName.trim()" :aria-label="$t('Étiqueter')" />
            </form>
            <Button v-if="selected.id !== currentId" :label="$t('Revenir à cette version')" icon="pi pi-history" size="small" @click="restore" />
          </template>
        </header>
        <div class="preview-body">
          <TestProcedureReadOnly v-if="preview" :procedure="preview" :space-id="store.space?.id ?? 0" :users="users" />
          <p v-else-if="selectedId !== null" class="muted"><i class="pi pi-spin pi-spinner"></i> {{ $t('Chargement…') }}</p>
        </div>
      </section>
    </div>
  </Dialog>
</template>

<style scoped>
.history {
  display: grid;
  grid-template-columns: 17rem minmax(0, 1fr);
  gap: 1rem;
  height: min(70vh, 48rem);
}
@media (max-width: 760px) {
  .history {
    grid-template-columns: minmax(0, 1fr);
    height: auto;
  }
}
.versions {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin: 0;
  padding: 0 0.25rem 0 0;
  overflow-y: auto;
  list-style: none;
}
.version {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  width: 100%;
  padding: 0.5rem 0.6rem;
  border: 1px solid transparent;
  border-radius: 8px;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.version:hover {
  background: var(--fb-panel-alt);
}
.version.selected {
  border-color: var(--fb-module-tests);
  background: color-mix(in srgb, var(--fb-module-tests) 10%, transparent);
}
.when {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  font-weight: 600;
}
.current {
  padding: 0 0.4rem;
  border-radius: 999px;
  background: var(--fb-accent-soft);
  color: var(--fb-accent);
  font-size: 0.7rem;
}
.tag {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  color: #a855f7;
  font-size: 0.8rem;
  font-weight: 700;
}
.preview {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border: 1px solid var(--fb-border);
  border-radius: 10px;
}
.preview-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  padding: 0.5rem 0.75rem;
  border-bottom: 1px solid var(--fb-border);
}
.grow {
  flex: 1;
}
.tag-form {
  display: flex;
  gap: 0.3rem;
}
.preview-body {
  flex: 1;
  min-height: 0;
  padding: 0.75rem;
  overflow-y: auto;
}
</style>
