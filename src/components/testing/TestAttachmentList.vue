<script setup lang="ts">
import { ref } from 'vue';
import Button from 'primevue/button';
import { docFileIcon } from '@shared/docs';
import { TEST_ASSET_LIMITS, TEST_LIMITS, testAssetUrl, testAttachmentLink, testId, type TestAttachment } from '@shared/testing';
import { api } from '@/api';
import { t } from '@/i18n';
import { formatBytes } from '@/utils/files';
import { notify, notifyError } from '@/utils/notify';

/**
 * Pièces jointes d'une procédure (PDF, tableur, jeu de données…) : chacune s'ouvre (un PDF) ou se télécharge. En
 * édition : ajout (bouton ou glisser-déposer), retrait, et copie du lien à coller dans un texte ; `@` les propose aussi.
 */
const props = withDefaults(defineProps<{ attachments: readonly TestAttachment[]; spaceId?: number; editable?: boolean }>(), { spaceId: 0, editable: false });
const emit = defineEmits<{ update: [attachments: TestAttachment[]] }>();

const uploading = ref(0);
const dropping = ref(false);
const input = ref<HTMLInputElement | null>(null);

async function addFiles(files: readonly File[]): Promise<void> {
  const room = TEST_LIMITS.attachments - props.attachments.length;
  if (room <= 0) {
    notifyError(new Error(t('Une procédure garde au plus {n} pièces jointes.', { n: TEST_LIMITS.attachments })));
    return;
  }
  let list = [...props.attachments];
  for (const file of files.slice(0, room)) {
    if (file.size > TEST_ASSET_LIMITS.bytes) {
      notifyError(new Error(t('« {name} » dépasse {size}.', { name: file.name, size: formatBytes(TEST_ASSET_LIMITS.bytes) })));
      continue;
    }
    uploading.value += 1;
    try {
      const { asset } = await api.testUploadFile(props.spaceId, file);
      list = [...list, { id: testId(), asset: asset.key, name: asset.name, mime: asset.mime, size: asset.size }];
      emit('update', list);
    } catch (error) {
      notifyError(error, t('Pièce jointe non envoyée'));
    } finally {
      uploading.value -= 1;
    }
  }
}

function onPicked(event: Event): void {
  const target = event.target as HTMLInputElement;
  const files = Array.from(target.files ?? []);
  target.value = '';
  void addFiles(files);
}

function onDrop(event: DragEvent): void {
  dropping.value = false;
  if (!props.editable) return;
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (!files.length) return;
  event.preventDefault();
  void addFiles(files);
}

function onDragOver(event: DragEvent): void {
  if (!props.editable || !event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  dropping.value = true;
}

function remove(attachment: TestAttachment): void {
  emit(
    'update',
    props.attachments.filter((entry) => entry.id !== attachment.id),
  );
}

async function copyLink(attachment: TestAttachment): Promise<void> {
  try {
    await navigator.clipboard.writeText(testAttachmentLink(attachment));
    notify('success', t('Lien copié'), t('Collez-le dans un texte de la procédure, ou tapez @ et le nom du fichier.'));
  } catch {
    notifyError(new Error(t('Copie impossible dans ce navigateur.')));
  }
}

defineExpose({ pick: () => input.value?.click(), addFiles });
</script>

<template>
  <div class="files" :class="{ dropping }" @dragover="onDragOver" @dragleave="dropping = false" @drop="onDrop">
    <ul v-if="attachments.length" class="list">
      <li v-for="attachment in attachments" :key="attachment.id" class="file" data-test="attachment">
        <a :href="testAssetUrl(attachment.asset)" target="_blank" rel="noopener" class="name" :title="attachment.name">
          <i :class="docFileIcon(attachment.name)" class="icon" :data-pdf="attachment.mime === 'application/pdf' || undefined"></i>
          <span class="truncate">{{ attachment.name }}</span>
          <span v-if="attachment.size" class="muted small size">{{ formatBytes(attachment.size) }}</span>
        </a>
        <template v-if="editable">
          <Button v-tooltip.top="$t('Copier le lien à coller dans un texte')" icon="pi pi-link" text rounded size="small" severity="secondary" :aria-label="$t('Copier le lien à coller dans un texte')" @click="copyLink(attachment)" />
          <Button v-tooltip.top="$t('Retirer la pièce jointe')" icon="pi pi-times" text rounded size="small" severity="danger" :aria-label="$t('Retirer la pièce jointe')" @click="remove(attachment)" />
        </template>
      </li>
    </ul>
    <p v-else-if="!editable" class="muted small">{{ $t('Aucune pièce jointe.') }}</p>
    <button v-if="editable && attachments.length < TEST_LIMITS.attachments" type="button" class="add" data-test="attachment-add" @click="input?.click()">
      <i :class="uploading ? 'pi pi-spin pi-spinner' : 'pi pi-paperclip'"></i>
      <span>{{ uploading ? $t('Envoi…') : $t('Joindre un fichier') }}</span>
      <span class="muted small">{{ $t('PDF, tableur, jeu de données… ou glissez-le ici') }}</span>
    </button>
    <input ref="input" type="file" multiple hidden data-test="attachment-input" @change="onPicked" />
  </div>
</template>

<style scoped>
.files {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  border-radius: 8px;
}
.files.dropping {
  outline: 2px dashed var(--fb-accent);
  outline-offset: 3px;
}
.list {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.file {
  display: flex;
  align-items: center;
  gap: 0.1rem;
  min-width: 0;
}
.name {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 0.45rem;
  min-width: 0;
  padding: 0.3rem 0.45rem;
  border-radius: 6px;
  color: var(--fb-text);
  text-decoration: none;
}
.name:hover {
  background: var(--fb-panel-alt);
  color: var(--fb-accent);
}
.icon {
  color: var(--fb-muted);
}
.icon[data-pdf] {
  color: #dc2626;
}
.size {
  flex-shrink: 0;
  margin-left: auto;
}
.add {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.2rem 0.5rem;
  padding: 0.45rem 0.6rem;
  border: 1.5px dashed var(--fb-border);
  border-radius: 8px;
  background: transparent;
  color: var(--fb-text);
  font: inherit;
  font-size: 0.85rem;
  text-align: left;
  cursor: pointer;
}
.add:hover {
  border-color: var(--fb-accent);
  color: var(--fb-accent);
}
</style>
