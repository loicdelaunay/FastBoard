<script setup lang="ts">
import { computed, ref } from 'vue';
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import Select from 'primevue/select';
import Tag from 'primevue/tag';
import { DOC_ROLE_LABELS, DOC_ROLES, type DocRole } from '@shared/docs';
import { GROUP_SPACE_ROLES, type GroupSpaceRole } from '@shared/groups';
import type { UserSummaryDTO } from '@shared/types';
import { api } from '@/api';
import GroupGrants from '@/components/common/GroupGrants.vue';
import UserAvatar from '@/components/common/UserAvatar.vue';
import { useTestingStore } from '@/stores/testing';
import { notifyError } from '@/utils/notify';

import { t } from '@/i18n';
/** Membres d'un espace de tests : tout le monde les voit, seul un propriétaire les change. */
const props = defineProps<{ users: UserSummaryDTO[] }>();
const visible = defineModel<boolean>('visible', { required: true });

const store = useTestingStore();
const newUser = ref<number | null>(null);
const newRole = ref<DocRole>('editor');

const roleOptions = computed(() => DOC_ROLES.map((role) => ({ value: role, label: t(DOC_ROLE_LABELS[role]) })));
/** Un groupe est lecteur ou éditeur, jamais propriétaire. */
const groupRoleOptions = computed(() => GROUP_SPACE_ROLES.map((role) => ({ value: role, label: t(DOC_ROLE_LABELS[role]) })));

async function runGroups(action: () => Promise<{ groups: typeof store.groups }>): Promise<void> {
  try {
    store.groups = (await action()).groups;
  } catch (error) {
    notifyError(error);
  }
}
const setGroup = (groupId: number, role: GroupSpaceRole) => runGroups(() => api.testSetGroup(store.space!.id, groupId, role));
const removeGroup = (groupId: number) => runGroups(() => api.testRemoveGroup(store.space!.id, groupId));
const candidates = computed(() => props.users.filter((user) => user.isActive && !store.members.some((member) => member.userId === user.id)));
const userOf = (id: number) => props.users.find((user) => user.id === id);

async function run(action: () => Promise<{ members: typeof store.members }>): Promise<void> {
  try {
    store.members = (await action()).members;
  } catch (error) {
    notifyError(error);
  }
}

const setRole = (userId: number, role: DocRole) => run(() => api.testSetMember(store.space!.id, userId, role));
const remove = (userId: number) => run(() => api.testRemoveMember(store.space!.id, userId));

async function add(): Promise<void> {
  if (newUser.value === null || !store.space) return;
  const { id } = store.space;
  const userId = newUser.value;
  await run(() => api.testAddMember(id, userId, newRole.value));
  newUser.value = null;
}
</script>

<template>
  <Dialog v-model:visible="visible" modal :header="$t('Membres de l’espace')" :style="{ width: 'min(32rem, calc(100vw - 2rem))' }">
    <ul class="members">
      <li v-for="member in store.members" :key="member.userId" class="member">
        <UserAvatar :user="userOf(member.userId)" />
        <strong class="truncate grow">{{ userOf(member.userId)?.name ?? $t('Utilisateur supprimé') }}</strong>
        <template v-if="store.isOwner">
          <Select :model-value="member.role" :options="roleOptions" option-label="label" option-value="value" size="small" :aria-label="$t('Rôle')" @update:model-value="(role: DocRole) => setRole(member.userId, role)" />
          <Button icon="pi pi-times" text rounded size="small" severity="secondary" :aria-label="$t('Retirer')" @click="remove(member.userId)" />
        </template>
        <Tag v-else :value="$t(DOC_ROLE_LABELS[member.role])" severity="secondary" />
      </li>
    </ul>

    <form v-if="store.isOwner" class="add" @submit.prevent="add">
      <Select v-model="newUser" :options="candidates" option-label="name" option-value="id" filter size="small" class="grow" :placeholder="$t('Ajouter une personne…')" :aria-label="$t('Ajouter une personne')" :empty-message="$t('Tout le monde est déjà membre.')" />
      <Select v-model="newRole" :options="roleOptions" option-label="label" option-value="value" size="small" :aria-label="$t('Rôle')" />
      <Button type="submit" icon="pi pi-plus" size="small" :disabled="newUser === null" :aria-label="$t('Ajouter')" />
    </form>
    <GroupGrants class="groups" :grants="store.groups" :role-options="groupRoleOptions" :editable="store.isOwner" :users="users" default-role="reader" @set="setGroup" @remove="removeGroup" />
    <p class="muted small hint">{{ $t('Lecteur : consulte les procédures, et passe les exécutions qui lui sont assignées. Éditeur : écrit les procédures, crée les campagnes et passe les tests. Propriétaire : gère aussi les membres et l’espace.') }}</p>
  </Dialog>
</template>

<style scoped>
.members {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  margin: 0 0 0.75rem;
  padding: 0;
  list-style: none;
}
.member,
.add {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.grow {
  flex: 1;
  min-width: 0;
}
.hint {
  margin: 0.75rem 0 0;
}
.groups {
  margin-top: 1.1rem;
  padding-top: 0.9rem;
  border-top: 1px solid var(--fb-border);
}
</style>
