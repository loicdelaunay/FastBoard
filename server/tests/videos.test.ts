import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { byteRange, isVideoName, sniffVideoMime } from '../../shared/attachments.ts';

describe('vidéos des pièces jointes', () => {
  it('reconnaît une vidéo à son nom et à ses premiers octets', () => {
    assert.ok(isVideoName('démo.MP4'));
    assert.ok(!isVideoName('rapport.pdf'));
    const mp4 = new Uint8Array([0, 0, 0, 0x20, ...'ftypisom'].map((value) => (typeof value === 'string' ? value.charCodeAt(0) : value)));
    assert.equal(sniffVideoMime(mp4), 'video/mp4');
    assert.equal(sniffVideoMime(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0])), 'video/webm');
    assert.equal(sniffVideoMime(new TextEncoder().encode('<html><script>')), null, 'un faux fichier vidéo reste un fichier à télécharger');
  });

  it('lit les plages d’octets demandées par le lecteur', () => {
    assert.equal(byteRange(undefined, 100), null);
    assert.deepEqual(byteRange('bytes=0-9', 100), { start: 0, end: 9 });
    assert.deepEqual(byteRange('bytes=90-', 100), { start: 90, end: 99 });
    assert.deepEqual(byteRange('bytes=-10', 100), { start: 90, end: 99 });
    assert.deepEqual(byteRange('bytes=50-500', 100), { start: 50, end: 99 });
    assert.equal(byteRange('bytes=200-300', 100), 'invalid');
    assert.equal(byteRange('bytes=0-1,5-6', 100), null, 'plusieurs plages : le fichier entier');
  });
});
