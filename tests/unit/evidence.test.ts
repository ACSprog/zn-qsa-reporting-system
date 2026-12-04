import { describe, expect, it } from 'vitest';
import { hasPdfSignature, isJpegBase64, reindexEvidenceFiles } from '../../src/lib/evidence';

describe('file signature checks (malware protection)', () => {
  it('recognises JPEG data only by its real signature', () => {
    expect(isJpegBase64(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString('base64'))).toBe(true);
    expect(isJpegBase64(Buffer.from('MZ\x90\x00 exe').toString('base64'))).toBe(false);
    expect(isJpegBase64(Buffer.from('%PDF-1.7').toString('base64'))).toBe(false);
  });

  it('recognises PDFs by the %PDF- header, not the file name', () => {
    expect(hasPdfSignature(new TextEncoder().encode('%PDF-1.7\n...'))).toBe(true);
    expect(hasPdfSignature(new TextEncoder().encode('MZ this is an exe'))).toBe(false);
    expect(hasPdfSignature(new Uint8Array([0x25]))).toBe(false);
  });

  it('gives attachments neutral sequential names', () => {
    const files = reindexEvidenceFiles([
      { name: 'my-name-photo.jpg', contentType: 'image/jpeg', size: 1, base64: '/9j/' },
      { name: 'x.jpg', contentType: 'image/jpeg', size: 1, base64: '/9j/' }
    ]);
    expect(files.map((f) => f.name)).toEqual(['evidence-1.jpg', 'evidence-2.jpg']);
  });
});
