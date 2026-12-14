import { docTitle, type DocNodeDTO } from '@shared/docs';
import type { UserSummaryDTO } from '@shared/types';
import { api } from '@/api';
import { highlightCodeBlocks } from '@/utils/codeHighlight';
import { docResolver, finishDocHtml, hydrateEmbeds, prepareDocText, type DocRenderContext } from '@/utils/docRender';
import { downloadBlob } from '@/utils/files';
import { documentPdf, pdfFileName } from '@/utils/documentPdf';
import { renderMarkdown, renderMermaid } from '@/utils/markdown';

/**
 * Note de la documentation en PDF : le même rendu qu'en lecture (titres, tableaux, code coloré, diagrammes, images,
 * notes intégrées, tableaux blancs cités en image), en thème clair.
 */
export async function exportNotePdf(node: DocNodeDTO, options: { text: string; nodes: readonly DocNodeDTO[]; users: readonly UserSummaryDTO[]; obsidian: boolean; spaceName: string }): Promise<void> {
  const context: DocRenderContext = { nodes: options.nodes, notePath: node.path, users: options.users, obsidian: options.obsidian, text: options.text };
  const html = finishDocHtml(renderMarkdown(prepareDocText(options.text, options.obsidian), docResolver(options.users), { obsidian: options.obsidian, boardPreviews: true }), context);
  const title = docTitle(node.path);
  const blob = await documentPdf({
    title,
    subtitle: `${options.spaceName} · ${node.path}`,
    html,
    bodyClass: 'markdown',
    prepare: async (root) => {
      await hydrateEmbeds(root, context, (nodeId) => api.docNode(nodeId).then((result) => result.content ?? ''));
      await renderMermaid(root, false);
      await highlightCodeBlocks(root);
    },
  });
  downloadBlob(blob, pdfFileName(title));
}
