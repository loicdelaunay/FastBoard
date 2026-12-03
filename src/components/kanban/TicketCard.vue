<script setup lang="ts">
import { computed } from 'vue';
import { todayISO, formatDateShort } from '@shared/dates';
import { progressOf } from '@/utils/progress';
import type { TicketDTO } from '@shared/types';
import ColorChip from '@/components/common/ColorChip.vue';
import ProgressMeter from '@/components/common/ProgressMeter.vue';
import UserAvatarGroup from '@/components/common/UserAvatarGroup.vue';
import StaleBar from '@/components/tickets/StaleBar.vue';
import { api } from '@/api';
import { connection } from '@/offline/connection';
import { useAuthStore } from '@/stores/auth';
import { notifyError } from '@/utils/notify';
import { useProjectStore } from '@/stores/project';
import { useUiStore } from '@/stores/ui';
import { dueDate, isOverdue, ticketKey } from '@/utils/tickets';
import { deliveryUrgency } from '@/utils/ticketSort';

import { t } from '@/i18n';
const props = defineProps<{ ticket: TicketDTO; draggable?: boolean; dragging?: boolean }>();
const emit = defineEmits<{ open: [] }>();

const project = useProjectStore();
const ui = useUiStore();
const auth = useAuthStore();

const category = computed(() => (props.ticket.categoryId ? project.categoriesById.get(props.ticket.categoryId) : undefined));
const delivery = computed(() => (props.ticket.deliveryId ? project.deliveriesById.get(props.ticket.deliveryId) : undefined));
const progress = computed(() => progressOf(props.ticket));
const priority = computed(() => (props.ticket.priorityId ? project.prioritiesById.get(props.ticket.priorityId) : undefined));
const components = computed(() => props.ticket.componentIds.flatMap((id) => project.componentsById.get(id) ?? []));
const partsDone = computed(() => props.ticket.parts.filter((part) => part.done).length);
/** Sous-tickets (et leur nombre terminé), ou ticket parent quand c'est un sous-ticket. */
const children = computed(() => project.childrenOf(props.ticket.id));
const childrenDone = computed(() => children.value.filter((child) => project.settings.completeStatuses.includes(child.status)).length);
const parent = computed(() => (props.ticket.parentId ? project.ticketsById.get(props.ticket.parentId) : undefined));
/** Réglage « Ticket » du projet : pas de barre à 0 %. */
const showProgress = computed(
  () =>
    project.fieldOn('progress') &&
    (props.ticket.assignees.length > 0 || progress.value > 0 || (children.value.length > 0 && props.ticket.progressFromChildren)) &&
    !(project.settings.hideZeroProgress && progress.value === 0),
);
/** Champs personnalisés affichés sur la carte (réglage du champ), avec leur valeur lisible. */
const cardFields = computed(() =>
  project.settings.customFields.flatMap((field) => {
    const value = props.ticket.customFields[field.id];
    if (!field.showOnCard || value === undefined) return [];
    let text: string;
    if (field.type === 'user') text = project.usersById.get(Number(value))?.name ?? '?';
    else if (field.type === 'checkbox') text = '✓';
    else if (field.type === 'date') text = formatDateShort(String(value));
    else text = Array.isArray(value) ? value.join(', ') : String(value);
    return [{ id: field.id, label: field.label, text }];
  }),
);
/** Ce ticket est bloqué par un autre ticket non terminé. */
const blocked = computed(() =>
  project.linksOf(props.ticket.id).some((link) => (link.incoming ? link.reason === 'Bloque' : link.reason === 'Bloqué par') && link.other.status !== 'done'),
);
const assignees = computed(() =>
  props.ticket.assignees.flatMap((assignee) => {
    const user = project.usersById.get(assignee.userId);
    return user ? [user] : [];
  }),
);
const doneIds = computed(() => props.ticket.assignees.filter((assignee) => assignee.done).map((assignee) => assignee.userId));
const startedIds = computed(() => props.ticket.assignees.filter((assignee) => !assignee.done && assignee.progress > 0).map((assignee) => assignee.userId));
/** Rappel d'avancement (réglage du projet) : personnes qui devraient mettre à jour le leur, et si j'en fais partie. */
const reminder = computed(() => project.progressReminders.get(props.ticket.id) ?? []);
/** Réagir d'un clic sur la carte demande, comme dans le ticket, le droit de commenter (projet non archivé). */
const canReact = computed(() => project.can('comment.create') && !project.archived && !connection.offline);
let reacting = false;
async function toggleReaction(emoji: string): Promise<void> {
  if (!canReact.value || reacting) return;
  reacting = true;
  try {
    project.setTicketReactions(props.ticket.id, (await api.toggleReaction('ticket', props.ticket.id, emoji)).reactions);
  } catch (error) {
    notifyError(error, t('Réaction non enregistrée'));
  } finally {
    reacting = false;
  }
}

/** « Vous, Bob et Vera » : qui a donné une réaction. */
function reactorsOf(userIds: number[]): string {
  return userIds.map((id) => (id === auth.user?.id ? t('Vous') : (project.usersById.get(id)?.name ?? t('Quelqu’un')))).join(', ');
}
const reminderMine = computed(() => auth.user !== null && reminder.value.includes(auth.user.id));
const reminderLabel = computed(() =>
  reminderMine.value
    ? t('Livraison en cours : pensez à mettre à jour votre avancement (pourcentage de votre ligne ou commentaire de progression).')
    : t('Avancement à mettre à jour (pourcentage ou commentaire) : {names}', { names: reminder.value.map((id) => project.usersById.get(id)?.name ?? '?').join(', ') }),
);
const due = computed(() => dueDate(props.ticket, delivery.value));
const overdue = computed(() => isOverdue(props.ticket, delivery.value, todayISO()));
const urgency = computed(() => deliveryUrgency(props.ticket, delivery.value, project.settings, todayISO()));
const urgencyLabel = computed(() => {
  const { level, daysLeft } = urgency.value;
  if (level === 'late') return t('Livraison dépassée de {n} jour|Livraison dépassée de {n} jours', { n: -daysLeft });
  if (daysLeft === 0) return t("La livraison se termine aujourd'hui");
  return t('Livraison dans {n} jour|Livraison dans {n} jours', { n: daysLeft });
});
const flashing = computed(() => project.flashes[props.ticket.id] !== undefined);
const linkCount = computed(() => project.linksOf(props.ticket.id).length);
/** Ce ticket est lié au ticket survolé : il clignote légèrement. */
const linked = computed(() => {
  const hovered = ui.hoveredTicketId;
  return hovered !== null && hovered !== props.ticket.id && project.linksOf(hovered).some((link) => link.other.id === props.ticket.id);
});

function onEnter(): void {
  if (linkCount.value) ui.hoveredTicketId = props.ticket.id;
}

function onLeave(): void {
  if (ui.hoveredTicketId === props.ticket.id) ui.hoveredTicketId = null;
}
</script>

<template>
  <article
    class="ticket-card"
    :class="{ dragging, flash: flashing, overdue, linked, 'link-source': ui.hoveredTicketId === ticket.id }"
    :data-ticket-id="ticket.id"
    :draggable="draggable"
    tabindex="0"
    role="button"
    :aria-label="`${ticketKey(project.project, ticket)} — ${ticket.title}`"
    @click="emit('open')"
    @keydown.enter.self="emit('open')"
    @contextmenu="ui.openTicketMenu($event, ticket.id)"
    @mouseenter="onEnter"
    @mouseleave="onLeave"
    @dragstart="onLeave"
  >
    <header class="top">
      <i v-if="priority && project.fieldOn('priority')" v-tooltip.top="$t('Priorité : {name}', { name: priority.name })" :class="priority.icon" class="priority" :style="{ color: priority.color }" :aria-label="$t('Priorité : {name}', { name: priority.name })"></i>
      <span class="key">{{ ticketKey(project.project, ticket) }}</span>
      <i v-if="blocked" v-tooltip.top="$t('Bloqué par un ticket non terminé')" class="pi pi-lock blocked" :aria-label="$t('Bloqué')"></i>
      <ColorChip v-if="category && project.fieldOn('category')" :label="category.name" :color="category.color" />
      <button type="button" class="menu-btn" :aria-label="$t('Actions du ticket')" aria-haspopup="menu" @click.stop="ui.openTicketMenu($event, ticket.id)"><i class="pi pi-ellipsis-h"></i></button>
    </header>

    <p v-if="parent" v-tooltip.top="$t('Sous-ticket de {key} — {title}', { key: ticketKey(project.project, parent), title: parent.title })" class="parent truncate"><i class="pi pi-sitemap"></i>{{ ticketKey(project.project, parent) }} · {{ parent.title }}</p>
    <h4 class="title">{{ ticket.title }}</h4>

    <div v-if="components.length && project.fieldOn('components')" class="components">
      <ColorChip v-for="component in components" :key="component.id" :label="component.name" :color="component.color" :icon="component.icon" />
    </div>

    <div v-if="cardFields.length" class="custom">
      <span v-for="field in cardFields" :key="field.id" class="custom-chip" :title="`${field.label} : ${field.text}`"><span class="custom-label">{{ field.label }}</span> {{ field.text }}</span>
    </div>

    <ProgressMeter v-if="showProgress" :value="progress" :height="5" />

    <!-- Réactions emoji du ticket : un clic sur une pastille ajoute la sienne (+1) ou la retire, sans ouvrir le ticket. -->
    <div v-if="ticket.reactions?.length" class="card-reactions" data-test="card-reactions">
      <button
        v-for="reaction in ticket.reactions"
        :key="reaction.emoji"
        v-tooltip.top="reactorsOf(reaction.userIds)"
        type="button"
        class="card-reaction"
        :class="{ mine: auth.user !== null && reaction.userIds.includes(auth.user.id) }"
        :disabled="!canReact"
        :aria-pressed="auth.user !== null && reaction.userIds.includes(auth.user.id)"
        :aria-label="$t('{emoji} : {n} réaction|{emoji} : {n} réactions', { emoji: reaction.emoji, n: reaction.userIds.length })"
        @click.stop="toggleReaction(reaction.emoji)"
        @pointerdown.stop
        @mousedown.stop
      >
        <span class="emoji">{{ reaction.emoji }}</span>{{ reaction.userIds.length }}
      </button>
    </div>

    <footer class="bottom">
      <div class="info">
        <span v-if="due && project.fieldOn('dates')" class="due" :class="{ late: overdue }" :title="overdue ? $t('En retard') : $t('Échéance')">
          <i class="pi pi-calendar"></i>{{ formatDateShort(due) }}
        </span>
        <span v-if="delivery && urgency.level !== 'none' && project.fieldOn('delivery')" v-tooltip.top="`${delivery.name} — ${urgencyLabel}`" class="delivery-chip" :class="urgency.level">
          <i class="pi pi-truck"></i><span class="truncate">{{ delivery.name }}</span><strong>{{ urgency.level === 'late' ? `+${-urgency.daysLeft} j` : `J-${urgency.daysLeft}` }}</strong>
        </span>
        <span v-else-if="delivery && project.fieldOn('delivery')" class="delivery" :style="{ '--d': delivery.color }" :title="$t('Livraison : {name}', { name: delivery.name })">
          <i class="pi pi-truck"></i><span class="truncate">{{ delivery.name }}</span>
        </span>
        <StaleBar :ticket="ticket" compact />
        <span v-if="reminder.length" v-tooltip.top="reminderLabel" class="reminder" :class="{ mine: reminderMine }" :aria-label="reminderLabel"><i class="pi pi-info-circle"></i>{{ $t('Avancement') }}</span>
        <span v-if="ticket.parts.length > ticket.assignees.length" class="comments" :class="{ complete: partsDone === ticket.parts.length }" :title="$t('Lignes d’avancement')"><i class="pi pi-list-check"></i>{{ partsDone }}/{{ ticket.parts.length }}</span>
        <span v-if="children.length && project.fieldOn('children')" class="comments" :class="{ complete: childrenDone === children.length }" :title="$t('Sous-tickets')"><i class="pi pi-sitemap"></i>{{ childrenDone }}/{{ children.length }}</span>
        <span v-if="linkCount && project.fieldOn('links')" class="comments" :title="$t('Dépendances')"><i class="pi pi-link"></i>{{ linkCount }}</span>
        <span v-if="ticket.attachmentCount && project.fieldOn('attachments')" class="comments" :title="$t('Pièces jointes')"><i class="pi pi-paperclip"></i>{{ ticket.attachmentCount }}</span>
        <span v-if="ticket.commentCount && project.fieldOn('comments')" class="comments" :data-comments-of="ticket.id"><i class="pi pi-comment"></i>{{ ticket.commentCount }}</span>
      </div>
      <UserAvatarGroup v-if="assignees.length && project.fieldOn('assignees')" :users="assignees" :highlight-ids="doneIds" :started-ids="startedIds" :max="3" />
    </footer>
  </article>
</template>

<style scoped>
.card-reactions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
}
.card-reaction {
  display: inline-flex;
  background: none;
  font-family: inherit;
  cursor: pointer;
  align-items: center;
  gap: 0.2rem;
  height: 1.35rem;
  padding: 0 0.4rem;
  border: 1px solid var(--fb-border);
  border-radius: 999px;
  color: var(--fb-muted);
  font-size: 0.72rem;
  line-height: 1;
}
.card-reaction:hover:not(:disabled) {
  border-color: var(--fb-accent);
}
.card-reaction:disabled {
  cursor: inherit;
}
.card-reaction.mine {
  border-color: var(--fb-accent);
  background: var(--fb-accent-soft);
  color: var(--fb-accent);
  font-weight: 700;
}
.card-reaction .emoji {
  font-family: 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif;
  font-size: 0.85rem;
}
.ticket-card {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  gap: 0.5rem;
  padding: 0.7rem 0.75rem;
  border: 1px solid var(--fb-border);
  border-radius: 10px;
  background: var(--fb-panel);
  box-shadow: var(--fb-shadow);
  cursor: pointer;
  transition: border-color 0.15s, box-shadow 0.15s, opacity 0.15s;
}
.ticket-card[draggable='true'] {
  cursor: grab;
}
.ticket-card:hover,
.ticket-card:focus-visible {
  border-color: var(--fb-accent);
  outline: none;
}
.ticket-card:focus-visible {
  box-shadow: 0 0 0 3px var(--fb-accent-soft);
}
.ticket-card.dragging {
  opacity: 0.35;
}
.top {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
}
.priority {
  font-size: 0.8rem;
  font-weight: 700;
}
.blocked {
  color: var(--fb-danger);
  font-size: 0.72rem;
}
.components {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
}
.complete {
  color: #16a34a;
  font-weight: 700;
}
.ticket-card.linked {
  animation: fb-link-blink 1.6s ease-in-out infinite;
}
.ticket-card.link-source {
  border-color: var(--fb-accent);
}
@keyframes fb-link-blink {
  0%,
  100% {
    border-color: var(--fb-border);
    box-shadow: var(--fb-shadow);
  }
  50% {
    border-color: var(--fb-accent);
    box-shadow: 0 0 0 3px var(--fb-accent-soft);
  }
}
@media (prefers-reduced-motion: reduce) {
  .ticket-card.linked {
    animation: none;
    border-color: var(--fb-accent);
  }
}
.key {
  font-size: 0.72rem;
  font-weight: 800;
  letter-spacing: 0.03em;
  color: var(--fb-muted);
}
.menu-btn {
  margin-left: auto;
  display: grid;
  place-items: center;
  width: 1.6rem;
  height: 1.6rem;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--fb-muted);
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s;
}
.ticket-card:hover .menu-btn,
.ticket-card:focus-within .menu-btn {
  opacity: 1;
}
.menu-btn:hover {
  background: var(--fb-panel-alt);
  color: var(--fb-text);
}
@media (hover: none) {
  .menu-btn {
    opacity: 1;
  }
}
.custom {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
}
.custom-chip {
  max-width: 100%;
  overflow: hidden;
  padding: 0.05rem 0.45rem;
  border-radius: 6px;
  background: var(--fb-panel-alt);
  font-size: 0.72rem;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.custom-label {
  color: var(--fb-muted);
  font-weight: 700;
}
.parent {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  margin: -0.2rem 0 -0.25rem;
  color: var(--fb-muted);
  font-size: 0.72rem;
  font-weight: 600;
}
.parent i {
  font-size: 0.65rem;
}
.title {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  margin: 0;
  font-size: 0.92rem;
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}
.info {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.2rem 0.6rem;
  min-width: 0;
  color: var(--fb-muted);
  font-size: 0.75rem;
}
.info i {
  margin-right: 0.25rem;
  font-size: 0.7rem;
}
.due.late {
  color: var(--fb-danger);
  font-weight: 700;
}
.reminder {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.05rem 0.4rem;
  border: 1px solid color-mix(in srgb, #0ea5e9 45%, transparent);
  border-radius: 999px;
  color: #0284c7;
  font-size: 0.72rem;
  font-weight: 600;
  white-space: nowrap;
}
.app-dark .reminder {
  color: #7dd3fc;
}
.reminder.mine {
  border-color: transparent;
  background: #0ea5e9;
  color: #fff;
}
.delivery-chip {
  --tone: #f59e0b;
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  max-width: 9rem;
  padding: 0 0.4rem;
  border-radius: 999px;
  background: color-mix(in srgb, var(--tone) 16%, transparent);
  border: 1px solid color-mix(in srgb, var(--tone) 40%, transparent);
  color: color-mix(in srgb, var(--tone) 75%, var(--fb-text));
  font-weight: 600;
}
.delivery-chip i {
  margin-right: 0;
}
.delivery-chip.urgent {
  --tone: #ef4444;
}
.delivery-chip.late {
  --tone: #b91c1c;
  background: color-mix(in srgb, var(--tone) 28%, transparent);
}
.delivery {
  display: inline-flex;
  align-items: center;
  max-width: 7rem;
  color: color-mix(in srgb, var(--d) 70%, var(--fb-text));
}
</style>
