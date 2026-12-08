<script setup lang="ts">
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import Textarea from 'primevue/textarea';
import { t } from '@/i18n';
import { downloadFile } from '@/utils/csv';
import { copyText } from '@/utils/docRender';
import { notify } from '@/utils/notify';

/** Export d'une sélection ou du tableau en D2 (https://d2lang.com), à copier ou à télécharger en `.d2`. */
const props = defineProps<{ text: string; title: string }>();
const visible = defineModel<boolean>('visible', { required: true });

async function copy(): Promise<void> {
  await copyText(props.text);
  notify('success', t('D2 copié'), t('Collez-le dans un fichier .d2, dans le D2 Playground ou dans un bloc ```d2 d’Obsidian.'));
}

function download(): void {
  const title = props.title || t('Tableau blanc');
  const name = title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'diagramme';
  // Le titre en commentaire, sur une seule ligne (un retour à la ligne le sortirait du commentaire).
  downloadFile(`${name}.d2`, `# ${title.replace(/\s+/g, ' ')}\n${props.text}\n`, 'text/plain;charset=utf-8');
}
</script>

<template>
  <Dialog v-model:visible="visible" modal :header="$t('Exporter en D2')" :style="{ width: 'min(48rem, calc(100vw - 2rem))' }" data-test="board-d2-dialog">
    <p class="muted small intro">
      {{ $t('Le diagramme en D2, avec ses formes, ses sections, ses liens et les couleurs du tableau : à dessiner avec l’outil d2 (d2 schema.d2 schema.svg), dans le D2 Playground ou dans Obsidian avec le module D2.') }}
    </p>
    <Textarea :model-value="text" class="code" rows="18" readonly spellcheck="false" :aria-label="$t('Code D2')" />
    <template #footer>
      <Button :label="$t('Télécharger le .d2')" icon="pi pi-download" severity="secondary" text @click="download" />
      <Button :label="$t('Copier')" icon="pi pi-copy" @click="copy" />
    </template>
  </Dialog>
</template>

<style scoped>
.intro {
  margin: 0 0 0.75rem;
  line-height: 1.45;
}
.code {
  width: 100%;
  min-height: 20rem;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 0.82rem;
  white-space: pre;
}
</style>
