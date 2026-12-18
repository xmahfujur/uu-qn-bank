// Only import from server code. Existing single-key installations work unchanged.
export function configuredKeys(env = process.env): string[] {
  const values = [env.IMGBB_KEYS, ...[1, 2, 3, 4].map(i => env[`IMGBB_KEY_${i}`])];
  const keys = [...new Set(values.flatMap(value => value?.split(/[,;\s]+/) ?? []).filter(Boolean))];
  const legacy = env.IMGBB_KEY?.trim();
  return keys.length || !legacy ? keys : [legacy];
}

type Slot = {
  key: string;
  active: number;
  invalid: boolean;
  retryAt: number;
};

let slots: Slot[] = [];
let cursor = 0;

function getPool(keys: string[]) {
  if (keys.length !== slots.length || keys.some((key, i) => key !== slots[i].key)) {
    slots = keys.map(key => ({ key, active: 0, invalid: false, retryAt: 0 }));
    // Spread the first request across independent serverless instances too.
    cursor = Math.floor(Math.random() * slots.length);
  }
  return slots;
}

// Reserve synchronously, before the first await. Rotate ties between equally busy keys.
function reserve(pool: Slot[], tried: Set<Slot>) {
  let best = -1;
  const now = Date.now();
  for (let n = 0; n < pool.length; n++) {
    const i = (cursor + n) % pool.length;
    const slot = pool[i];
    if (tried.has(slot) || slot.retryAt > now) continue;
    if (best < 0 || slot.active < pool[best].active) best = i;
  }
  if (best < 0) return;
  cursor = (best + 1) % pool.length;
  const slot = pool[best];
  slot.active++;
  tried.add(slot);
  return slot;
}

function retryDelay(header: string | null) {
  if (!header) return 5000;
  const delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(delay) && delay > 0 ? delay : 5000;
}

export type UploadResult =
  | { success: true; url: string; data: { url: string; display_url: string; id?: string; deleteUrl?: string; storage?: string } }
  | { success: false; status: number; error: string; retryable: boolean; retryAfterMs?: number };

export async function uploadImage(keys: string[], image: Blob, name: string): Promise<UploadResult> {
  const pool = getPool(keys);
  const tried = new Set<Slot>();
  // All attempts share one deadline, leaving time for the response before the client aborts.
  const deadline = AbortSignal.timeout(25000);
  let blocked = false;
  let temporaryFailure = false;
  while (!deadline.aborted) {
    const slot = reserve(pool, tried);
    if (!slot) break;
    try {
      const form = new FormData();
      form.append('key', slot.key);
      form.append('name', name);
      form.append('image', image, `${name}.jpg`);
      const send = async () => {
        const response = await fetch('https://api.imgbb.com/1/upload', {
          method: 'POST', body: form, signal: deadline, redirect: 'error',
          headers: { Accept: 'application/json' }
        });
        return { response, body: await response.json().catch(() => null) };
      };
      let { response, body } = await send();
      // Vercel can receive HTTP 400 / 111 for a binary multipart upload that
      // works locally. Retry the same bytes as a text field on the same key.
      if (response.status === 400 && Number(body?.error?.code) === 111) {
        form.set('image', Buffer.from(await image.arrayBuffer()).toString('base64'));
        ({ response, body } = await send());
        if (response.status === 400 && Number(body?.error?.code) === 111) {
          console.warn('[upload] Both encodings rejected by ImgBB', { code: 111, bytes: image.size });
          return { success: false, status: 403, retryable: false, error: 'ImgBB could not store this page.' };
        }
      }
      const data = body?.data;
      if (response.ok && body?.success && typeof data?.url === 'string' && data.url.trim()) {
        return {
          success: true, url: data.url,
          data: { url: data.url, display_url: data.display_url || data.url, deleteUrl: data.delete_url, id: data.id }
        };
      }

      // Never forward provider messages, which can contain credentials.
      const message = String(body?.error?.message || '');
      const status = response.status;
      if (status === 429 || /rate limit|too many requests|quota exceeded/i.test(message)) {
        slot.invalid = false;
        slot.retryAt = Math.max(slot.retryAt, Date.now() + retryDelay(response.headers.get('retry-after')));
      } else if (status === 401 || /api[ _-]*(?:v1[ _-]*)?key|invalid key/i.test(message)) {
        slot.invalid = true;
        slot.retryAt = Date.now() + 60000;
      } else if (status === 403 || Number(body?.error?.code) === 103 || /forbidden/i.test(message)) {
        blocked = true;
      } else if (status >= 400 && status < 500 && status !== 408) {
        // Keep enough information to diagnose production rejections without
        // collecting file names, provider messages, image links or secrets.
        console.warn('[upload] ImgBB rejected image', {
          status, code: Number(body?.error?.code) || undefined, bytes: image.size
        });
        return { success: false, status: status === 413 ? 413 : 400, retryable: false,
          error: 'ImgBB rejected this image. Try a smaller JPG or PNG.' };
      } else {
        temporaryFailure = true;
      }
    } catch {
      temporaryFailure = true;
    } finally {
      slot.active--;
    }
  }

  if (blocked) {
    return { success: false, status: 403, retryable: false, error: 'ImgBB blocked the upload.' };
  }
  if (temporaryFailure || deadline.aborted) {
    return { success: false, status: deadline.aborted ? 504 : 502, retryable: true,
      error: deadline.aborted ? 'ImgBB upload timed out.' : 'ImgBB is temporarily unavailable.' };
  }
  const limited = pool.filter(slot => !slot.invalid);
  if (limited.length) {
    const retryAfterMs = Math.max(0, Math.min(...limited.map(slot => slot.retryAt)) - Date.now());
    return { success: false, status: 429, retryable: true, retryAfterMs,
      error: 'ImgBB is busy. Please retry in a moment.' };
  }
  return { success: false, status: 503, retryable: false, error: 'Check the ImgBB keys configured on the server.' };
}
