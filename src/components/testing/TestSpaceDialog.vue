<script setup lang="ts">
import { ref, watch } from 'vue';
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import InputText from 'primevue/inputtext';
import Textarea from 'primevue/textarea';
import ToggleSwitch from 'primevue/toggleswitch';
import { TEST_LIMITS, type TestSpaceDTO } from '@shared/testing';
import { api } from '@/api';
import { t } from '@/i18n';
import { notifyError } from '@/utils/notify';

/** Création ou réglages d'un espace de tests. */
const props = defineProps<{ space?: TestSpaceDTO | null }>();
const emit = defineEmits<{ saved: [space: TestSpaceDTO] }>();
const visible = defineModel<boolean>('visible', { required: true });

const name = ref('');
const description = ref('');
const allowLatest = ref(false);
const failureTickets = ref(true);
const busy = ref(false);

watch(visible, (value) => {
  if (!value) return;
  name.value = props.space?.name ?? '';
  description.value = props.space?.description ?? '';
  allowLatest.value = props.space?.allowLatest ?? false;
  failureTickets.value = props.space?.failureTickets ?? true;
});

async function save(): Promise<void> {
  if (!name.value.trim()) return;
  busy.value = true;
  try {
    const input = { name: name.value.trim(), description: description.value.trim() };
    const { space } = props.space
      ? await api.testUpdateSpace(props.space.id, { ...input, allowLatest: allowLatest.value, failureTickets: failureTickets.value })
      : await api.testCreateSpace(input);
    visible.value = false;
    emit('saved', space);
  } catch (error) {
    notifyError(error, props.space ? t('Espace non modifié') : t('Espace non créé'));
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Dialog v-model:visible="visible" modal :header="space ? $t('Modifier l’espace') : $t('Nouvel espace de tests')" :style="{ width: 'min(30rem, calc(100vw - 2rem))' }">
    <form class="form" @submit.prevent="save">
      <label class="field">
        <span>{{ $t('Nom') }}</span>
        <InputText v-model="name" :maxlength="TEST_LIMITS.nameMax" autofocus fluid :placeholder="$t('Recette du site, Application mobile…')" />
      </label>
      <label class="field">
        <span>{{ $t('Description') }}</span>
        <Textarea v-model="description" :maxlength="TEST_LIMITS.descriptionMax" rows="3" auto-resize fluid />
      </label>
      <template v-if="space">
        <div class="option">
          <ToggleSwitch v-model="allowLatest" input-id="space-latest" data-test="space-latest" />
          <label for="space-latest">
            <strong>{{ $t('Cibler un document en « latest »') }}</strong>
            <span class="muted small">{{ $t('Une exigence peut suivre la dernière version d’une note. Désactivé : elle vise une version étiquetée (spec:v1).') }}</span>
          </label>
        </div>
        <div class="option">
          <ToggleSwitch v-model="failureTickets" input-id="space-tickets" data-test="space-tickets" />
          <label for="space-tickets">
            <strong>{{ $t('Bouton « Créer un ticket » dans les exécutions') }}</strong>
            <span class="muted small">{{ $t('Les testeurs créent un ticket depuis un item, lié à son résultat. Désactivé : le bouton disparaît.') }}</span>
          </label>
        </div>
      </template>
    </form>
    <template #footer>
      <Button :label="$t('Annuler')" severity="secondary" text @click="visible = false" />
      <Button :label="space ? $t('Enregistrer') : $t('Créer')" icon="pi pi-check" :loading="busy" :disabled="!name.trim()" @click="save" />
    </template>
  </Dialog>
</template>

<style scoped>
.form {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
}
.option {
  display: flex;
  align-items: flex-start;
  gap: 0.7rem;
}
.option :deep(.p-toggleswitch) {
  flex-shrink: 0;
  margin-top: 0.1rem;
}
.option label {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  font-size: 0.9rem;
  cursor: pointer;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  font-weight: 600;
  font-size: 0.9rem;
}
</style>
