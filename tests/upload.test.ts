import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { configuredKeys, uploadImage } from '../lib/imgbb.js';
import { PAPER_SHIFTS, paperShift } from '../src/types.js';
import { googleAccountPhoto, resolveProfilePhoto } from '../src/utils/profilePhoto.js';
import uploadHandler from '../api/upload.js';
import {
  optimizeImageFile, prepareProfilePhoto, runWithConcurrency, uploadedPageLinks, uploadQuestionPage,
  uploadSingleImageToImgBBWithDetails
} from '../src/utils/imageUploader.js';

const image = new Blob([new Uint8Array(readFileSync('public/uploads/test_paper_page.jpg'))], { type: 'image/jpeg' });
const success = (name = 'page') => Response.json({
  success: true, data: { url: `https://i.ibb.co/example/${name}.jpg`, delete_url: 'https://ibb.co/example/delete' }
});
const error = (status: number, message: string) =>
  Response.json({ error: { message } }, { status, headers: { 'Retry-After': '20' } });

test('existing papers and drafts default to Day while Evening survives a round trip', () => {
  assert.deepEqual(PAPER_SHIFTS, ['Day', 'Evening']);
  assert.equal(paperShift(undefined), 'Day');
  assert.equal(paperShift(null), 'Day');
  assert.equal(paperShift(''), 'Day');
  for (const shift of PAPER_SHIFTS) {
    assert.equal(paperShift(JSON.parse(JSON.stringify({ shift })).shift), shift);
  }
});

test('Google provider photo replaces generated avatars and follows Google account changes', () => {
  const google = 'https://lh3.googleusercontent.com/new';
  const url = googleAccountPhoto({
    photoURL: 'https://lh3.googleusercontent.com/older',
    providerData: [{ providerId: 'google.com', uid: 'id', email: null, phoneNumber: null, displayName: null, photoURL: google }]
  });
  assert.equal(url, google);
  assert.deepEqual(resolveProfilePhoto(url), { photoURL: google, photoSource: 'google' });
  for (const photoURL of ['', 'https://api.dicebear.com/7.x/avatar', 'https://lh3.googleusercontent.com/old']) {
    assert.equal(resolveProfilePhoto(url, { photoURL }).photoURL, google);
  }
  assert.equal(resolveProfilePhoto('', { photoURL: google }).photoURL, google);
});

test('custom uploads and old custom links survive sign-in until reset to Google', () => {
  const google = 'https://lh3.googleusercontent.com/account';
  const custom = { photoSource: 'custom', photoURL: 'https://i.ibb.co/example/avatar.jpg' } as const;
  assert.deepEqual(resolveProfilePhoto(google, custom), custom);
  assert.deepEqual(resolveProfilePhoto(google, { photoURL: custom.photoURL }), custom);
  assert.equal(resolveProfilePhoto(google, { ...custom, photoSource: 'google' }).photoURL, google);
});

test('profile photos reject non-images and corrupt originals before upload', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => success());
  for (const type of ['image/svg+xml', 'text/plain', 'image/jpeg']) {
    await assert.rejects(prepareProfilePhoto(new File(['bad'], 'bad.jpg', { type })));
  }
  assert.equal(upstream.mock.callCount(), 0);
});

test('parses multi-key, numbered and legacy settings without duplicates', () => {
  assert.deepEqual(configuredKeys({
    IMGBB_KEYS: ' one, two, ,one\nthree ', IMGBB_KEY: 'old', IMGBB_KEY_4: 'four'
  }), ['one', 'two', 'three', 'four']);
  assert.deepEqual(configuredKeys({ IMGBB_KEY: ' legacy ' }), ['legacy']);
  assert.deepEqual(configuredKeys({ IMGBB_KEYS: ' , ' }), []);
});

test('fails over on key errors, limits, network failures and temporary provider outages', async t => {
  const used: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    used.push(String((init.body as FormData).get('key')));
    switch (used.length) {
      case 1: return error(400, 'Invalid API v1 key.');
      case 2: return error(429, 'Too many requests');
      case 3: return error(502, 'Unavailable');
      case 4: throw new TypeError('Network error');
      default: return success();
    }
  });
  const keys = ['a', 'b', 'c', 'd', 'e'];
  const result = await uploadImage(keys, image, 'paper');
  assert.equal(result.success, true);
  assert.equal(new Set(used).size, keys.length);
  for (let i = 0; i < 5; i++) await uploadImage(keys, image, 'next');
  assert.ok(used.slice(5).every(key => key !== used[0] && key !== used[1]));
});

test('rate-limited keys cool down and do not expose provider messages', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => error(429, 'secret-one'));
  for (let i = 0; i < 2; i++) {
    const result = await uploadImage(['secret-one', 'secret-two'], image, 'image');
    assert.equal(result.success, false);
    if (result.success === false) {
      assert.equal(result.status, 429);
      assert.ok(result.retryAfterMs! > 0 && result.retryAfterMs! <= 20000);
      assert.doesNotMatch(JSON.stringify(result), /secret/);
    }
  }
  assert.equal(upstream.mock.callCount(), 2);
});

test('ImgBB 111 triggers one base64 retry on the same key with identical bytes', async t => {
  const rejection = () => Response.json({ error: { code: 111 } }, { status: 400 });
  const upstream = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const form = init.body as FormData;
    assert.equal(form.get('key'), 'sample-key');
    const value = form.get('image');
    if (typeof value !== 'string') return rejection();
    assert.equal(value, Buffer.from(await image.arrayBuffer()).toString('base64'));
    return success();
  });
  const result = await uploadImage(['sample-key'], image, 'page');
  assert.equal(result.success, true);
  assert.equal(upstream.mock.callCount(), 2);
  upstream.mock.mockImplementation(async () => rejection());
  const fallback = await uploadImage(['sample-key'], image, 'page');
  assert.ok(fallback.success === false && fallback.status === 403);
  assert.equal(upstream.mock.callCount(), 4);
});

test('invalid images stop immediately, invalid credentials stop after the last key', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => error(400, 'Bad image'));
  const keys = ['first', 'second'];
  const result = await uploadImage(keys, image, 'bad');
  assert.ok(result.success === false && !result.retryable && result.status === 400);
  assert.equal(upstream.mock.callCount(), 1);
  upstream.mock.mockImplementation(async () => error(401, 'Unauthorized'));
  const rejected = await uploadImage(keys, image, 'bad');
  assert.ok(rejected.success === false && !rejected.retryable && rejected.status === 503);
  assert.equal(upstream.mock.callCount(), 3);
});

test('mixed storage and partial saves retain page and deletion-link order', () => {
  assert.deepEqual(uploadedPageLinks([
    { uploadedUrl: '/api/image/first.jpg' },
    { uploadedUrl: 'blob:preview', deleteUrl: 'discard' },
    {},
    { uploadedUrl: 'https://i.ibb.co/x/second.jpg', deleteUrl: 'second-link' }
  ]), {
    imageUrls: ['/api/image/first.jpg', 'https://i.ibb.co/x/second.jpg'],
    deleteUrls: ['', 'second-link']
  });
});

test('picker reads are serialized and a prepared retry does not need the original file', async t => {
  let active = 0;
  let peak = 0;
  const photos = [1, 2, 3].map(id => {
    const file = new File([String(id)], 'photo.jpg', { type: 'image/jpeg' });
    t.mock.method(file, 'arrayBuffer', async () => {
      peak = Math.max(peak, ++active);
      await delay(5);
      active--;
      return Uint8Array.of(id).buffer;
    });
    return file;
  });
  const prepared = await Promise.all(photos.map(photo => optimizeImageFile(photo)));
  assert.equal(peak, 1);
  assert.notEqual(prepared[0], photos[0]);
  assert.equal(await optimizeImageFile(prepared[0]), prepared[0]);
  assert.deepEqual(await Promise.all(prepared.map(file => file.bytes().then(b => b[0]))), [1, 2, 3]);
});

test('a large undecodable image never reaches the API or blocks the following page', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => success());
  const large = new File([new Uint8Array(5 * 1024 * 1024)], 'photo.jpg', { type: 'image/jpeg' });
  const small = new File(['small'], 'small.jpg', { type: 'image/jpeg' });
  const results = await Promise.allSettled([uploadQuestionPage(large), uploadQuestionPage(small)]);
  assert.equal(results[0].status, 'rejected');
  assert.equal(results[1].status, 'fulfilled');
  assert.equal(upstream.mock.callCount(), 1);
});

test('an invalid original is not passed to backup storage after an HTTP 400', async t => {
  t.mock.method(globalThis, 'fetch', async () => error(400, 'Invalid image'));
  await assert.rejects(uploadQuestionPage(new File(['bad'], 'bad.jpg', { type: 'image/jpeg' })), /Invalid image/);
});

test('overlapping selections share four slots, preserve order and isolate failures', async t => {
  // Exercise the original-file fallback without needing a browser canvas.
  t.mock.method(URL, 'createObjectURL', () => { throw new Error('No canvas'); });
  let active = 0;
  let peak = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/api/upload');
    const id = Number(await ((init.body as FormData).get('image') as File).text());
    peak = Math.max(peak, ++active);
    await delay(12 - id);
    active--;
    return id === 3 ? error(400, 'Invalid') : success(String(id));
  });
  const worker = (id: number) => uploadSingleImageToImgBBWithDetails(
    new File([String(id)], 'page.jpg', { type: 'image/jpeg' })
  );
  const batches = await Promise.all([
    runWithConcurrency([0, 1, 2, 3, 4], worker), runWithConcurrency([5, 6, 7, 8], worker)
  ]);
  assert.equal(peak, 4);
  batches.flat().forEach((item, id) => {
    if (id === 3) assert.equal(item.status, 'rejected');
    else {
      assert.equal(item.status, 'fulfilled');
      assert.equal(item.value.url, `https://i.ibb.co/example/${id}.jpg`);
    }
  });
});

test('real multipart POSTs through both Express and the standalone function distribute evenly', async t => {
  process.env.VERCEL = '1'; // import Express without starting the dev server
  const { app } = await import('../server.js');
  for (const name of Object.keys(process.env)) {
    if (name.startsWith('IMGBB_')) delete process.env[name];
  }
  const localFetch = globalThis.fetch;
  const used: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://api.imgbb.com/1/upload');
    const form = init.body as FormData;
    assert.equal((form.get('image') as File).size, image.size);
    used.push(String(form.get('key')));
    await delay(20);
    return success(String(form.get('name')));
  });
  for (const handler of [app, uploadHandler]) {
    const server = createServer(handler);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      const url = `http://127.0.0.1:${address.port}/api/upload`;
      delete process.env.IMGBB_KEYS;
      const missing = await localFetch(url, { method: 'POST' });
      assert.equal(missing.status, 503);
      assert.equal((await missing.json()).retryable, false);
      process.env.IMGBB_KEYS = 'alpha,beta,gamma,delta';
      const empty = await localFetch(url, { method: 'POST', body: new FormData() });
      assert.equal(empty.status, 400);
      used.length = 0;
      await Promise.all(Array.from({ length: 4 }, async (_, i) => {
        const form = new FormData();
        form.append('image', image, 'scan.jpg');
        form.append('name', 'page ' + i);
        const response = await localFetch(url, { method: 'POST', body: form });
        assert.equal(response.status, 200);
        const result = await response.json();
        assert.equal(result.data.url, `https://i.ibb.co/example/page_${i}.jpg`);
        assert.equal(result.data.deleteUrl, 'https://ibb.co/example/delete');
        assert.doesNotMatch(JSON.stringify(result), /alpha|beta|gamma|delta/);
      }));
      assert.equal(new Set(used).size, 4);
    } finally {
      server.close();
      server.closeAllConnections();
    }
  }
});
