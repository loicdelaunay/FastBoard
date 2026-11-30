import { computed, ref, type Ref } from 'vue';
import { attachmentMarkdown } from '@shared/attachmentMarkdown';
import type { MarkdownImageSupport } from '@/components/common/markdownImages';
import { t } from '@/i18n';
import { useProjectStore } from '@/stores/project';
import { attachmentUrl, isImageAttachment } from '@/utils/files';
import { notifyError } from '@/utils/notify';

/**
 * Images d'un texte Markdown d'un ticket (description, commentaires) : une image collée, glissée ou choisie est jointe
 * au ticket, et son repère « Envoi… » est remplacé dans `draft` par son Markdown une fois envoyée. `settled` est appelé
 * après chaque envoi terminé (pour enregistrer un texte qu'on a quitté entre-temps).
 */
export function useTicketImages(ticketId: () => number, draft: Ref<string>, settled?: () => void) {
  const project = useProjectStore();
  /** Envois en cours : le texte ne s'enregistre (ou ne s'envoie) qu'une fois les repères remplacés. */
  const pending = ref(0);
  const canAttach = computed(() => project.can('attachment.create') && !project.archived && project.fieldOn('attachments'));

  function settle(token: string, markdown: string): void {
    draft.value = markdown ? draft.value.replace(token, markdown) : draft.value.replace(`${token}\n`, '').replace(token, '');
    pending.value -= 1;
    settled?.();
  }

  const images = computed<MarkdownImageSupport | undefined>(() =>
    canAttach.value
      ? {
          emptyText: t('Aucune image jointe à ce ticket : importez-en une.'),
          choices: () =>
            (project.attachments[ticketId()] ?? [])
              .filter((attachment) => attachment.kind === 'file' && isImageAttachment(attachment))
              .map((attachment) => ({ key: String(attachment.id), name: attachment.name, thumb: attachmentUrl(attachment, true), markdown: attachmentMarkdown(attachment, true) })),
          upload: (file, token) => {
            pending.value += 1;
            project
              .addAttachment(ticketId(), file)
              .then((attachment) => settle(token, attachmentMarkdown(attachment, attachment.kind === 'file' && isImageAttachment(attachment))))
              .catch((error) => {
                settle(token, '');
                notifyError(error, t('Envoi impossible'));
              });
          },
        }
      : undefined,
  );

  return { images, pending };
}
