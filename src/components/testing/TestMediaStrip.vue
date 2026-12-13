<script setup lang="ts">
import { ref } from 'vue';
import Button from 'primevue/button';
import { TEST_ASSET_LIMITS, TEST_LIMITS, testId, type TestMedia } from '@shared/testing';
import { api } from '@/api';
import { t } from '@/i18n';
import { notifyError } from '@/utils/notify';
import TestAnnotatedImage from './TestAnnotatedImage.vue';
import TestAnnotator from './TestAnnotator.vue';

/**
 * Images, GIF et vidéos d'un item (ou d'un résultat d'exécution), en vignettes avec leurs annotations. En édition : ajout
 * (bouton, glisser-déposer, coller), annotation, légende, ordre, retrait. Un clic agrandit l'image.
 */
const props = withDefaults(defineProps<{ media: readonly TestMedia[]; spaceId: number; editable?: boolean; compact?: boolean }>(), { editable: false, compact: false });
const emit = defineEmits<{ update: [media: TestMedia[]] }>();

const uploading = ref(0);
const fileInput = ref<HTMLInputElement | null>(null);
const current = ref<TestMedia | null>(null);
const annotatorOpen = ref(false);
const viewing = ref(false);

/** Dimensions d'une image ou d'une vidéo avant l'envoi (les annotations en gardent les proportions). */
async function sizeOf(file: File): Promise<{ width: number; height: number }> {
  if (file.type.startsWith('video/')) {
    return new Promise((resolve) => {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.onloadedmetadata = () => {
        resolve({ width: video.videoWidth, height: video.videoHeight });
        URL.revokeObjectURL(video.src);
      };
      video.onerror = () => resolve({ width: 0, height: 0 });
      video.src = URL.createObjectURL(file);
    });
  }
  try {
    const bitmap = await createImageBitmap(file);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return { width: 0, height: 0 };
  }
}

async function addFiles(files: readonly File[]): Promise<void> {
  const accepted = files.filter((file) => file.type.startsWith('image/') || file.type.startsWith('video/'));
  if (!accepted.length) return;
  const room = TEST_LIMITS.media - props.media.length;
  if (room <= 0) {
    notifyError(new Error(t('Un item montre au plus {n} images.', { n: TEST_LIMITS.media })));
    return;
  }
  let list = [...props.media];
  for (const file of accepted.slice(0, room)) {
    if (file.size > TEST_ASSET_LIMITS.bytes) {
      notifyError(new Error(t('« {name} » dépasse {size} Mo.', { name: file.name, size: Math.round(TEST_ASSET_LIMITS.bytes / 1024 / 1024) })));
      continue;
    }
    uploading.value += 1;
    try {
      const size = await sizeOf(file);
      const { asset } = await api.testUploadAsset(props.spaceId, file, size);
      list = [...list, { id: testId(), asset: asset.key, name: asset.name, mime: asset.mime, width: asset.width || size.width, height: asset.height || size.height, caption: '', annotations: [] }];
      emit('update', list);
    } catch (error) {
      notifyError(error, t('« {name} » non envoyée', { name: file.name }));
    } finally {
      uploading.value -= 1;
    }
  }
}

function pick(): void {
  fileInput.value?.click();
}

function onPicked(event: Event): void {
  const input = event.target as HTMLInputElement;
  void addFiles(Array.from(input.files ?? []));
  input.value = '';
}

function open(media: TestMedia): void {
  current.value = media;
  if (props.editable && !media.mime.startsWith('video/')) annotatorOpen.value = true;
  else viewing.value = true;
}

function saved(next: TestMedia): void {
  emit(
    'update',
    props.media.map((media) => (media.id === next.id ? next : media)),
  );
}

function remove(media: TestMedia): void {
  emit(
    'update',
    props.media.filter((entry) => entry.id !== media.id),
  );
}

function shift(media: TestMedia, delta: number): void {
  const list = [...props.media];
  const index = list.findIndex((entry) => entry.id === media.id);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= list.length) return;
  [list[index], list[target]] = [list[target]!, list[index]!];
  emit('update', list);
}

defineExpose({ addFiles, pick });
</script>

<template>
  <div v-if="media.length || editable" class="strip" :class="{ compact }">
    <figure v-for="(entry, index) in media" :key="entry.id" class="thumb" :data-test="`media-${index}`">
      <button type="button" class="frame" :aria-label="editable ? $t('Annoter l’image') : $t('Agrandir l’image')" @click="open(entry)">
        <TestAnnotatedImage :media="entry" />
        <span v-if="entry.mime.startsWith('video/')" class="play"><i class="pi pi-play"></i></span>
        <span v-if="entry.annotations.length" v-tooltip.top="$t('{n} annotation|{n} annotations', { n: entry.annotations.length })" class="count"><i class="pi pi-pencil"></i> {{ entry.annotations.length }}</span>
      </button>
      <figcaption v-if="entry.caption" class="caption" :title="entry.caption">{{ entry.caption }}</figcaption>
      <div v-if="editable" class="actions">
        <Button v-if="!entry.mime.startsWith('video/')" v-tooltip.top="$t('Annoter')" icon="pi pi-pencil" text rounded size="small" severity="secondary" :aria-label="$t('Annoter')" @click="open(entry)" />
        <Button v-tooltip.top="$t('Plus tôt')" icon="pi pi-arrow-left" text rounded size="small" severity="secondary" :aria-label="$t('Plus tôt')" :disabled="index === 0" @click="shift(entry, -1)" />
        <Button v-tooltip.top="$t('Plus tard')" icon="pi pi-arrow-right" text rounded size="small" severity="secondary" :aria-label="$t('Plus tard')" :disabled="index === media.length - 1" @click="shift(entry, 1)" />
        <Button v-tooltip.top="$t('Retirer l’image')" icon="pi pi-times" text rounded size="small" severity="danger" :aria-label="$t('Retirer l’image')" @click="remove(entry)" />
      </div>
    </figure>
    <button v-if="editable && media.length < TEST_LIMITS.media" type="button" class="add" data-test="media-add" @click="pick">
      <i :class="uploading ? 'pi pi-spin pi-spinner' : 'pi pi-image'"></i>
      <span>{{ uploading ? $t('Envoi…') : $t('Ajouter une image ou un GIF') }}</span>
      <span class="muted small">{{ $t('ou glissez-la, ou collez-la') }}</span>
    </button>
    <input ref="fileInput" type="file" accept="image/*,video/mp4,video/webm" multiple hidden @change="onPicked" />
    <TestAnnotator v-model:visible="annotatorOpen" :media="current" @save="saved" />
    <TestAnnotator v-model:visible="viewing" :media="current" read-only />
  </div>
</template>

<style scoped>
.strip {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr));
  gap: 0.75rem;
}
.strip.compact {
  grid-template-columns: repeat(auto-fill, minmax(8rem, 1fr));
}
.thumb {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  margin: 0;
}
.frame {
  position: relative;
  display: block;
  overflow: hidden;
  padding: 0;
  border: 1px solid var(--fb-border);
  border-radius: 10px;
  background: var(--fb-panel-alt);
  cursor: zoom-in;
  transition:
    box-shadow 0.15s,
    border-color 0.15s;
}
.frame:hover {
  border-color: var(--fb-accent);
  box-shadow: var(--fb-shadow-lg);
}
.frame :deep(.annotated) {
  max-height: 14rem;
}
.compact .frame :deep(.annotated) {
  max-height: 8rem;
}
.play {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: #fff;
  font-size: 1.6rem;
  text-shadow: 0 1px 6px rgb(0 0 0 / 60%);
}
.count {
  position: absolute;
  right: 0.35rem;
  bottom: 0.35rem;
  padding: 0.05rem 0.4rem;
  border-radius: 999px;
  background: rgb(17 24 39 / 72%);
  color: #fff;
  font-size: 0.7rem;
  line-height: 1.5;
}
.caption {
  overflow: hidden;
  color: var(--fb-muted);
  font-size: 0.8rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.actions {
  display: flex;
  justify-content: center;
  gap: 0.1rem;
}
.add {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.25rem;
  min-height: 6.5rem;
  padding: 0.75rem;
  border: 1.5px dashed var(--fb-border);
  border-radius: 10px;
  background: transparent;
  color: var(--fb-text);
  font: inherit;
  font-size: 0.85rem;
  cursor: pointer;
}
.add:hover {
  border-color: var(--fb-accent);
  color: var(--fb-accent);
}
.add .pi {
  font-size: 1.3rem;
}
</style>
