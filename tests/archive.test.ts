import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { directory, paperPage, publicPaper, sitemap } from '../lib/archive.js';

const shell = readFileSync('index.html', 'utf8');
const data = {
  status: 'published', courseName: 'Algebra & Analysis', semesterId: 'spring',
  examType: 'Final', imageUrl: 'https://i.ibb.co/example/exam.jpg',
  uploadedByUID: 'private-uploader', deleteUrls: ['private-delete-link']
} as const;
const paper = publicPaper('paper1', { ...data, deleteUrls: [...data.deleteUrls] })!;

test('search landing page identifies the archive and the club without JavaScript', () => {
  const graph = JSON.parse(shell.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1])['@graph'];
  assert.equal(graph[0].publisher['@id'], graph[1]['@id']);
  assert.equal(graph[1].alternateName, 'UUMLC');
  assert.match(shell, /<h1[^>]*>UU Question Bank<\/h1>/);
  assert.match(shell, /href="\/papers"/);
  assert.match(readFileSync('public/robots.txt', 'utf8'), /Sitemap: https:\/\/uuqnbank.vercel.app\/sitemap.xml/);
});

test('only published papers with valid IDs and titles have crawlable URLs', () => {
  for (const status of ['pending', 'rejected', undefined] as const) {
    assert.equal(publicPaper('id', { courseName: 'Example', status }), null);
  }
  assert.equal(publicPaper('../bad', { courseName: 'Example', status: 'published' }), null);
  assert.equal(publicPaper('good', { courseName: ' ', status: 'published' }), null);
  const xml = sitemap([paper]);
  assert.equal(xml.match(/<loc>/g)?.length, 3);
  assert.ok(xml.includes('<loc>https://uuqnbank.vercel.app/papers/paper1</loc>'));
  assert.doesNotMatch(xml, /api\/|private-/);
});

test('directory and paper HTML escape input, keep app scripts and omit private fields', () => {
  const hostile = publicPaper('test', { courseName: '</title><script>alert(1)</script>', status: 'published', imageUrl: 'javascript:evil' })!;
  const list = directory([paper, hostile], new Map(), new Map());
  assert.ok(list.includes('href="/papers/paper1"'));
  const html = paperPage(shell, paper, 'Spring 2026', 'CSE');
  assert.match(html, /<title>Algebra &amp; Analysis Final Spring 2026 \| UU Question Bank<\/title>/);
  assert.equal(html.match(/rel="canonical"/g)?.length, 1);
  assert.ok(html.includes('href="https://uuqnbank.vercel.app/papers/paper1"'));
  assert.ok(html.includes('src="/src/main.tsx"'));
  assert.ok(html.includes('https://i.ibb.co/example/exam.jpg'));
  assert.doesNotMatch(html, /<h1[^>]*>UU Question Bank/);
  for (const doc of [list, html, paperPage(shell, hostile, 'Spring', 'AA')]) {
    assert.doesNotMatch(doc, /<script>alert|javascript:evil|private-/);
  }
});
