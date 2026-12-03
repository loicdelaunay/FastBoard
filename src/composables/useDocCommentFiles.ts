import { computed, ref, type Ref } from 'vue';
import { docBaseName, docFileKind, docParent, type DocNodeDTO } from '@shared/docs';
import { api } from '@/api';
import type { MarkdownImageSupport } from '@/components/common/markdownImages';
import { t } from '@/i18n';
import { notify, notifyError } from '@/utils/notify';
import { docImageUrl } from '@/utils/replaceImage';

/**
 * Fichiers des commentaires d'une note : comme dans la note, une image est rangée dans son dossier d'images et s'affiche,
 * un autre fichier dans son dossier de pièces jointes et se cite (`@[nom](doc:12)`, qui l'ouvre). Le repère « Envoi… »
 * de l'éditeur est remplacé dans `draft` une fois le fichier envoyé. Réservé à qui peut écrire dans l'espace.
 */
export function useDocCommentFiles(note: () => DocNodeDTO | undefined, nodes: () => readonly DocNodeDTO[], draft: Ref<string>, enabled: () => boolean) {
  const pending = ref(0);
  const label = (name: string) => name.replace(/[[\]\\]/g, '');

  function settle(token: string, markdown: string): void {
    draft.value = markdown ? draft.value.replace(token, markdown) : draft.value.replace(`${token}\n`, '').replace(token, '');
    pending.value -= 1;
  }

  const files = computed<MarkdownImageSupport | undefined>(() =>
    enabled() && note()
      ? {
          emptyText: t('Aucune image dans cet espace : importez-en une.'),
          choices: () =>
            nodes()
              .filter((node) => node.kind === 'image')
              .map((node) => ({ key: String(node.id), name: docBaseName(node.path), thumb: docImageUrl(node), markdown: `![${label(docBaseName(node.path))}](${docImageUrl(node)})` })),
          upload: (file, token) => {
            const current = note();
            pending.value += 1;
            const kind = docFileKind(file.name);
            if (!current || (kind !== 'image' && kind !== 'file')) {
              settle(token, '');
              notify('warn', t('Format non pris en charge'), file.name);
              return;
            }
            const folder = docParent(current.path);
            const sent = kind === 'image' ? api.docUploadImage(current.spaceId, folder, file) : api.docUploadAttachment(current.spaceId, folder, file);
            sent
              .then(({ node }) => settle(token, kind === 'image' ? `![${label(docBaseName(node.path))}](${docImageUrl(node)})` : `@[${label(docBaseName(node.path))}](doc:${node.id})`))
              .catch((error) => {
                settle(token, '');
                notifyError(error, t('Envoi impossible'));
              });
          },
        }
      : undefined,
  );

  return { files, pending };
}
