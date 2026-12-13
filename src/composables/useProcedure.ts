import { onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue';
import { applyOps, sanitizeOp, type TestNodeDTO, type TestOp, type TestProcedure, type TestRole } from '@shared/testing';
import { api } from '@/api';
import { clientId } from '@/api/http';
import { useTestingStore } from '@/stores/testing';
import { connection } from '@/offline/connection';
import { notifyError } from '@/utils/notify';

interface Batch {
  ops: TestOp[];
  key: string;
}

/**
 * Procédure ouverte, tenue à jour en direct. Une modification s'affiche tout de suite (appliquée localement), part au
 * serveur dans l'ordre, et revient aux autres. Ce qui est affiché : l'état confirmé par le serveur, plus les
 * modifications encore en route. Une opération reçue s'applique si elle suit la révision connue ; un trou (message
 * perdu, reconnexion) fait relire la procédure, sans perdre ce qui est en route (les opérations sont idempotentes).
 */
export function useProcedure(nodeId: Ref<number | null>) {
  const store = useTestingStore();
  const doc = shallowRef<TestProcedure | null>(null);
  const node = ref<TestNodeDTO | null>(null);
  const role = ref<TestRole>('reader');
  const loading = ref(false);
  const failed = ref(false);
  /** Envois en cours (pour « Enregistrement… »). */
  const saving = ref(0);

  let confirmed: TestProcedure | null = null;
  let revision = 0;
  let pending: Batch[] = [];
  let queue: Promise<void> = Promise.resolve();
  let generation = 0;

  function recompute(): void {
    if (!confirmed) {
      doc.value = null;
      return;
    }
    doc.value = pending.length ? applyOps(confirmed, pending.flatMap((batch) => batch.ops)) : confirmed;
  }

  async function load(): Promise<void> {
    const id = nodeId.value;
    const mine = ++generation;
    if (id === null) {
      confirmed = null;
      node.value = null;
      recompute();
      return;
    }
    loading.value = !confirmed;
    failed.value = false;
    try {
      const result = await api.testProcedure(id);
      if (mine !== generation) return;
      confirmed = result.procedure;
      revision = result.revision;
      node.value = result.node;
      role.value = result.role;
      recompute();
    } catch (error) {
      if (mine !== generation) return;
      failed.value = true;
      confirmed = null;
      recompute();
      // Hors ligne, la page dit déjà que la procédure n'a pas été gardée sur l'appareil.
      if (!connection.offline) notifyError(error);
    } finally {
      if (mine === generation) loading.value = false;
    }
  }

  let reloadTimer = 0;
  function scheduleReload(): void {
    window.clearTimeout(reloadTimer);
    reloadTimer = window.setTimeout(() => void load(), 150);
  }

  /** Applique des opérations (affichées aussitôt) et les envoie au serveur. */
  function send(raw: TestOp[]): void {
    const id = nodeId.value;
    if (id === null || !confirmed) return;
    const ops = raw.map((op) => sanitizeOp(op)).filter((op): op is TestOp => op !== null);
    if (!ops.length) return;
    const batch: Batch = { ops, key: JSON.stringify(ops) };
    pending.push(batch);
    recompute();
    saving.value += 1;
    const mine = generation;
    queue = queue.then(async () => {
      try {
        const result = await api.testOps(id, ops);
        if (mine !== generation) return;
        const index = pending.indexOf(batch);
        if (index >= 0) {
          pending.splice(index, 1);
          // Pas encore vu revenir par le temps réel : on l'applique à l'état confirmé si elle suit la révision connue.
          if (result.revision === revision + 1) {
            confirmed = applyOps(confirmed!, ops);
            revision = result.revision;
          } else if (result.revision > revision) {
            scheduleReload();
          }
        }
        recompute();
      } catch (error) {
        const index = pending.indexOf(batch);
        if (index >= 0) pending.splice(index, 1);
        recompute();
        notifyError(error);
        scheduleReload();
      } finally {
        saving.value -= 1;
      }
    });
  }

  const stop = store.onMessage((message) => {
    if (message.t !== 'tests.ops' || message.nodeId !== nodeId.value || !confirmed) return;
    if (message.replaced) {
      scheduleReload();
      return;
    }
    if (message.revision <= revision - 1) return;
    if (message.revision > revision + 1) {
      scheduleReload();
      return;
    }
    confirmed = applyOps(confirmed, message.ops);
    revision = Math.max(revision, message.revision);
    if (message.origin === clientId) {
      // Notre propre envoi : il n'est plus « en route ».
      const key = JSON.stringify(message.ops);
      const index = pending.findIndex((batch) => batch.key === key);
      if (index >= 0) pending.splice(index, 1);
    }
    recompute();
  });

  // L'arbre change (renommage, statut, compte des items) : l'en-tête suit.
  watch(
    () => store.nodes.find((entry) => entry.id === nodeId.value),
    (fresh) => {
      if (fresh) node.value = fresh;
    },
  );

  watch(
    nodeId,
    () => {
      pending = [];
      confirmed = null;
      revision = 0;
      recompute();
      void load();
    },
    { immediate: true },
  );

  onBeforeUnmount(() => {
    stop();
    window.clearTimeout(reloadTimer);
    generation += 1;
  });

  return { doc, node, role, loading, failed, saving, send, reload: load };
}

export type ProcedureSession = ReturnType<typeof useProcedure>;
