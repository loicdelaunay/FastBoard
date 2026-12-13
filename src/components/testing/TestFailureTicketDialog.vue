<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import InputText from 'primevue/inputtext';
import Select from 'primevue/select';
import { TEST_RESULT_META, type TestItem, type TestResultDTO, type TestRunDTO } from '@shared/testing';
import type { ProjectSummaryDTO } from '@shared/types';
import { api } from '@/api';
import MarkdownEditor from '@/components/common/MarkdownEditor.vue';
import { t } from '@/i18n';
import { mentionToken } from '@/utils/mentions';
import { notify, notifyError } from '@/utils/notify';

/**
 * Ticket ouvert depuis un échec : dans le projet choisi (celui de la livraison de la campagne, d'office), prérempli avec
 * la procédure citée, l'action, le résultat attendu et ce qui a été constaté. Il reste lié au résultat de l'item.
 */
const props = defineProps<{ run: TestRunDTO; procedureTitle: string; number: string; item: TestItem; result: TestResultDTO | null }>();
const emit = defineEmits<{ created: [ticketId: number] }>();
const visible = defineModel<boolean>('visible', { required: true });

const projects = ref<ProjectSummaryDTO[]>([]);
const projectId = ref<number | null>(null);
const title = ref('');
const description = ref('');
const busy = ref(false);
const deliveryOf = ref<{ projectId: number; deliveryId: number } | null>(null);
const LAST_PROJECT = 'fb.tests.ticketProject';

const quote = (text: string): string => (text.trim() ? text.trim() : `_${t('Non précisé')}_`);

watch(visible, async (open) => {
  if (!open) return;
  title.value = t('Échec : {procedure} — item {number}', { procedure: props.procedureTitle, number: props.number });
  const status = props.result?.status ?? 'failed';
  const procedureMention = props.run.nodeId ? mentionToken('test' as never, props.run.nodeId, props.procedureTitle, null, `i:${props.item.id}`) : `**${props.procedureTitle}**`;
  description.value = [
    t('Constaté pendant le passage de {procedure}, item {number} ({status}).', { procedure: procedureMention, number: props.number, status: t(TEST_RESULT_META[status].label).toLowerCase() }),
    '',
    `### ${t('Action')}`,
    quote(props.item.action),
    '',
    `### ${t('Résultat attendu')}`,
    quote(props.item.expected),
    '',
    `### ${t('Constaté')}`,
    quote(props.result?.comment ?? ''),
    ...(props.result?.media.length ? ['', t('{n} capture jointe à l’exécution.|{n} captures jointes à l’exécution.', { n: props.result.media.length })] : []),
  ].join('\n');
  deliveryOf.value = null;
  try {
    projects.value = (await api.projects()).projects.filter((project) => !project.archived);
  } catch {
    projects.value = [];
  }
  // La livraison de la campagne désigne son projet ; sinon, le dernier choisi.
  if (props.run.campaignId !== null) {
    try {
      const { campaign } = await api.testCampaign(props.run.campaignId);
      if (campaign.delivery) deliveryOf.value = { projectId: campaign.delivery.projectId, deliveryId: campaign.delivery.deliveryId };
    } catch {
      // Campagne illisible : on garde le choix par défaut.
    }
  }
  let last: number | null = null;
  try {
    last = Number(localStorage.getItem(LAST_PROJECT)) || null;
  } catch {
    last = null;
  }
  const preferred = deliveryOf.value?.projectId ?? last;
  projectId.value = projects.value.some((project) => project.id === preferred) ? preferred : (projects.value[0]?.id ?? null);
});

const sameDelivery = computed(() => (deliveryOf.value && deliveryOf.value.projectId === projectId.value ? deliveryOf.value.deliveryId : null));

async function create(): Promise<void> {
  if (projectId.value === null || !title.value.trim()) return;
  busy.value = true;
  try {
    const { ticket } = await api.createTicket(projectId.value, { title: title.value.trim(), description: description.value, ...(sameDelivery.value ? { deliveryId: sameDelivery.value } : {}) });
    try {
      localStorage.setItem(LAST_PROJECT, String(projectId.value));
    } catch {
      // Choix non gardé : sans conséquence.
    }
    emit('created', ticket.id);
    visible.value = false;
    notify('success', t('Ticket créé'), t('Il est lié à cet item de l’exécution.'));
  } catch (error) {
    notifyError(error, t('Ticket non créé'));
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Dialog v-model:visible="visible" modal :header="$t('Créer un ticket depuis cet item')" :style="{ width: 'min(44rem, calc(100vw - 2rem))' }">
    <form class="form" @submit.prevent="create">
      <label class="field">
        <span>{{ $t('Projet') }}</span>
        <Select v-model="projectId" :options="projects" option-label="name" option-value="id" filter fluid :placeholder="$t('Choisir un projet')" :empty-message="$t('Aucun projet.')" />
        <small v-if="sameDelivery" class="muted"><i class="pi pi-truck"></i> {{ $t('Rattaché à la livraison de la campagne.') }}</small>
      </label>
      <label class="field">
        <span>{{ $t('Titre') }}</span>
        <InputText v-model="title" fluid maxlength="200" data-test="ticket-title" />
      </label>
      <label class="field">
        <span>{{ $t('Description') }}</span>
        <MarkdownEditor v-model="description" rows="10" auto-resize fluid maxlength="20000" />
      </label>
    </form>
    <template #footer>
      <Button :label="$t('Annuler')" severity="secondary" text @click="visible = false" />
      <Button :label="$t('Créer le ticket')" icon="pi pi-check" :loading="busy" :disabled="projectId === null || !title.trim()" data-test="ticket-create" @click="create" />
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
.field small {
  font-weight: 400;
}
</style>
