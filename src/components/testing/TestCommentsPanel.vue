<script setup lang="ts">
import { computed, ref } from 'vue';
import Button from 'primevue/button';
import SelectButton from 'primevue/selectbutton';
import type { TestCommentDTO } from '@shared/testing';
import type { UserSummaryDTO } from '@shared/types';
import { api } from '@/api';
import MarkdownEditor from '@/components/common/MarkdownEditor.vue';
import MarkdownView from '@/components/common/MarkdownView.vue';
import ReactionBar from '@/components/common/ReactionBar.vue';
import UserAvatar from '@/components/common/UserAvatar.vue';
import { t } from '@/i18n';
import { connection } from '@/offline/connection';
import { docResolver } from '@/utils/docRender';
import { formatDateTime, formatRelative } from '@/utils/format';
import { notifyError } from '@/utils/notify';

/**
 * Commentaires en fil d'une procédure : sur la procédure, un chapitre ou un item. On répond, on résout un fil une fois
 * traité ; `@` mentionne une personne (notifiée). Le panneau montre la cible choisie, ou tous les fils.
 */
const props = defineProps<{
  nodeId: number;
  comments: readonly TestCommentDTO[];
  /** Cible montrée (identifiant d'un chapitre ou d'un item, `''` pour la procédure) ; `null` : tout. */
  target: string | null;
  /** Nom de chaque cible (« Item 1.2 », « Chapitre 2 · Connexion »). */
  labels: ReadonlyMap<string, string>;
  people: readonly UserSummaryDTO[];
  meId: number | null;
  isOwner: boolean;
}>();
const emit = defineEmits<{ close: []; 'update:target': [target: string | null]; reveal: [target: string] }>();

const draft = ref('');
const replies = ref<Record<number, string>>({});
const replying = ref<number | null>(null);
const busy = ref(false);
const showResolved = ref(false);
const resolver = computed(() => docResolver([...props.people]));
const userOf = (id: number | null) => props.people.find((user) => user.id === id);
const labelOf = (target: string): string => (target ? (props.labels.get(target) ?? t('Élément retiré')) : t('Procédure'));

const scopes = computed(() => [
  { value: 'all', label: t('Tout') },
  { value: 'here', label: props.target === null ? t('Procédure') : labelOf(props.target) },
]);
const scope = computed({
  get: () => (props.target === null ? 'all' : 'here'),
  set: (value: string) => emit('update:target', value === 'all' ? null : (props.target ?? '')),
});

const threads = computed(() => {
  const roots = props.comments.filter((comment) => comment.parentId === null && (props.target === null || comment.target === props.target));
  return roots
    .filter((comment) => showResolved.value || !comment.resolvedAt)
    .sort((a, b) => Number(Boolean(a.resolvedAt)) - Number(Boolean(b.resolvedAt)) || a.id - b.id)
    .map((root) => ({ root, replies: props.comments.filter((comment) => comment.parentId === root.id) }));
});
const resolvedCount = computed(() => props.comments.filter((comment) => comment.parentId === null && comment.resolvedAt && (props.target === null || comment.target === props.target)).length);

async function post(body: string, parentId?: number): Promise<boolean> {
  const text = body.trim();
  if (!text) return false;
  busy.value = true;
  try {
    await api.testComment(props.nodeId, { body: text, ...(parentId ? { parentId } : { target: props.target ?? '' }) });
    return true;
  } catch (error) {
    notifyError(error, t('Commentaire non envoyé'));
    return false;
  } finally {
    busy.value = false;
  }
}

async function submit(): Promise<void> {
  if (await post(draft.value)) draft.value = '';
}

async function submitReply(rootId: number): Promise<void> {
  if (await post(replies.value[rootId] ?? '', rootId)) {
    replies.value[rootId] = '';
    replying.value = null;
  }
}

async function resolve(comment: TestCommentDTO): Promise<void> {
  try {
    await api.testUpdateComment(comment.id, { resolved: !comment.resolvedAt });
  } catch (error) {
    notifyError(error);
  }
}

async function remove(comment: TestCommentDTO): Promise<void> {
  try {
    await api.testDeleteComment(comment.id);
  } catch (error) {
    notifyError(error);
  }
}

function onKey(event: KeyboardEvent, send: () => void): void {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    send();
  }
}
</script>

<template>
  <aside class="panel" :aria-label="$t('Commentaires')">
    <header class="head">
      <i class="pi pi-comments"></i>
      <strong>{{ $t('Commentaires') }}</strong>
      <span class="grow"></span>
      <Button v-tooltip.left="$t('Fermer')" icon="pi pi-times" text rounded size="small" severity="secondary" :aria-label="$t('Fermer')" @click="emit('close')" />
    </header>
    <div class="scope">
      <SelectButton v-model="scope" :options="scopes" option-label="label" option-value="value" :allow-empty="false" size="small" />
    </div>

    <div class="threads">
      <p v-if="!threads.length" class="muted small empty">{{ target === null ? $t('Aucun commentaire pour l’instant.') : $t('Aucun commentaire ici pour l’instant.') }}</p>
      <article v-for="thread in threads" :key="thread.root.id" class="thread" :class="{ resolved: thread.root.resolvedAt }">
        <button v-if="target === null" type="button" class="target" @click="emit('reveal', thread.root.target)"><i class="pi pi-map-marker"></i> {{ labelOf(thread.root.target) }}</button>
        <div v-for="comment in [thread.root, ...thread.replies]" :key="comment.id" class="comment">
          <UserAvatar :user="userOf(comment.userId)" size="small" />
          <div class="content">
            <div class="meta">
              <strong>{{ userOf(comment.userId)?.name ?? $t('Utilisateur supprimé') }}</strong>
              <time class="muted small" :datetime="comment.createdAt" :title="formatDateTime(comment.createdAt)">{{ formatRelative(comment.createdAt) }}</time>
            </div>
            <MarkdownView class="body" :text="comment.body" :resolver="resolver" />
            <div class="row-actions">
              <ReactionBar kind="testComment" :target-id="comment.id" :reactions="comment.reactions" :users="people" compact />
              <Button v-if="comment.userId === meId || isOwner" v-tooltip.top="$t('Supprimer')" icon="pi pi-trash" text rounded size="small" severity="secondary" :aria-label="$t('Supprimer')" :disabled="connection.offline" @click="remove(comment)" />
            </div>
          </div>
        </div>
        <footer class="thread-foot">
          <Button :label="thread.root.resolvedAt ? $t('Rouvrir') : $t('Résoudre')" :icon="thread.root.resolvedAt ? 'pi pi-replay' : 'pi pi-check'" text size="small" :disabled="connection.offline" @click="resolve(thread.root)" />
          <Button v-if="replying !== thread.root.id" :label="$t('Répondre')" icon="pi pi-reply" text size="small" :disabled="connection.offline" @click="replying = thread.root.id" />
        </footer>
        <div v-if="replying === thread.root.id" class="composer">
          <MarkdownEditor v-model="replies[thread.root.id]" :people="[...people]" rows="2" auto-resize fluid autofocus :placeholder="$t('Votre réponse… @ pour mentionner')" @keydown="onKey($event, () => submitReply(thread.root.id))" @escape="replying = null" />
          <div class="send">
            <Button :label="$t('Annuler')" text size="small" severity="secondary" @click="replying = null" />
            <Button :label="$t('Répondre')" size="small" :loading="busy" :disabled="!(replies[thread.root.id] ?? '').trim()" @click="submitReply(thread.root.id)" />
          </div>
        </div>
      </article>
      <Button v-if="resolvedCount" :label="showResolved ? $t('Masquer les fils résolus') : $t('Voir les fils résolus ({n})', { n: resolvedCount })" text size="small" severity="secondary" @click="showResolved = !showResolved" />
    </div>

    <form class="composer main-composer" @submit.prevent="submit">
      <p class="muted small where"><i class="pi pi-map-marker"></i> {{ target === null ? $t('Sur la procédure') : labelOf(target) }}</p>
      <MarkdownEditor v-model="draft" :people="[...people]" rows="3" auto-resize fluid :placeholder="$t('Votre commentaire… @ pour mentionner')" :disabled="connection.offline" @keydown="onKey($event, submit)" />
      <div class="send">
        <span class="muted small">Ctrl ↵</span>
        <Button type="submit" :label="$t('Commenter')" icon="pi pi-send" size="small" :loading="busy" :disabled="!draft.trim() || connection.offline" />
      </div>
    </form>
  </aside>
</template>

<style scoped>
.panel {
  display: flex;
  flex-direction: column;
  width: 24rem;
  max-width: 100%;
  min-height: 0;
  border-left: 1px solid var(--fb-border);
  background: var(--fb-panel);
}
.head {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.5rem 0.75rem;
  border-bottom: 1px solid var(--fb-border);
}
.grow {
  flex: 1;
}
.scope {
  padding: 0.5rem 0.75rem 0;
}
.threads {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0.75rem;
  min-height: 0;
  padding: 0.75rem;
  overflow-y: auto;
}
.empty {
  margin: 1rem 0;
  text-align: center;
}
.thread {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  padding: 0.65rem;
  border: 1px solid var(--fb-border);
  border-radius: 10px;
  background: var(--fb-bg, var(--fb-panel));
}
.thread.resolved {
  opacity: 0.7;
}
.target {
  align-self: flex-start;
  padding: 0.1rem 0.5rem;
  border: 0;
  border-radius: 999px;
  background: color-mix(in srgb, var(--fb-module-tests) 14%, transparent);
  color: var(--fb-module-tests);
  font: inherit;
  font-size: 0.75rem;
  font-weight: 700;
  cursor: pointer;
}
.comment {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 0.5rem;
}
.content {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  min-width: 0;
}
.meta {
  display: flex;
  align-items: baseline;
  gap: 0.4rem;
  font-size: 0.85rem;
}
.body {
  font-size: 0.9rem;
  overflow-wrap: anywhere;
}
.row-actions {
  display: flex;
  align-items: center;
  gap: 0.25rem;
}
.thread-foot {
  display: flex;
  gap: 0.25rem;
}
.composer {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}
.main-composer {
  padding: 0.65rem 0.75rem;
  border-top: 1px solid var(--fb-border);
}
.where {
  margin: 0;
}
.send {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.5rem;
}
</style>
