import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import express, { type Router } from 'express';
import { byteRange, isInlineImage, sniffVideoMime } from '../../shared/attachments.ts';
import { FILE_NAME_HEADER } from '../../shared/constants.ts';
import type { AppContext } from '../context.ts';
import { HttpError, notFound } from '../http/errors.ts';
import { actorOf, csrfGuard, currentUser, requireAuth } from '../http/middleware.ts';
import { attachmentLinkSchema, uploadQuerySchema } from '../http/schemas.ts';
import { idParam, parse } from '../http/validate.ts';
import { requireProject } from '../services/access.ts';
import { addAttachmentLink, attachmentFile, contentDisposition, deleteAttachment, listAttachments, openLocalPath, replaceAttachmentImage, requireAttachment, storeAttachment } from '../services/attachments.ts';
import { requireTicket } from '../services/tickets.ts';

/**
 * Envoi d'un fichier : le corps de la requête EST le fichier (octets bruts). Cette route est montée avant l'analyse JSON
 * pour que n'importe quel type de contenu (y compris `application/json`) soit accepté tel quel.
 */
export function attachmentUploadRouter(ctx: AppContext): Router {
  const router = express.Router();

  router.post('/tickets/:id/attachments', csrfGuard(ctx), requireAuth(ctx), async (req, res) => {
    const ticketId = idParam(req.params.id);
    const ticket = requireTicket(ctx.db, ticketId);
    requireProject(ctx, currentUser(res), ticket.project_id, 'attachment.create');

    const contentType = req.get('content-type');
    if (contentType?.toLowerCase().startsWith('multipart/')) {
      throw new HttpError(
        415,
        "Envoyez le fichier en corps brut (curl --data-binary @fichier), pas en multipart/form-data.",
        'unsupported_media_type',
      );
    }
    const query = parse(uploadQuerySchema, req.query);
    const header = req.get(FILE_NAME_HEADER);
    let name = query.name ?? 'fichier';
    if (header) {
      try {
        name = decodeURIComponent(header);
      } catch {
        name = header;
      }
    }
    const length = Number(req.get('content-length'));
    const attachment = await storeAttachment(ctx, actorOf(req, res), ticket, {
      stream: req,
      name,
      declaredMime: contentType,
      contentLength: Number.isFinite(length) && req.get('content-length') ? length : null,
    });
    res.status(201).json({ attachment });
  });

  // Remplace l'image d'une pièce jointe, sur place (corps brut, comme un envoi).
  router.put('/attachments/:id/file', csrfGuard(ctx), requireAuth(ctx), async (req, res) => {
    const row = requireAttachment(ctx.db, idParam(req.params.id));
    const ticket = requireTicket(ctx.db, row.ticket_id);
    const access = requireProject(ctx, currentUser(res), ticket.project_id, 'attachment.create');
    if (access.project.archived === 1) throw new HttpError(409, 'Ce projet est archivé : il est en lecture seule.', 'conflict');
    if (req.get('content-type')?.toLowerCase().startsWith('multipart/')) {
      throw new HttpError(415, "Envoyez le fichier en corps brut (curl --data-binary @fichier), pas en multipart/form-data.", 'unsupported_media_type');
    }
    const header = req.get(FILE_NAME_HEADER);
    let name = row.name;
    if (header) {
      try {
        name = decodeURIComponent(header);
      } catch {
        name = header;
      }
    }
    const length = Number(req.get('content-length'));
    const attachment = await replaceAttachmentImage(ctx, actorOf(req, res), ticket, row, access.permissions.has('attachment.moderate'), {
      stream: req,
      name,
      declaredMime: req.get('content-type'),
      contentLength: Number.isFinite(length) && req.get('content-length') ? length : null,
    });
    res.json({ attachment });
  });

  return router;
}

/** Liste, téléchargement et suppression des pièces jointes (authentification déjà exigée). */
export function attachmentsRouter(ctx: AppContext): Router {
  const router = express.Router();

  router.get('/tickets/:id/attachments', (req, res) => {
    const ticket = requireTicket(ctx.db, idParam(req.params.id));
    requireProject(ctx, currentUser(res), ticket.project_id);
    res.json({ attachments: listAttachments(ctx.db, ticket.id) });
  });

  router.post('/tickets/:id/attachment-links', (req, res) => {
    const ticket = requireTicket(ctx.db, idParam(req.params.id));
    requireProject(ctx, currentUser(res), ticket.project_id, 'attachment.create');
    res.status(201).json({ attachment: addAttachmentLink(ctx, actorOf(req, res), ticket, parse(attachmentLinkSchema, req.body)) });
  });

  /** Ouvre un lien « chemin » sur la machine du serveur : seulement si la requête vient de cette machine (localhost). */
  router.post('/attachments/:id/open', async (req, res) => {
    const row = requireAttachment(ctx.db, idParam(req.params.id));
    const ticket = requireTicket(ctx.db, row.ticket_id);
    requireProject(ctx, currentUser(res), ticket.project_id);
    if (row.kind !== 'path' || !row.url) {
      throw new HttpError(400, "Cette pièce jointe n'est pas un chemin de fichier.", 'bad_request');
    }
    const remote = req.socket.remoteAddress ?? '';
    if (currentUser(res).token || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote)) {
      throw new HttpError(409, "FastBoard ne tourne pas sur votre poste : ouvrez le chemin vous-même.", 'not_local');
    }
    res.json({ ok: true, ...(await openLocalPath(row.url)) });
  });

  router.get('/attachments/:id/download', async (req, res) => {
    const row = requireAttachment(ctx.db, idParam(req.params.id));
    const ticket = requireTicket(ctx.db, row.ticket_id);
    requireProject(ctx, currentUser(res), ticket.project_id);
    if (row.kind !== 'file') {
      throw notFound("Cette pièce jointe est un lien : il n'y a pas de fichier à télécharger.");
    }

    const file = attachmentFile(ctx, row);
    if (!fs.existsSync(file)) {
      throw notFound('Le fichier est introuvable sur le serveur.');
    }
    // Seules les images raster vérifiées s'affichent dans la page ; tout le reste est téléchargé, isolé du site. Une vraie
    // vidéo (reconnue à ses premiers octets) garde son type, pour le lecteur des descriptions et commentaires.
    const inline = req.query.inline === '1' && isInlineImage(row.mime);
    const size = fs.statSync(file).size;
    const head = Buffer.alloc(16);
    const handle = fs.openSync(file, 'r');
    try {
      fs.readSync(handle, head, 0, 16, 0);
    } finally {
      fs.closeSync(handle);
    }
    const video = sniffVideoMime(head);
    // Une plage d'octets (lecteur vidéo qui avance dans le fichier) : réponse partielle.
    const range = byteRange(req.headers.range, size);
    if (range === 'invalid') {
      res.status(416).setHeader('Content-Range', `bytes */${size}`);
      res.end();
      return;
    }
    res.setHeader('Content-Type', video ?? row.mime);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Disposition', contentDisposition(row.name, inline));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Cache-Control', 'private, max-age=3600');
    if (range) {
      res.status(206);
      res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
      res.setHeader('Content-Length', String(range.end - range.start + 1));
    } else res.setHeader('Content-Length', String(size));
    try {
      await pipeline(fs.createReadStream(file, range ? { start: range.start, end: range.end } : {}), res);
    } catch {
      // Le client a interrompu le téléchargement : rien à faire.
    }
  });

  router.delete('/attachments/:id', (req, res) => {
    const row = requireAttachment(ctx.db, idParam(req.params.id));
    const ticket = requireTicket(ctx.db, row.ticket_id);
    const access = requireProject(ctx, currentUser(res), ticket.project_id);
    if (access.project.archived === 1) {
      throw new HttpError(409, 'Ce projet est archivé : il est en lecture seule.', 'conflict');
    }
    deleteAttachment(ctx, actorOf(req, res), ticket, row, access.permissions.has('attachment.moderate'));
    res.json({ ok: true });
  });

  return router;
}
