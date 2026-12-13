<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import Button from 'primevue/button';
import { api } from '@/api';
import { connection } from '@/offline/connection';

/** Lien direct vers une procédure (mention, lien copié, notification) : on retrouve son espace, puis on l'ouvre. */
const route = useRoute();
const router = useRouter();
const failed = ref(false);

onMounted(async () => {
  try {
    const { space, node } = await api.testProcedure(Number(route.params.nodeId));
    // Item cité (`?item=…`) : la procédure s'ouvre sur lui.
    const item = typeof route.query.item === 'string' && route.query.item ? { item: route.query.item } : {};
    await router.replace({ name: 'test-space', params: { spaceId: space.id }, query: { procedure: String(node.id), ...item } });
  } catch {
    failed.value = true;
  }
});
</script>

<template>
  <div class="page state">
    <template v-if="failed && connection.offline">
      <i class="pi pi-cloud icon"></i>
      <h2>{{ $t('Serveur injoignable : lecture seule') }}</h2>
      <p class="muted">{{ $t('Hors ligne : cette procédure n’a pas été ouverte sur cet appareil avant la coupure, elle n’est pas disponible.') }}</p>
    </template>
    <template v-else-if="failed">
      <i class="pi pi-lock icon"></i>
      <h2>{{ $t('Procédure introuvable') }}</h2>
      <p class="muted">{{ $t('Elle a peut-être été supprimée, ou vous n’y avez pas accès.') }}</p>
      <Button :label="$t('Tous les espaces de tests')" severity="secondary" outlined @click="router.push({ name: 'tests' })" />
    </template>
    <p v-else class="muted"><i class="pi pi-spin pi-spinner"></i> {{ $t('Chargement…') }}</p>
  </div>
</template>

<style scoped>
.state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  padding: 3rem 1rem;
  text-align: center;
}
.icon {
  color: var(--fb-module-tests);
  font-size: 2rem;
}
h2 {
  margin: 0;
}
</style>
