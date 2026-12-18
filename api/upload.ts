import type { IncomingMessage, ServerResponse } from 'http';
import { randomUUID } from 'node:crypto';
import { configuredKeys, uploadImage } from '../lib/imgbb.js';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { initializeApp, getApps } from 'firebase/app';
import { getFirestore, doc, setDoc } from 'firebase/firestore';

export const config = {
  api: {
    bodyParser: false,
  },
};

type VercelLikeRequest = IncomingMessage & {
  method?: string;
  body?: Record<string, any>;
  file?: Express.Multer.File;
};

type VercelLikeResponse = ServerResponse & {
  status: (code: number) => VercelLikeResponse;
  json: (data: any) => void;
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024, // 15MB max after client compression
    files: 1, fields: 1, fieldSize: 1024,
  },
});

function getFallbackFirestore() {
  const cfgPath = path.join(process.cwd(), 'firebase-applet-config.json');
  const firebaseConfig = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const existing = getApps().find((a) => a.name === 'vercel-upload-fallback');
  const app = existing || initializeApp(firebaseConfig, 'vercel-upload-fallback');
  return getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

function runMulterMiddleware(req: any, res: any): Promise<void> {
  return new Promise((resolve, reject) => {
    upload.single('image')(req, res, (err: any) => {
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
}

function sendJson(res: VercelLikeResponse, statusCode: number, payload: any) {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(statusCode).json(payload);
    return;
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(payload));
}

export default async function handler(req: VercelLikeRequest, res: VercelLikeResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { success: false, error: 'Method not allowed. Use POST.' });
  }

  const keys = configuredKeys();
  if (!keys.length) {
    return sendJson(res, 503, {
      success: false,
      retryable: false,
      error: 'Set IMGBB_KEYS or IMGBB_KEY on the server and restart or redeploy to enable uploads.',
    });
  }

  try {
    await runMulterMiddleware(req, res);
  } catch (err: any) {
    const status = err?.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    return sendJson(res, status, {
      success: false,
      error:
        err?.code === 'LIMIT_FILE_SIZE'
          ? 'Compressed image exceeds 15MB server limit.'
          : err?.message || 'Failed to parse multipart image upload.',
    });
  }

  const file = req.file;
  if (!file || !file.buffer || file.buffer.length === 0) {
    return sendJson(res, 400, {
      success: false,
      error: 'No image file provided in "image" field.',
    });
  }

  const mimeType = file.mimetype || 'image/jpeg';
  if (!mimeType.startsWith('image/')) {
    return sendJson(res, 400, {
      success: false,
      error: `Invalid file type (${mimeType}). Only image uploads are allowed.`,
    });
  }

  const requestedName =
    typeof req.body?.name === 'string' && req.body.name.trim()
      ? req.body.name.trim()
      : file.originalname || `uu_paper_${Date.now()}`;

  const safeName =
    requestedName
      .replace(/\.[^/.]+$/, '')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .substring(0, 64) || `uu_paper_${Date.now()}`;

  const image = new Blob([new Uint8Array(file.buffer)], { type: mimeType });
  const result = await uploadImage(keys, image, safeName);
  if (result.success === true) return sendJson(res, 200, result);
  if (result.status !== 403) {
    const { status, ...payload } = result;
    return sendJson(res, status, payload);
  }

  // Keep the existing small-image fallback for provider blocks. Never reuse a
  // client-supplied filename as the document ID for simultaneous uploads.
  if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'].includes(mimeType)) {
    return sendJson(res, 400, { success: false, retryable: false, error: 'Convert this page to JPG or PNG.' });
  }
  if (file.buffer.length > 680 * 1024) {
    return sendJson(res, 413, {
      success: false, retryable: false,
      error: 'ImgBB blocked the upload. Use a smaller image for backup storage (680 KB max).'
    });
  }
  const id = 'uu_paper_' + randomUUID() + '.jpg';
  try {
    const db = getFallbackFirestore();
    await setDoc(doc(db, 'paper_images', id), {
      dataUrl: 'data:' + mimeType + ';base64,' + file.buffer.toString('base64'),
      contentType: mimeType,
      createdAt: new Date().toISOString(),
    });
    const url = '/api/image/' + id;
    return sendJson(res, 200, {
      success: true, url, data: { url, display_url: url, id, storage: 'firestore-fallback' }
    });
  } catch {
    return sendJson(res, 502, {
      success: false, retryable: true, error: 'Could not save this image to backup storage.'
    });
  }
}
