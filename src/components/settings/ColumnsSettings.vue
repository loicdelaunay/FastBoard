<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import ToggleSwitch from 'primevue/toggleswitch';
import { CUSTOM_COLUMNS_MAX, isCustomStatus, newCustomStatus, statusMeta } from '@shared/constants';
import { COLUMN_LABEL_MAX, defaultColumns, type ColumnConfig } from '@shared/settings';
import { useProjectStore } from '@/stores/project';
import { notify, notifyError } from '@/utils/notify';

import { t } from '@/i18n';
const project = useProjectStore();
const canEdit = computed(() => project.can('project.edit') && !project.archived);

const draft = ref<ColumnConfig[]>([]);
const saving = ref(false);

const clone = (columns: ColumnConfig[]): ColumnConfig[] => columns.map((column) => ({ ...column }));
// Les colonnes du serveur (ou d'un collègue) remplacent le brouillon tant qu'il n'a pas été modifié ici.
const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(project.columns));
watch(
  () => project.columns,
  (columns) => {
    if (!dirty.value || draft.value.length === 0) {
      draft.value = clone(columns);
    }
  },
  { immediate: true, deep: true },
);

function count(status: ColumnConfig['status']): number {
  return project.tickets.filter((ticket) => ticket.status === status).length;
}

function move(index: number, delta: number): void {
  const target = index + delta;
  if (target < 0 || target >= draft.value.length) return;
  const next = [...draft.value];
  [next[index], next[target]] = [next[target]!, next[index]!];
  draft.value = next;
}

function reset(column: ColumnConfig): void {
  const base = statusMeta(column.status);
  column.label = t(base.label);
  column.color = base.color;
}

/** Couleurs proposées tour à tour aux colonnes ajoutées. */
const ADDED_COLORS = ['#0ea5e9', '#14b8a6', '#a855f7', '#ec4899', '#f97316', '#84cc16', '#6366f1', '#eab308'];
const addedCount = computed(() => draft.value.filter((column) => isCustomStatus(column.status)).length);

/** Nouvelle colonne, placée juste avant « Terminé » (elle se déplace ensuite comme les autres). */
function addColumn(): void {
  if (addedCount.value >= CUSTOM_COLUMNS_MAX) return;
  const column: ColumnConfig = { status: newCustomStatus(), label: t('Nouvelle colonne'), color: ADDED_COLORS[addedCount.value % ADDED_COLORS.length]!, hidden: false };
  const done = draft.value.findIndex((entry) => entry.status === 'done');
  const next = [...draft.value];
  next.splice(done === -1 ? next.length : done, 0, column);
  draft.value = next;
  added.value = column.status;
}
const added = ref<string | null>(null);

function remove(column: ColumnConfig): void {
  draft.value = draft.value.filter((entry) => entry !== column);
}

/** Les colonnes de base reprennent leur nom, leur couleur et leur ordre ; les colonnes ajoutées sont gardées à la fin. */
function resetAll(): void {
  draft.value = [...defaultColumns(), ...draft.value.filter((column) => isCustomStatus(column.status))];
}

/** Un nom resté « par défaut » (dans la langue courante) est enregistré en français, la langue source. */
function toStored(column: ColumnConfig): string {
  const label = column.label.trim();
  if (isCustomStatus(column.status)) return label;
  const base = statusMeta(column.status).label;
  return label === t(base) ? base : label;
}

const defaultLabel = (column: ColumnConfig): string => (isCustomStatus(column.status) ? t('Colonne ajoutée') : t(statusMeta(column.status).label));
const changed = (column: ColumnConfig): boolean => !isCustomStatus(column.status) && (column.label !== t(statusMeta(column.status).label) || column.color.toLowerCase() !== statusMeta(column.status).color);

const invalid = computed(() => draft.value.some((column) => !column.label.trim()));

async function save(): Promise<void> {
  saving.value = true;
  try {
    await project.updateProjectInfo({ settings: { columns: draft.value.map((column) => ({ ...column, label: toStored(column) })) } });
    notify('success', t('Colonnes enregistrées'));
  } catch (error) {
    notifyError(error, t('Colonnes non enregistrées'));
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="columns">
    <p class="muted small intro"> {{ $t('Renommez, recolorez et réordonnez les colonnes du Kanban. Chaque colonne garde son rôle (le statut) : « Terminé » reste la colonne des tickets finis et ne peut pas être masquée. Une colonne n\'est masquable que si elle ne contient aucun ticket.') }} {{ $t('Ajoutez vos propres colonnes (jusqu’à {n}) : elles se renomment, se déplacent et se suppriment quand elles sont vides.', { n: CUSTOM_COLUMNS_MAX }) }} </p>

    <ol class="list">
      <li v-for="(column, index) in draft" :key="column.status" class="item card" :class="{ hidden: column.hidden, added: isCustomStatus(column.status) }" :data-test="`column-${column.status}`">
        <div class="order">
          <Button icon="pi pi-chevron-up" text rounded size="small" severity="secondary" :disabled="!canEdit || index === 0" :aria-label="$t('Monter {label}', { label: column.label })" @click="move(index, -1)" />
          <Button icon="pi pi-chevron-down" text rounded size="small" severity="secondary" :disabled="!canEdit || index === draft.length - 1" :aria-label="$t('Descendre {label}', { label: column.label })" @click="move(index, 1)" />
        </div>

        <label class="color" :title="$t('Couleur de {label}', { label: column.label })">
          <input v-model="column.color" type="color" :disabled="!canEdit" :aria-label="$t('Couleur de {label}', { label: column.label })" />
          <span class="swatch" :style="{ background: column.color }"></span>
        </label>

        <div class="name">
          <InputText v-model="column.label" :maxlength="COLUMN_LABEL_MAX" :disabled="!canEdit" :invalid="!column.label.trim()" :placeholder="defaultLabel(column)" :aria-label="$t('Nom de la colonne {label}', { label: defaultLabel(column) })" :autofocus="added === column.status" fluid />
          <small class="muted">
            <template v-if="isCustomStatus(column.status)"><i class="pi pi-plus-circle"></i> {{ $t('colonne ajoutée · {n} ticket|colonne ajoutée · {n} tickets', { n: count(column.status) }) }}</template>
            <template v-else><i :class="statusMeta(column.status).icon"></i> {{ $t('statut « {label} » · {n} ticket|statut « {label} » · {n} tickets', { n: count(column.status), label: t(statusMeta(column.status).label) }) }}</template>
          </small>
        </div>

        <Button v-if="changed(column)" icon="pi pi-undo" text rounded size="small" severity="secondary" :disabled="!canEdit" :aria-label="$t('Rétablir le nom et la couleur d\'origine')" @click="reset(column)" />
        <Button
          v-if="isCustomStatus(column.status) && canEdit"
          v-tooltip.top="count(column.status) > 0 ? $t('Videz la colonne pour pouvoir la supprimer') : $t('Supprimer la colonne')"
          icon="pi pi-trash"
          text
          rounded
          size="small"
          severity="danger"
          :disabled="count(column.status) > 0"
          :aria-label="$t('Supprimer la colonne {label}', { label: column.label })"
          data-test="column-remove"
          @click="remove(column)"
        />

        <label class="visible" :title="column.status === $t('done') ? $t('La colonne Terminé est toujours affichée') : count(column.status) > 0 ? $t('Vide la colonne pour pouvoir la masquer') : ''">
          <ToggleSwitch :model-value="!column.hidden" :disabled="!canEdit || column.status === 'done' || (count(column.status) > 0 && !column.hidden)" :aria-label="$t('Afficher {label}', { label: column.label })" @update:model-value="(value: boolean) => (column.hidden = !value)" />
          <span class="small">{{ $t('Afficher') }}</span>
        </label>
      </li>
    </ol>

    <Button
      v-if="canEdit"
      :label="$t('Ajouter une colonne')"
      icon="pi pi-plus"
      severity="secondary"
      outlined
      class="add"
      :disabled="addedCount >= CUSTOM_COLUMNS_MAX"
      data-test="column-add"
      @click="addColumn"
    />

    <div v-if="canEdit" class="actions">
      <Button :label="$t('Enregistrer')" icon="pi pi-check" :disabled="!dirty || invalid" :loading="saving" @click="save" />
      <Button :label="$t('Annuler')" severity="secondary" text :disabled="!dirty" @click="draft = project.columns.map((entry) => ({ ...entry }))" />
      <Button :label="$t('Valeurs par défaut')" icon="pi pi-refresh" severity="secondary" text class="defaults" @click="resetAll" />
    </div>
    <p v-else class="muted small">{{ $t('Seules les personnes pouvant configurer le projet modifient les colonnes.') }}</p>
  </div>
</template>

<style scoped>
.columns {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  max-width: 46rem;
}
.list {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.item {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.6rem 0.8rem;
}
.item.hidden {
  opacity: 0.65;
}
.item.added {
  border-left: 3px solid var(--fb-accent);
}
.add {
  align-self: flex-start;
}
.order {
  display: flex;
  flex-direction: column;
  flex: none;
}
.color {
  position: relative;
  flex: none;
  width: 2rem;
  height: 2rem;
  cursor: pointer;
}
.color input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
}
.swatch {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: 8px;
  border: 2px solid var(--fb-panel);
  box-shadow: 0 0 0 1px var(--fb-border);
}
.name {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0.25rem;
  min-width: 0;
}
.visible {
  display: flex;
  align-items: center;
  flex: none;
  gap: 0.5rem;
}
.actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.defaults {
  margin-left: auto;
}
@media (max-width: 640px) {
  .item {
    flex-wrap: wrap;
  }
  .name {
    flex-basis: 100%;
    order: 5;
  }
}
</style>
