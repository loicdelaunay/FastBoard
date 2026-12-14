import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { describe, it } from 'node:test';
import { createSelfSignedCertificate, derInteger } from '../system/selfSigned.ts';

describe('certificat auto-signé', () => {
  it('encode les entiers DER au plus court (OpenSSL refuse les zéros de tête inutiles)', () => {
    const hex = (value: Buffer | number) => derInteger(value).toString('hex');
    assert.equal(hex(2), '020102');
    assert.equal(hex(0), '020100');
    assert.equal(hex(Buffer.from([0x00, 0x12, 0x34])), '02021234', 'zéro de tête inutile retiré');
    assert.equal(hex(Buffer.from([0x00, 0x00, 0x7f])), '02017f');
    assert.equal(hex(Buffer.from([0x00, 0x80])), '02020080', 'zéro gardé devant un octet au bit de poids fort');
    assert.equal(hex(Buffer.from([0x80, 0x01])), '0203008001', 'zéro ajouté : l’entier reste positif');
  });

  it('produit un certificat lisible, au numéro de série positif de 16 octets', () => {
    const { cert } = createSelfSignedCertificate(['localhost', '127.0.0.1']);
    const parsed = new X509Certificate(cert);
    assert.equal(parsed.serialNumber.length, 32);
    assert.ok(Number.parseInt(parsed.serialNumber.slice(0, 2), 16) >= 0x40 && Number.parseInt(parsed.serialNumber.slice(0, 2), 16) <= 0x7f);
    assert.match(parsed.subjectAltName ?? '', /DNS:localhost/);
  });
});
