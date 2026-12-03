import { ref } from 'vue';
import type { BoardNodeDTO } from '@shared/boards';

/**
 * Tableau blanc en cours de glisser-déposer, partagé entre l'arbre de l'espace et les cartes de son aperçu : une carte
 * se dépose sur un dossier de l'arbre comme une ligne de l'arbre.
 */
export const draggedBoard = ref<BoardNodeDTO | null>(null);

/** Début d'un glisser : le navigateur exige une donnée pour certains (Firefox) ; l'identifiant suffit. */
export function startBoardDrag(event: DragEvent, node: BoardNodeDTO): void {
  draggedBoard.value = node;
  event.dataTransfer?.setData('application/x-fastboard-board', String(node.id));
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
}

export function endBoardDrag(): void {
  draggedBoard.value = null;
}
