import { computed, ref, shallowRef } from 'vue';
import { defineStore } from 'pinia';
import { docRoleAtLeast } from '@shared/docs';
import type { SpaceGroupDTO } from '@shared/groups';
import type { TestMemberDTO, TestNodeDTO, TestPresenceDTO, TestRole, TestSpaceDTO } from '@shared/testing';
import { api } from '@/api';
import { realtime, type TestServerMessage } from '@/realtime/socket';

/**
 * Module Tests : liste des espaces, et espace ouvert avec son arbre, ses membres et qui modifie quoi, tenus à jour en
 * direct. Les messages d'une procédure ou d'une campagne repartent vers les écrans qui les attendent (`onMessage`).
 */
export const useTestingStore = defineStore('testing', () => {
  const spaces = ref<TestSpaceDTO[]>([]);
  const loading = ref(false);
  const loaded = ref(false);

  /** Procédure ouverte en lecture ou en édition (choix gardé sur cet appareil). */
  const MODE_KEY = 'fb.tests.mode';
  const procedureMode = ref<'read' | 'edit'>(
    (() => {
      try {
        return localStorage.getItem(MODE_KEY) === 'edit' ? 'edit' : 'read';
      } catch {
        return 'read';
      }
    })(),
  );
  function setProcedureMode(value: 'read' | 'edit'): void {
    procedureMode.value = value;
    try {
      localStorage.setItem(MODE_KEY, value);
    } catch {
      // Choix gardé pour cette page seulement.
    }
  }

  const space = ref<TestSpaceDTO | null>(null);
  const nodes = ref<TestNodeDTO[]>([]);
  const members = ref<TestMemberDTO[]>([]);
  const groups = ref<SpaceGroupDTO[]>([]);
  const revoked = ref(false);
  /** Qui modifie quoi dans l'espace ouvert. */
  const editors = shallowRef<TestPresenceDTO[]>([]);
  /** Ce que la personne modifie elle-même (renvoyé à la reconnexion). */
  let focus: { nodeId: number | null; target: string | null } = { nodeId: null, target: null };

  const role = computed<TestRole>(() => space.value?.role ?? 'reader');
  const canEdit = computed(() => docRoleAtLeast(role.value, 'editor'));
  const isOwner = computed(() => role.value === 'owner');
  /** Personnes qui ont accès à l'espace (membres directs et par un groupe). */
  const memberIds = computed(() => new Set([...members.value.map((member) => member.userId), ...groups.value.flatMap((group) => group.memberIds)]));

  async function fetchSpaces(): Promise<void> {
    loading.value = true;
    try {
      spaces.value = (await api.testSpaces()).spaces;
      loaded.value = true;
    } finally {
      loading.value = false;
    }
  }

  async function reload(spaceId: number): Promise<void> {
    const result = await api.testSpace(spaceId);
    space.value = result.space;
    nodes.value = result.nodes;
    members.value = result.members;
    groups.value = result.groups;
  }

  async function openSpace(spaceId: number): Promise<void> {
    revoked.value = false;
    await reload(spaceId);
    realtime.sendTest({ t: 'tests.watch', spaceId });
    if (focus.nodeId !== null) realtime.sendTest({ t: 'tests.focus', ...focus });
  }

  function closeSpace(): void {
    space.value = null;
    nodes.value = [];
    members.value = [];
    groups.value = [];
    editors.value = [];
    focus = { nodeId: null, target: null };
    realtime.sendTest({ t: 'tests.watch', spaceId: null });
  }

  /** Dit aux autres ce que l'on modifie (une procédure et un chapitre, une étape ou `meta`), ou plus rien. */
  function setFocus(nodeId: number | null, target: string | null): void {
    if (focus.nodeId === nodeId && focus.target === target) return;
    focus = { nodeId, target };
    realtime.sendTest({ t: 'tests.focus', nodeId, target });
  }

  /** Les autres qui modifient cette procédure, par cible. */
  function editorsOf(nodeId: number, selfId: number | undefined): Map<string, number[]> {
    const byTarget = new Map<string, number[]>();
    for (const editor of editors.value) {
      if (editor.nodeId !== nodeId || editor.userId === selfId || !editor.target) continue;
      byTarget.set(editor.target, [...(byTarget.get(editor.target) ?? []), editor.userId]);
    }
    return byTarget;
  }

  const listeners = new Set<(message: TestServerMessage) => void>();
  /** Écoute les messages de l'espace ouvert (opérations, exécutions, commentaires…). */
  function onMessage(handler: (message: TestServerMessage) => void): () => void {
    listeners.add(handler);
    return () => listeners.delete(handler);
  }

  realtime.on('test', (message) => {
    if (message.spaceId !== space.value?.id) return;
    if (message.t === 'tests.tree') nodes.value = message.nodes;
    else if (message.t === 'tests.access') void reload(message.spaceId).catch(() => undefined);
    else if (message.t === 'tests.revoked') revoked.value = true;
    else if (message.t === 'tests.presence') editors.value = message.editors;
    for (const handler of listeners) handler(message);
  });
  realtime.on('open', () => {
    if (space.value) void openSpace(space.value.id).catch(() => undefined);
  });
  realtime.on('spacesRefresh', () => {
    if (loaded.value) void fetchSpaces().catch(() => undefined);
  });

  return { procedureMode, setProcedureMode, spaces, loading, loaded, space, nodes, members, groups, revoked, editors, role, canEdit, isOwner, memberIds, fetchSpaces, openSpace, closeSpace, reload, setFocus, editorsOf, onMessage };
});
