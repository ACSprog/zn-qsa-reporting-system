/**
 * Evidence attachments: everything a reporter attaches is turned into a clean JPEG picture in
 * their own browser before it is sent (ISO/IEC 27001 A.8.7, protection against malware).
 *
 * - Photos (JPEG, PNG, WebP) are redrawn pixel by pixel onto a canvas: hidden data, embedded
 *   files and metadata (GPS location, camera, author) do not survive.
 * - PDFs are drawn page by page with PDF.js (scripts disabled) and only the page pictures are
 *   kept, so no PDF, with its possible scripts, attachments or exploits, is ever stored.
 * - Every result is checked to start with a real JPEG signature; the database rules check the
 *   same thing, so a file sent around the website is refused too.
 *
 * Each picture is at most 1600 px on its longest side and at most 600 KB.
 */
import { ProcessedEvidenceFile, ReportingType } from '../types';

export const MAX_FILES_PER_REPORT = 5;
export const MAX_FILE_SIZE_BYTES = 600 * 1024; // 600 KB per stored picture
export const MAX_IMAGE_DIMENSION = 1600; // 1600 px max longest side
/** Largest PDF a reporter may choose (it is converted, so it is never stored as-is) */
export const MAX_PDF_INPUT_BYTES = 15 * 1024 * 1024;
/** Where reporters send documents that are too long to attach in full */
export const QSA_EMAIL = 'qsa@zambiaairways.co.zm';

const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/jpg'];
const ACCEPTED_PDF_TYPE = 'application/pdf';

export interface ProcessEvidenceResult {
  file?: ProcessedEvidenceFile;
  error?: string;
}

/** True when base64 data starts with the JPEG signature FF D8 FF ("/9j/" in base64). */
export function isJpegBase64(base64: string): boolean {
  return base64.startsWith('/9j/');
}

/** True when the bytes start with the PDF signature "%PDF-". */
export function hasPdfSignature(bytes: Uint8Array): boolean {
  return bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
}

/**
 * Draws a picture source onto a canvas and saves it as a JPEG under 600 KB, lowering the
 * quality and then the size step by step until it fits.
 */
function encodeJpeg(
  source: CanvasImageSource,
  width: number,
  height: number,
  name: string,
  label: string
): ProcessEvidenceResult {
  let scale = 1;
  const maxDim = Math.max(width, height);
  if (maxDim > MAX_IMAGE_DIMENSION) scale = MAX_IMAGE_DIMENSION / maxDim;

  let targetWidth = Math.max(1, Math.round(width * scale));
  let targetHeight = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  let base64 = '';
  let blobSize = 0;
  let quality = 0.8;

  for (let attempt = 0; attempt < 14; attempt++) {
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { error: 'This browser could not prepare the picture (no canvas support).' };

    // White background so transparent PNG areas and PDF pages don't turn black in JPEG
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, targetWidth, targetHeight);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    blobSize = Math.floor((base64.length * 3) / 4);
    if (blobSize <= MAX_FILE_SIZE_BYTES) break;

    // First lower the quality (down to 0.45), then shrink by 15% per step
    if (quality > 0.46) quality = Math.max(0.45, quality - 0.07);
    else {
      targetWidth = Math.max(100, Math.round(targetWidth * 0.85));
      targetHeight = Math.max(100, Math.round(targetHeight * 0.85));
    }
  }

  if (blobSize > MAX_FILE_SIZE_BYTES) {
    return { error: `${label} could not be made smaller than 600 KB. Please crop it or choose a smaller one.` };
  }
  if (!isJpegBase64(base64)) {
    return { error: `${label} could not be converted to a picture by this browser.` };
  }
  return { file: { name, contentType: 'image/jpeg', size: blobSize, base64 } };
}

/**
 * Photos: decoded by the browser (orientation corrected), then redrawn as a fresh JPEG.
 * Anything that isn't a real picture fails to decode and is refused.
 */
async function processImageFile(file: File, index: number): Promise<ProcessEvidenceResult> {
  try {
    let bitmap: ImageBitmap | HTMLImageElement;
    let width = 0;
    let height = 0;

    if ('createImageBitmap' in window) {
      try {
        bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
        width = bitmap.width;
        height = bitmap.height;
      } catch {
        bitmap = await loadImageElement(file);
        width = bitmap.naturalWidth;
        height = bitmap.naturalHeight;
      }
    } else {
      bitmap = await loadImageElement(file);
      width = bitmap.naturalWidth;
      height = bitmap.naturalHeight;
    }

    if (width === 0 || height === 0) {
      return { error: `"${file.name}" is not a picture this browser can open.` };
    }

    const result = encodeJpeg(bitmap, width, height, `evidence-${index}.jpg`, `Photo "${file.name}"`);
    if ('close' in bitmap && typeof (bitmap as ImageBitmap).close === 'function') (bitmap as ImageBitmap).close();
    return result;
  } catch (err: any) {
    return { error: `"${file.name}" is not a picture this browser can open (${err?.message || 'unknown error'}).` };
  }
}

/**
 * Loads an image file using standard HTMLImageElement fallback.
 */
function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to load image file element'));
    };
    img.src = url;
  });
}

/**
 * PDFs: each page is drawn as a picture with PDF.js and only the pictures are kept.
 * PDF.js is loaded only when a PDF is chosen; it never runs code from the file, and XFA forms
 * and annotations are switched off.
 * Pages beyond the free attachment slots are left out, and the reporter is told to e-mail the
 * full document to QSA.
 */
async function processPdfFile(
  file: File,
  firstIndex: number,
  slots: number
): Promise<{ files: ProcessedEvidenceFile[]; errors: string[]; notices: string[] }> {
  const out = { files: [] as ProcessedEvidenceFile[], errors: [] as string[], notices: [] as string[] };
  if (file.size > MAX_PDF_INPUT_BYTES) {
    out.errors.push(`PDF "${file.name}" is larger than 15 MB. Please attach photos of the key pages instead, or e-mail it to ${QSA_EMAIL}.`);
    return out;
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!hasPdfSignature(bytes)) {
    out.errors.push(`"${file.name}" is not a valid PDF file.`);
    return out;
  }

  try {
    const pdfjs = await import('pdfjs-dist');
    const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

    // PDF.js 6 never evaluates code from a file; PDF scripts only run with a scripting sandbox,
    // which is not loaded here. XFA forms and annotations are switched off.
    const task = pdfjs.getDocument({ data: bytes, enableXfa: false, disableAutoFetch: true, stopAtErrors: false });
    const doc = await task.promise;

    const pages = Math.min(doc.numPages, slots);
    for (let p = 1; p <= pages; p++) {
      const page = await doc.getPage(p);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(3, MAX_IMAGE_DIMENSION / Math.max(base.width, base.height));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no canvas support');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport, annotationMode: pdfjs.AnnotationMode.DISABLE } as any).promise;
      page.cleanup();

      const res = encodeJpeg(canvas, canvas.width, canvas.height, `evidence-${firstIndex + p - 1}.jpg`, `Page ${p} of "${file.name}"`);
      if (res.error) out.errors.push(res.error);
      else if (res.file) out.files.push(res.file);
    }

    if (doc.numPages > pages) {
      out.notices.push(
        `"${file.name}" has ${doc.numPages} pages; only the first ${pages} could be attached. ` +
          `Please e-mail the full document to ${QSA_EMAIL} and quote your case number.`
      );
    }
    await task.destroy();
  } catch (err: any) {
    out.errors.push(
      err?.name === 'PasswordException'
        ? `"${file.name}" is password-protected. Please remove the password or attach photos of the pages.`
        : `"${file.name}" could not be read as a PDF (${err?.message || 'unknown error'}).`
    );
  }
  return out;
}

/**
 * Master client-side evidence validator and processor.
 */
export async function processEvidenceFiles(
  incomingFiles: File[],
  currentEvidenceCount: number,
  _reporting: ReportingType
): Promise<{ processed: ProcessedEvidenceFile[]; errors: string[]; notices: string[] }> {
  const processed: ProcessedEvidenceFile[] = [];
  const errors: string[] = [];
  const notices: string[] = [];

  for (const file of incomingFiles) {
    const slots = MAX_FILES_PER_REPORT - currentEvidenceCount - processed.length;
    if (slots <= 0) {
      errors.push(`"${file.name}" was not added: the maximum is ${MAX_FILES_PER_REPORT} pictures per report.`);
      continue;
    }
    const index = currentEvidenceCount + processed.length + 1;
    const mime = (file.type || '').toLowerCase();
    const name = file.name.toLowerCase();

    if (mime === ACCEPTED_PDF_TYPE || name.endsWith('.pdf')) {
      const res = await processPdfFile(file, index, slots);
      processed.push(...res.files);
      errors.push(...res.errors);
      notices.push(...res.notices);
    } else if (ACCEPTED_IMAGE_TYPES.includes(mime) || /\.(jpe?g|png|webp)$/i.test(name)) {
      const res = await processImageFile(file, index);
      if (res.error) errors.push(res.error);
      else if (res.file) processed.push(res.file);
    } else {
      errors.push(`"${file.name}" can't be attached. Accepted: photos (JPEG, PNG, WebP) and PDF documents.`);
    }
  }

  return { processed, errors, notices };
}

/**
 * Re-indexes evidence items to guarantee sequential neutral names (evidence-1.jpg, evidence-2.pdf, etc.)
 */
export function reindexEvidenceFiles(files: ProcessedEvidenceFile[]): ProcessedEvidenceFile[] {
  return files.map((f, idx) => {
    const ext = f.contentType === 'application/pdf' ? 'pdf' : 'jpg'; // PDFs exist only in older test reports
    return {
      ...f,
      name: `evidence-${idx + 1}.${ext}`
    };
  });
}

/**
 * Utility to convert raw base64 string back to a downloadable Blob
 */
export function base64ToBlob(base64: string, contentType: string): Blob {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return new Blob([bytes], { type: contentType });
}

/**
 * Triggers a client-side file download from base64
 */
export function triggerFileDownload(base64: string, contentType: string, fileName: string) {
  const blob = base64ToBlob(base64, contentType);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
