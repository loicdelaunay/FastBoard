/**
 * Réactions emoji sur un ticket, une note de la documentation, un tableau blanc ou un commentaire : chacun ajoute ou retire les siennes
 * d'un clic ; tout le monde voit le compte et qui a réagi, en temps réel.
 */

/** `comment` : commentaire d'un ticket ; `docComment` : commentaire d'une note ; `test` : procédure de test ; `testComment` : son commentaire. */
export const REACTION_TARGETS = ['ticket', 'doc', 'board', 'comment', 'docComment', 'test', 'testComment'] as const;
export type ReactionTarget = (typeof REACTION_TARGETS)[number];

/** Une réaction et les personnes qui l'ont donnée (dans l'ordre où elles l'ont donnée). */
export interface ReactionDTO {
  emoji: string;
  userIds: number[];
}

export const REACTION_LIMITS = {
  /** Emoji différents sur un même élément. */
  perTarget: 20,
  /** Longueur d'un emoji (séquences avec modificateurs et liaisons comprises). */
  maxLength: 32,
} as const;

/** Les réactions proposées d'un clic. */
export const QUICK_REACTIONS = ['👍', '❤️', '🎉', '😄', '🙏', '👀', '🚀', '✅'] as const;

/** Choix plus large du sélecteur. */
export const MORE_REACTIONS = [
  '👎', '😂', '😍', '🤔', '😮', '😢', '😡', '🔥', '💯', '⭐', '💡', '⚠️', '❌', '✨', '👏', '🙌', '💪', '🤝', '🎯', '📌',
  '🐛', '🛠️', '📝', '⏳', '🔒', '🧪', '📈', '🏁', '☕', '🍕',
] as const;

const EMOJI =
  /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3)(?:\uFE0F|\p{Emoji_Modifier}|[\u{E0020}-\u{E007F}])*(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})*)*$/u;

/** Un emoji seul (avec ses modificateurs : couleur de peau, liaisons, drapeaux) ; rien d'autre ne fait une réaction. */
export function isReactionEmoji(value: string): boolean {
  return value.length > 0 && value.length <= REACTION_LIMITS.maxLength && EMOJI.test(value);
}
