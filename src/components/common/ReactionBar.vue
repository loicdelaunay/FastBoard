<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import Popover from 'primevue/popover';
import { MORE_REACTIONS, QUICK_REACTIONS, type ReactionDTO, type ReactionTarget } from '@shared/reactions';
import { api } from '@/api';
import { t } from '@/i18n';
import { connection } from '@/offline/connection';
import { realtime } from '@/realtime/socket';
import { useAuthStore } from '@/stores/auth';
import { notifyError } from '@/utils/notify';

/**
 * Réactions emoji d'un ticket, d'une note ou d'un tableau blanc : une pastille par emoji (avec son compte, en couleur
 * quand on l'a donné soi-même), un clic pour ajouter ou retirer la sienne, et le bouton « Réagir » pour en choisir une.
 * Les réactions des autres arrivent en temps réel (évènement du projet, ou de l'espace regardé).
 */
const props = withDefaults(
  defineProps<{
    kind: ReactionTarget;
    targetId: number;
    /** Personnes connues, pour nommer qui a réagi. */
    users?: ReadonlyArray<{ id: number; name: string }>;
    /** Faux : on voit les réactions sans pouvoir en donner (lecteur d'un projet, projet archivé). */
    canReact?: boolean;
    /** Plus serré, pour une barre d'état ou un en-tête. */
    compact?: boolean;
    /** Réactions déjà connues (celles d'un commentaire, arrivées avec lui) : rien n'est demandé au serveur. */
    reactions?: ReactionDTO[] | undefined;
  }>(),
  { users: () => [], canReact: true, compact: false, reactions: undefined },
);

const auth = useAuthStore();
const reactions = ref<ReactionDTO[]>([]);
const busy = ref(false);
const picker = ref<InstanceType<typeof Popover> | null>(null);
const allowed = computed(() => props.canReact && !connection.offline);

let loadedFor = '';
async function load(): Promise<void> {
  if (props.reactions !== undefined) return;
  const key = `${props.kind}:${props.targetId}`;
  loadedFor = key;
  try {
    const { reactions: current } = await api.reactions(props.kind, props.targetId);
    if (loadedFor === key) reactions.value = current;
  } catch {
    // Élément disparu ou hors ligne sans copie : pas de réactions à montrer.
    if (loadedFor === key) reactions.value = [];
  }
}
watch(() => `${props.kind}:${props.targetId}`, () => void load(), { immediate: true });
// Réactions fournies : elles suivent celles de l'élément (mises à jour par le temps réel de la page).
watch(
  () => props.reactions,
  (given) => {
    if (given !== undefined) reactions.value = given;
  },
  { immediate: true },
);

function receive(kind: ReactionTarget, id: number, current: ReactionDTO[]): void {
  if (kind === props.kind && id === props.targetId) reactions.value = current;
}
const stops = [
  realtime.on('event', (event) => event.type === 'reactions.changed' && receive('ticket', event.ticketId, event.reactions)),
  realtime.on('doc', (message) => message.t === 'docs.reactions' && receive('doc', message.nodeId, message.reactions)),
  realtime.on('board', (message) => message.t === 'boards.reactions' && receive('board', message.boardId, message.reactions)),
  realtime.on('test', (message) => message.t === 'tests.reactions' && receive('test', message.nodeId, message.reactions)),
  // Reconnexion : des réactions ont pu passer pendant la coupure.
  realtime.on('resync', () => void load()),
];
onBeforeUnmount(() => stops.forEach((stop) => stop()));

const me = computed(() => auth.user?.id ?? null);
const names = computed(() => new Map(props.users.map((user) => [user.id, user.name])));

function mine(reaction: ReactionDTO): boolean {
  return me.value !== null && reaction.userIds.includes(me.value);
}

/** « Bob, Vera et 3 autres ont réagi 👍 », avec « Vous » en premier. */
function who(reaction: ReactionDTO): string {
  const people = [...reaction.userIds].sort((a, b) => Number(b === me.value) - Number(a === me.value)).map((id) => (id === me.value ? t('Vous') : (names.value.get(id) ?? t('Quelqu’un'))));
  const shown = people.slice(0, 6).join(', ');
  const rest = people.length - 6;
  return rest > 0 ? t('{who} et {n} autres', { who: shown, n: rest }) : shown;
}

async function toggle(emoji: string): Promise<void> {
  if (!allowed.value || busy.value) return;
  busy.value = true;
  try {
    reactions.value = (await api.toggleReaction(props.kind, props.targetId, emoji)).reactions;
  } catch (error) {
    notifyError(error, t('Réaction non enregistrée'));
  } finally {
    busy.value = false;
  }
}

function pick(emoji: string): void {
  picker.value?.hide();
  void toggle(emoji);
}

function given(emoji: string): boolean {
  const reaction = reactions.value.find((entry) => entry.emoji === emoji);
  return reaction !== undefined && mine(reaction);
}
</script>

<template>
  <div class="reactions" :class="{ compact }" data-test="reactions">
    <button
      v-for="reaction in reactions"
      :key="reaction.emoji"
      v-tooltip.top="who(reaction)"
      type="button"
      class="reaction"
      :class="{ mine: mine(reaction) }"
      :disabled="!allowed"
      :aria-pressed="mine(reaction)"
      :aria-label="$t('{emoji} : {n} réaction|{emoji} : {n} réactions', { emoji: reaction.emoji, n: reaction.userIds.length })"
      @click="toggle(reaction.emoji)"
    >
      <span class="emoji">{{ reaction.emoji }}</span><span class="count">{{ reaction.userIds.length }}</span>
    </button>
    <button
      v-if="allowed"
      v-tooltip.top="$t('Réagir')"
      type="button"
      class="reaction add"
      :aria-label="$t('Ajouter une réaction')"
      aria-haspopup="true"
      data-test="reaction-add"
      @click="picker?.toggle($event)"
    >
      <i class="pi pi-face-smile"></i><i class="pi pi-plus plus"></i>
    </button>
    <Popover ref="picker">
      <div class="picker" role="listbox" :aria-label="$t('Réactions')">
        <div class="grid quick">
          <button v-for="emoji in QUICK_REACTIONS" :key="emoji" type="button" class="choice" :class="{ on: given(emoji) }" role="option" :aria-selected="given(emoji)" @click="pick(emoji)">{{ emoji }}</button>
        </div>
        <div class="grid">
          <button v-for="emoji in MORE_REACTIONS" :key="emoji" type="button" class="choice" :class="{ on: given(emoji) }" role="option" :aria-selected="given(emoji)" @click="pick(emoji)">{{ emoji }}</button>
        </div>
      </div>
    </Popover>
  </div>
</template>

<style scoped>
.reactions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.3rem;
}
.reaction {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  height: 1.75rem;
  padding: 0 0.5rem;
  border: 1px solid var(--fb-border);
  border-radius: 999px;
  background: var(--fb-panel);
  color: var(--fb-text);
  font: inherit;
  font-size: 0.8rem;
  line-height: 1;
  cursor: pointer;
  transition:
    background-color 0.12s,
    border-color 0.12s;
}
.reaction:hover:not(:disabled) {
  border-color: var(--fb-accent);
}
.reaction:disabled {
  cursor: default;
}
.reaction.mine {
  border-color: var(--fb-accent);
  background: var(--fb-accent-soft);
  color: var(--fb-accent);
  font-weight: 700;
}
.reaction .emoji {
  font-size: 1rem;
  font-family: 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif;
}
.reaction.add {
  gap: 0;
  color: var(--fb-muted);
  border-style: dashed;
}
.reaction.add:hover {
  color: var(--fb-accent);
}
.reaction.add .plus {
  margin-left: -0.1rem;
  font-size: 0.55rem;
  align-self: flex-start;
  margin-top: 0.35rem;
}
.compact {
  flex-wrap: nowrap;
  gap: 0.2rem;
}
.compact .reaction {
  height: 1.5rem;
  padding: 0 0.4rem;
  font-size: 0.74rem;
}
.compact .reaction .emoji {
  font-size: 0.88rem;
}
.picker {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  width: 17rem;
}
.grid {
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 0.15rem;
}
.grid.quick {
  padding-bottom: 0.4rem;
  border-bottom: 1px solid var(--fb-border);
}
.choice {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  aspect-ratio: 1;
  border: 0;
  border-radius: 6px;
  background: none;
  font-size: 1.15rem;
  font-family: 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif;
  cursor: pointer;
}
.choice:hover {
  background: var(--fb-hover, color-mix(in srgb, var(--fb-text) 8%, transparent));
  transform: scale(1.15);
}
.choice.on {
  background: var(--fb-accent-soft);
}
</style>
