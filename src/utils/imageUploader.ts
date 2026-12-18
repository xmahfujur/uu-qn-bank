import { formatImageUrl } from './imageUrl';

export const MAX_RAW_IMAGE_SIZE_BYTES = 25 * 1024 * 1024; // 25MB raw file limit before compression
export const UPLOAD_CONCURRENCY_LIMIT =
  typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ? 2 : 4;
const UPLOAD_TIMEOUT_MS = 60000;
const RETRY_BACKOFF_DELAYS_MS = [1000, 2000, 4000]; // 1s, 2s, 4s exponential backoff

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/heic',
  'image/heif',
  'image/tiff'
]);

const ALLOWED_IMAGE_EXTENSIONS_RE = /\.(jpe?g|png|webp|gif|bmp|heic|heif|jfif|tiff?)$/i;

export interface FileValidationResult {
  valid: boolean;
  error?: string;
}

/**
 * Validates that a selected file is a supported image and within size limits.
 */
export function validateImageFile(file: File): FileValidationResult {
  if (!file) {
    return { valid: false, error: 'Missing file reference.' };
  }

  const hasValidMime =
    file.type && (ALLOWED_IMAGE_MIME_TYPES.has(file.type.toLowerCase()) || file.type.startsWith('image/'));
  const hasValidExt = ALLOWED_IMAGE_EXTENSIONS_RE.test(file.name || '');

  if (!hasValidMime && !hasValidExt) {
    return {
      valid: false,
      error: `"${file.name}" is not a supported image. Please select JPG, PNG, WEBP, GIF, or HEIC files only.`
    };
  }

  if (file.size <= 0) {
    return {
      valid: false,
      error: `"${file.name}" is empty (0 bytes) and cannot be uploaded.`
    };
  }

  if (file.size > MAX_RAW_IMAGE_SIZE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      error: `"${file.name}" (${sizeMb} MB) exceeds the 25 MB limit per page.`
    };
  }

  return { valid: true };
}

/**
 * Generates a unique, URL-safe alphanumeric file name preserving order metadata.
 */
export function generateUniquePaperFileName(originalName?: string, pageIndex?: number): string {
  const timestamp = Date.now();
  const randomEntropy = Math.random().toString(36).substring(2, 9);

  let baseName = 'page';
  let ext = 'jpg';

  if (originalName && typeof originalName === 'string') {
    const lastDotIndex = originalName.lastIndexOf('.');
    if (lastDotIndex > 0) {
      baseName = originalName.substring(0, lastDotIndex);
      ext = originalName.substring(lastDotIndex + 1).toLowerCase();
    } else {
      baseName = originalName;
    }
  }

  const sanitized = baseName
    .replace(/[^a-zA-Z0-9]/g, '_')
    .replace(/_+/g, '_')
    .substring(0, 24)
    .replace(/^_+|_+$/g, '');
  const cleanExt = ext && ext.length <= 5 && /^[a-zA-Z0-9]+$/.test(ext) ? ext : 'jpg';
  const pageTag = typeof pageIndex === 'number' ? `_p${pageIndex}` : '';
  const meaningfulPart = sanitized ? `_${sanitized}` : '';

  return `uu_paper_${timestamp}_${randomEntropy}${pageTag}${meaningfulPart}.${cleanExt}`;
}

/**
 * Recreates a File object from a dataUrl or blobUrl (for retries if needed).
 */
export async function createFileFromDataUrl(dataUrl: string, fileName?: string): Promise<File> {
  const safeName = fileName || generateUniquePaperFileName('recovered_page.jpg');
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    return new File([blob], safeName, { type: blob.type || 'image/jpeg' });
  } catch (err) {
    if (dataUrl.startsWith('data:')) {
      const parts = dataUrl.split(',');
      const mime = parts[0].match(/:(.*?);/)?.[1] || 'image/jpeg';
      const bstr = atob(parts[1]);
      let n = bstr.length;
      const u8arr = new Uint8Array(n);
      while (n--) {
        u8arr[n] = bstr.charCodeAt(n);
      }
      return new File([u8arr], safeName, { type: mime });
    }
    throw err;
  }
}

// Wrapping a picker File in another Blob can still depend on a temporary
// Android content URI. Copy the bytes before building previews and requests.
async function readImageBytes(file: File): Promise<ArrayBuffer> {
  try {
    const bytes = await file.arrayBuffer();
    if (bytes.byteLength === file.size) return bytes;
  } catch { /* Some Android photo providers only support FileReader. */ }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const fail = () => reject(new Error('Cannot read this photo. Download it to the device and select it again.'));
    reader.onerror = reader.onabort = fail;
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer && reader.result.byteLength === file.size) resolve(reader.result);
      else fail();
    };
    reader.readAsArrayBuffer(file);
  });
}

const preparedFiles = new WeakSet<File>();
const browserEncoded = new WeakSet<File>();
// Decode one original at a time. Network transfers can still run concurrently.
let preparing = Promise.resolve();

export function optimizeImageFile(file: File, maxWidth = 1600, quality = 0.8): Promise<File> {
  if (preparedFiles.has(file)) return Promise.resolve(file);
  const task = preparing.then(async () => {
    const bytes = await readImageBytes(file);
    const name = generateUniquePaperFileName(file.name);
    const source = new File([bytes], name, { type: file.type || 'image/jpeg' });
    let jpeg: Blob | null = null;
    try {
      jpeg = await renderJpeg(source, maxWidth, quality);
    } catch {
      // Preserve a supported original if the device cannot decode it (e.g. HEIC).
    }
    if (!jpeg && source.size > 4 * 1024 * 1024) {
      throw new Error('Could not resize this photo. Convert it to JPG or select an image under 4 MB.');
    }
    const prepared = jpeg
      ? new File([jpeg], name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' })
      : source;
    if (jpeg?.type === 'image/jpeg') browserEncoded.add(prepared);
    preparedFiles.add(prepared);
    return prepared;
  });
  preparing = task.then(() => {}, () => {});
  return task;
}

async function renderJpeg(file: File, maxWidth: number, quality: number): Promise<Blob | null> {
  const img = new Image();
  const canvas = document.createElement('canvas');
  const url = URL.createObjectURL(file);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const work = async () => {
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Unsupported photo'));
        img.src = url;
      });
      const scale = Math.min(1, maxWidth / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      let blob: Blob | null = null;
      for (const q of [quality, quality * 0.85, quality * 0.7, quality * 0.55]) {
        blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', q));
        if (blob?.size && blob.size <= 680 * 1024) break;
      }
      return blob?.size ? blob : null;
    };
    return await Promise.race([work(), new Promise<null>(resolve => {
      timer = setTimeout(() => resolve(null), 20000);
    })]);
  } finally {
    clearTimeout(timer);
    img.onload = img.onerror = null;
    img.removeAttribute('src');
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0;
  }
}

export interface ImgBBUploadResult {
  url: string;
  deleteUrl?: string;
  id?: string;
}

class RetryableUploadError extends Error {
  constructor(message: string, readonly retryAfterMs = 0) {
    super(message);
    this.name = 'RetryableUploadError';
  }
}

class FatalUploadError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'FatalUploadError';
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function postFileOnceToApi(
  compressedFile: File,
  safeName: string
): Promise<ImgBBUploadResult> {
  const formData = new FormData();
  formData.append('image', compressedFile, compressedFile.name || `${safeName}.jpg`);
  formData.append('name', safeName);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);

  try {
    const response = await fetch('/api/upload', {
      method: 'POST',
      signal: controller.signal,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json'
      },
      body: formData
    });

    const rawText = await response.text().catch(() => '');
    let data: any = null;
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = null;
      }
    }

    const resolvedUrl = data?.data?.url || data?.url || data?.data?.display_url;
    if (response.ok && resolvedUrl && data?.success !== false) {
      return {
        url: formatImageUrl(resolvedUrl),
        deleteUrl: data?.data?.deleteUrl || data?.deleteUrl,
        id: data?.data?.id || safeName
      };
    }

    const looksLikeHtml =
      typeof rawText === 'string' &&
      (rawText.trimStart().startsWith('<!') || rawText.trimStart().toLowerCase().startsWith('<html'));

    const reason = typeof data?.error === 'string' ? data.error : data?.error?.message;
    if (response.status === 413) {
      throw new FatalUploadError(reason || 'This photo is too large. Select a smaller JPG.', 413);
    }
    const errorMessage =
      reason ||
      (looksLikeHtml
        ? `Upload endpoint returned HTML instead of JSON (HTTP ${response.status}). Run the app with its upload API enabled.`
        : `Upload failed with status ${response.status}`);

    // Only retry temporary server failures or rate limits.
    if (
      data?.retryable !== false &&
      (response.status === 408 || response.status === 429 || (response.status >= 500 && response.status < 600))
    ) {
      const retryAfterMs = Number(data?.retryAfterMs) || 0;
      if (retryAfterMs > 30000) {
        throw new FatalUploadError(`ImgBB is busy. Retry in ${Math.ceil(retryAfterMs / 1000)} seconds.`);
      }
      throw new RetryableUploadError(errorMessage, retryAfterMs);
    }

    throw new FatalUploadError(errorMessage, response.status);
  } catch (err: any) {
    if (err instanceof RetryableUploadError || err instanceof FatalUploadError) {
      throw err;
    }
    if (err?.name === 'AbortError') {
      throw new RetryableUploadError('Upload timed out after 60 seconds. Check your connection and retry.');
    }
    // Network errors (fetch rejection / offline / reset) are retryable
    throw new RetryableUploadError(err?.message || 'Network error during upload');
  } finally {
    clearTimeout(timeoutId);
  }
}

// Only question pages may use the existing paper_images backup. Never save
// undecodable originals, credentials errors or oversized documents there.
export async function uploadQuestionPage(
  file: File,
  onProgress?: (status: { attempt: number; maxAttempts: number }) => void,
  onPrepared?: (prepared: File) => void
): Promise<ImgBBUploadResult> {
  let prepared: File | undefined;
  try {
    return await uploadSingleImageToImgBBWithDetails(file, onProgress, image => {
      prepared = image;
      onPrepared?.(image);
    });
  } catch (error) {
    const eligible = error instanceof RetryableUploadError ||
      (error instanceof FatalUploadError && [400, 413].includes(error.status ?? 0));
    if (!eligible || !prepared || !browserEncoded.has(prepared) || prepared.size > 680 * 1024) throw error;
    const { saveBackupPage } = await import('./saveBackupPage');
    try {
      return await saveBackupPage(prepared);
    } catch {
      throw new Error('Could not save this page to ImgBB or backup storage. Check your connection and retry.');
    }
  }
}

// Browse, camera and retry batches can overlap. Share the same slots
// across batches so a new selection cannot start unlimited compression jobs.
let available = UPLOAD_CONCURRENCY_LIMIT;
const waiting: (() => void)[] = [];

export async function uploadSingleImageToImgBBWithDetails(
  file: File,
  onProgress?: (status: { attempt: number; maxAttempts: number }) => void,
  onPrepared?: (prepared: File) => void
): Promise<ImgBBUploadResult> {
  if (available > 0) available--;
  else await new Promise<void>(resolve => waiting.push(resolve));
  try {
    return await uploadWithRetries(file, onProgress, onPrepared);
  } finally {
    const next = waiting.shift();
    if (next) next();
    else available++;
  }
}

async function uploadWithRetries(
  file: File,
  onProgress?: (status: { attempt: number; maxAttempts: number }) => void,
  onPrepared?: (prepared: File) => void
): Promise<ImgBBUploadResult> {
  const validation = validateImageFile(file);
  if (!validation.valid) {
    throw new Error(validation.error || 'Invalid image file.');
  }

  const compressedFile = await optimizeImageFile(file, 1600, 0.8);
  onPrepared?.(compressedFile);
  const safeName = compressedFile.name
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_') || `uu_paper_${Date.now()}`;

  const maxAttempts = 1 + RETRY_BACKOFF_DELAYS_MS.length; // initial + 3 retries (1s, 2s, 4s)
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    onProgress?.({ attempt, maxAttempts });
    try {
      return await postFileOnceToApi(compressedFile, safeName);
    } catch (err: any) {
      lastError = err instanceof Error ? err : new Error('Upload failed');
      if (err instanceof FatalUploadError) {
        throw lastError;
      }
      if (attempt <= RETRY_BACKOFF_DELAYS_MS.length) {
        const waitMs = Math.max(RETRY_BACKOFF_DELAYS_MS[attempt - 1], err.retryAfterMs || 0);
        await delay(waitMs);
      }
    }
  }

  throw lastError || new Error(`Failed to upload "${file.name}" after ${maxAttempts} attempts.`);
}

/**
 * Runs async upload workers with a strict concurrency limit
 * while preserving the exact input item index order in results.
 */
export async function runWithConcurrency<T, R>(
  items: T[],
  worker: (item: T, originalIndex: number) => Promise<R>,
  concurrency = UPLOAD_CONCURRENCY_LIMIT
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (true) {
      const currentIndex = nextIndex++;
      if (currentIndex >= items.length) return;
      try {
        const value = await worker(items[currentIndex], currentIndex);
        results[currentIndex] = { status: 'fulfilled', value };
      } catch (reason) {
        results[currentIndex] = { status: 'rejected', reason };
      }
    }
  }

  const workerCount = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

// Keep an empty deletion link for pages stored without one. Filtering the
// arrays separately would associate later deletion links with the wrong page.
export function uploadedPageLinks(pages: { uploadedUrl?: string; deleteUrl?: string }[]) {
  const imageUrls: string[] = [];
  const deleteUrls: string[] = [];
  for (const page of pages) {
    const url = page.uploadedUrl?.trim();
    if (!url || url.startsWith('blob:') || url.startsWith('data:')) continue;
    imageUrls.push(formatImageUrl(url));
    deleteUrls.push(page.deleteUrl || '');
  }
  return { imageUrls, deleteUrls };
}

/**
 * Uploads a single file and returns the formatted URL.
 */
export async function uploadSingleImageToImgBB(file: File): Promise<string> {
  const res = await uploadSingleImageToImgBBWithDetails(file);
  return res.url;
}

// Re-encode a profile picture before preview/upload. Never send original metadata
// or pass through an undecodable file as we allow for some paper scans.
export async function prepareProfilePhoto(file: File): Promise<File> {
  if (!/^image\/(jpe?g|png|webp|heic|heif)$/i.test(file.type) || !file.size) {
    throw new Error('Select a JPG, PNG, WebP or HEIC photo.');
  }
  if (file.size > MAX_RAW_IMAGE_SIZE_BYTES) throw new Error('Choose a photo under 25 MB.');
  const prepared = await optimizeImageFile(file, 512, 0.88);
  if (!browserEncoded.has(prepared)) throw new Error('Cannot read this photo. Try a JPG or PNG.');
  const photo = new File([prepared], `avatar_${crypto.randomUUID()}.jpg`, { type: 'image/jpeg' });
  preparedFiles.add(photo);
  return photo;
}

/**
 * Automatically deletes images from ImgBB using their delete_urls or image URLs.
 */
export async function deleteImagesFromImgBB(
  deleteUrls: string[] = [],
  imageUrls: string[] = []
): Promise<{ success: boolean; deletedCount: number; details?: any }> {
  try {
    const cleanDeleteUrls = (deleteUrls || []).filter((u) => typeof u === 'string' && u.trim() !== '');
    const cleanImageUrls = (imageUrls || []).filter((u) => typeof u === 'string' && u.trim() !== '');

    if (cleanDeleteUrls.length === 0 && cleanImageUrls.length === 0) {
      return { success: true, deletedCount: 0 };
    }

    const response = await fetch('/api/imgbb/delete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        deleteUrls: cleanDeleteUrls,
        imageUrls: cleanImageUrls
      })
    });

    if (response.ok) {
      return await response.json();
    }
    return { success: false, deletedCount: 0 };
  } catch (err) {
    console.error('Failed to trigger automatic ImgBB image deletion:', err);
    return { success: false, deletedCount: 0 };
  }
}
