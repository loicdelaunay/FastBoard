<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import InputText from 'primevue/inputtext';
import MultiSelect from 'primevue/multiselect';
import Select from 'primevue/select';
import Textarea from 'primevue/textarea';
import { TEST_CAMPAIGN_META, TEST_CAMPAIGN_STATUSES, TEST_LIMITS, testTitle, type TestCampaignDTO, type TestCampaignStatus } from '@shared/testing';
import type { DeliveryDTO, ProjectSummaryDTO, UserSummaryDTO } from '@shared/types';
import { api } from '@/api';
import { t } from '@/i18n';
import { useTestingStore } from '@/stores/testing';
import { notifyError } from '@/utils/notify';

/**
 * Création ou réglages d'une campagne : ce qu'elle valide (version testée, livraison d'un projet), ses dates, et à la
 * création, les procédures à passer et leur testeur.
 */
const props = defineProps<{ spaceId: number; campaign?: TestCampaignDTO | null; users: readonly UserSummaryDTO[] }>();
const emit = defineEmits<{ saved: [campaign: TestCampaignDTO] }>();
const visible = defineModel<boolean>('visible', { required: true });

const store = useTestingStore();
const name = ref('');
const version = ref('');
const description = ref('');
const status = ref<TestCampaignStatus>('planned');
const startsOn = ref('');
const endsOn = ref('');
const projectId = ref<number | null>(null);
const deliveryId = ref<number | null>(null);
const nodeIds = ref<number[]>([]);
const assigneeId = ref<number | null>(null);
const busy = ref(false);

const projects = ref<ProjectSummaryDTO[]>([]);
const deliveries = ref<DeliveryDTO[]>([]);

const procedures = computed(() => store.nodes.filter((node) => node.kind === 'procedure').map((node) => ({ value: node.id, label: testTitle(node.path), path: node.path, items: node.itemCount })));
const testers = computed(() => props.users.filter((user) => user.isActive && store.memberIds.has(user.id)));
const statusOptions = computed(() => TEST_CAMPAIGN_STATUSES.map((value) => ({ value, label: t(TEST_CAMPAIGN_META[value].label) })));

watch(visible, async (open) => {
  if (!open) return;
  const campaign = props.campaign ?? null;
  name.value = campaign?.name ?? '';
  version.value = campaign?.version ?? '';
  description.value = campaign?.description ?? '';
  status.value = campaign?.status ?? 'planned';
  startsOn.value = campaign?.startsOn ?? '';
  endsOn.value = campaign?.endsOn ?? '';
  projectId.value = campaign?.delivery?.projectId ?? null;
  deliveryId.value = campaign?.delivery?.deliveryId ?? null;
  nodeIds.value = [];
  assigneeId.value = null;
  try {
    projects.value = (await api.projects()).projects.filter((project) => !project.archived);
  } catch {
    projects.value = [];
  }
});

watch(projectId, async (id, previous) => {
  if (previous !== undefined && previous !== null && id !== previous) deliveryId.value = null;
  deliveries.value = [];
  if (id === null) return;
  try {
    deliveries.value = (await api.projectDeliveries(id)).deliveries;
  } catch {
    deliveries.value = [];
  }
});

async function save(): Promise<void> {
  if (!name.value.trim()) return;
  busy.value = true;
  const input = {
    name: name.value.trim(),
    version: version.value.trim(),
    description: description.value.trim(),
    status: status.value,
    deliveryId: deliveryId.value,
    startsOn: startsOn.value || null,
    endsOn: endsOn.value || null,
  };
  try {
    const result = props.campaign ? await api.testUpdateCampaign(props.campaign.id, input) : await api.testCreateCampaign(props.spaceId, { ...input, nodeIds: nodeIds.value, assigneeId: assigneeId.value });
    visible.value = false;
    emit('saved', result.campaign);
  } catch (error) {
    notifyError(error, props.campaign ? t('Campagne non modifiée') : t('Campagne non créée'));
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Dialog v-model:visible="visible" modal :header="campaign ? $t('Modifier la campagne') : $t('Nouvelle campagne')" :style="{ width: 'min(38rem, calc(100vw - 2rem))' }">
    <form class="form" @submit.prevent="save">
      <div class="row-2">
        <label class="field grow">
          <span>{{ $t('Nom') }}</span>
          <InputText v-model="name" :maxlength="TEST_LIMITS.nameMax" autofocus fluid :placeholder="$t('Recette de la version 2.3…')" data-test="campaign-name" />
        </label>
        <label class="field">
          <span>{{ $t('Version testée') }}</span>
          <InputText v-model="version" :maxlength="TEST_LIMITS.versionMax" fluid placeholder="2.3.0-rc1" />
        </label>
      </div>
      <label class="field">
        <span>{{ $t('Description') }}</span>
        <Textarea v-model="description" :maxlength="TEST_LIMITS.descriptionMax" rows="2" auto-resize fluid />
      </label>
      <div class="row-2">
        <label class="field grow">
          <span>{{ $t('Livraison validée') }}</span>
          <div class="pair">
            <Select v-model="projectId" :options="projects" option-label="name" option-value="id" show-clear filter :placeholder="$t('Projet')" fluid :aria-label="$t('Projet')" />
            <Select v-model="deliveryId" :options="deliveries" option-label="name" option-value="id" show-clear :disabled="projectId === null" :placeholder="$t('Livraison')" fluid :aria-label="$t('Livraison')" :empty-message="$t('Aucune livraison dans ce projet.')" />
          </div>
        </label>
      </div>
      <div class="row-3">
        <label class="field">
          <span>{{ $t('Début') }}</span>
          <InputText v-model="startsOn" type="date" fluid />
        </label>
        <label class="field">
          <span>{{ $t('Fin') }}</span>
          <InputText v-model="endsOn" type="date" fluid />
        </label>
        <label v-if="campaign" class="field">
          <span>{{ $t('Statut') }}</span>
          <Select v-model="status" :options="statusOptions" option-label="label" option-value="value" fluid />
        </label>
      </div>
      <template v-if="!campaign">
        <label class="field">
          <span>{{ $t('Procédures à passer') }}</span>
          <MultiSelect v-model="nodeIds" :options="procedures" option-label="label" option-value="value" filter display="chip" :max-selected-labels="6" fluid :placeholder="$t('Choisir des procédures…')" :empty-message="$t('Aucune procédure dans cet espace.')" data-test="campaign-procedures">
            <template #option="{ option }"><span class="option"><span>{{ option.path }}</span> <span class="muted small">· {{ $t('{n} item|{n} items', { n: option.items }) }}</span></span></template>
          </MultiSelect>
        </label>
        <label class="field">
          <span>{{ $t('Testeur') }}</span>
          <Select v-model="assigneeId" :options="testers" option-label="name" option-value="id" show-clear filter fluid :placeholder="$t('Personne (à assigner ensuite)')" />
        </label>
      </template>
    </form>
    <template #footer>
      <Button :label="$t('Annuler')" severity="secondary" text @click="visible = false" />
      <Button :label="campaign ? $t('Enregistrer') : $t('Créer la campagne')" icon="pi pi-check" :loading="busy" :disabled="!name.trim()" data-test="campaign-save" @click="save" />
    </template>
  </Dialog>
</template>

<style scoped>
.form {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  font-size: 0.9rem;
  font-weight: 600;
}
.row-2,
.row-3 {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
  gap: 0.75rem;
}
.row-2:has(> :only-child) {
  grid-template-columns: minmax(0, 1fr);
}
.row-3 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.5rem;
}
.option {
  font-size: 0.88rem;
}
</style>
