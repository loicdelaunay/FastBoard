<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import Button from 'primevue/button';
import { docBaseName, docFileIcon, docParent, isDocPdf, type DocNodeDTO } from '@shared/docs';
import { t } from '@/i18n';
import { openPdf } from '@/utils/aiFiles';
import { formatBytes } from '@/utils/files';
import { formatRelative } from '@/utils/format';
import { docFileUrl } from '@/utils/replaceImage';

/**
 * Pièce jointe ouverte dans un onglet de la documentation : son nom, sa taille, de quoi la télécharger ; un PDF se lit
 * aussi dans la page (pages dessinées par PDF.js : le serveur interdit les cadres, et rien ne s'exécute).
 */
const props = defineProps<{ node: DocNodeDTO }>();
const emit = defineEmits<{ info: [] }>();

/** Pages dessinées d'abord ; les suivantes à la demande. */
const PAGE_STEP = 20;
const pdf = computed(() => isDocPdf(props.node.path));
const pages = ref<string[]>([]);
const pageCount = ref(0);
const shown = ref(PAGE_STEP);
const loading = ref(false);
const failure = ref('');
let run = 0;
let document_: Awaited<ReturnType<typeof load>> | null = null;

async function load(node: DocNodeDTO) {
  const response = await fetch(docFileUrl(node), { credentials: 'same-origin' });
  if (!response.ok) throw new Error(t('Impossible de lire le PDF « {name} ».', { name: docBaseName(node.path) }));
  const task = await openPdf(await response.arrayBuffer());
  return { task, pdf: await task.promise };
}

/** Dessine les pages jusqu'à `shown`, en images (plus légères à garder qu'autant de canevas). */
async function renderPages(current: number): Promise<void> {
  if (!document_) return;
  const { pdf: file } = document_;
  for (let number = pages.value.length + 1; number <= Math.min(file.numPages, shown.value); number += 1) {
    const page = await file.getPage(number);
    if (current !== run) return;
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(3, (1000 * Math.min(2, window.devicePixelRatio || 1)) / base.width) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, viewport }).promise;
    page.cleanup();
    if (current !== run) return;
    pages.value.push(canvas.toDataURL('image/webp', 0.9));
  }
}

async function open(node: DocNodeDTO): Promise<void> {
  run += 1;
  const current = run;
  void document_?.task.destroy();
  document_ = null;
  pages.value = [];
  pageCount.value = 0;
  shown.value = PAGE_STEP;
  failure.value = '';
  if (!isDocPdf(node.path)) return;
  loading.value = true;
  try {
    const loaded = await load(node);
    if (current !== run) {
      void loaded.task.destroy();
      return;
    }
    document_ = loaded;
    pageCount.value = loaded.pdf.numPages;
    await renderPages(current);
  } catch (error) {
    if (current === run) failure.value = (error as Error).name === 'PasswordException' ? t('« {name} » est protégé par un mot de passe.', { name: docBaseName(node.path) }) : t('Impossible de lire le PDF « {name} ».', { name: docBaseName(node.path) });
  } finally {
    if (current === run) loading.value = false;
  }
}

async function more(): Promise<void> {
  shown.value += PAGE_STEP;
  loading.value = true;
  const current = run;
  try {
    await renderPages(current);
  } finally {
    if (current === run) loading.value = false;
  }
}

watch(() => [props.node.id, props.node.updatedAt], () => void open(props.node), { immediate: true });
onBeforeUnmount(() => {
  run += 1;
  void document_?.task.destroy();
});

function download(): void {
  const link = document.createElement('a');
  link.href = docFileUrl(props.node);
  link.download = docBaseName(props.node.path);
  link.click();
}
</script>

<template>
  <div class="file-view">
    <header class="file-head">
      <i :class="docFileIcon(node.path)" class="file-icon" :data-pdf="pdf || undefined"></i>
      <div class="file-name">
        <strong class="truncate">{{ docBaseName(node.path) }}</strong>
        <span class="muted small">{{ [docParent(node.path), formatBytes(node.size), pageCount ? $t('{n} page|{n} pages', { n: pageCount }) : '', formatRelative(node.updatedAt)].filter(Boolean).join(' · ') }}</span>
      </div>
      <div class="file-actions">
        <Button v-if="pdf" :label="$t('Ouvrir dans un onglet')" icon="pi pi-external-link" size="small" severity="secondary" outlined as="a" :href="docFileUrl(node, true)" target="_blank" rel="noopener" />
        <Button :label="$t('Télécharger')" icon="pi pi-download" size="small" @click="download" />
        <Button v-tooltip.bottom="$t('Infos')" icon="pi pi-info-circle" size="small" text severity="secondary" :aria-label="$t('Infos')" @click="emit('info')" />
      </div>
    </header>

    <div v-if="pdf" class="pdf-pages">
      <img v-for="(src, index) in pages" :key="index" :src="src" :alt="$t('Page {n}', { n: index + 1 })" class="pdf-page" />
      <p v-if="failure" class="muted placeholder"><i class="pi pi-exclamation-triangle"></i> {{ failure }}</p>
      <p v-else-if="loading" class="muted placeholder"><i class="pi pi-spin pi-spinner"></i> {{ $t('Chargement…') }}</p>
      <Button v-else-if="pages.length < pageCount" :label="$t('Afficher les pages suivantes')" icon="pi pi-angle-down" text @click="more" />
    </div>
    <div v-else class="placeholder muted other">
      <i :class="docFileIcon(node.path)" class="big"></i>
      <p>{{ $t('Ce fichier ne s’affiche pas dans la page : téléchargez-le pour l’ouvrir.') }}</p>
    </div>
  </div>
</template>

<style scoped>
.file-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}
.file-head {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.6rem 1rem;
  border-bottom: 1px solid var(--fb-border);
}
.file-icon {
  font-size: 1.5rem;
  color: var(--fb-accent);
}
.file-icon[data-pdf] {
  color: #dc2626;
}
.file-name {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}
.file-actions {
  display: flex;
  gap: 0.4rem;
  flex-shrink: 0;
}
.pdf-pages {
  flex: 1;
  overflow: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  padding: 1rem;
  background: color-mix(in srgb, var(--fb-text) 6%, transparent);
}
.pdf-page {
  width: min(100%, 1000px);
  height: auto;
  box-shadow: 0 1px 6px rgb(0 0 0 / 0.2);
  background: #fff;
}
.placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  flex: 1;
  margin: 0;
  padding: 2rem;
  text-align: center;
}
.placeholder.other {
  justify-content: flex-start;
  padding-top: 4rem;
}
.big {
  font-size: 3rem;
}
@media (max-width: 640px) {
  .file-head {
    flex-wrap: wrap;
  }
}
</style>
