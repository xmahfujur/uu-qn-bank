import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { getApps, initializeApp } from 'firebase/app';
import { collection, doc, getDoc, getDocs, getFirestore, query, where } from 'firebase/firestore';
import { directory, paperPage, publicPaper, sitemap, validId, type PublicPaper } from '../lib/archive.js';

function database() {
  const config = JSON.parse(readFileSync(join(process.cwd(), 'firebase-applet-config.json'), 'utf8'));
  const app = getApps().find(a => a.name === 'archive') || initializeApp(config, 'archive');
  return getFirestore(app, config.firestoreDatabaseId);
}

async function getPapers() {
  const snap = await getDocs(query(collection(database(), 'questions'), where('status', '==', 'published')));
  return snap.docs.map(d => publicPaper(d.id, d.data())).filter((p): p is PublicPaper => !!p);
}

async function labels(name: 'departments' | 'semesters' | 'batches', field: 'code' | 'name') {
  const snap = await getDocs(collection(database(), name));
  return new Map(snap.docs.map(d => [d.id, String(d.get(field) || '')]));
}

async function label(name: 'departments' | 'semesters' | 'batches', id: string) {
  if (!validId(id)) return '';
  const snap = await getDoc(doc(database(), name, id));
  return String(snap.get('name') || '');
}

export default async function archive(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url || '/', 'http://localhost');
  const view = url.searchParams.get('view') || (url.pathname === '/sitemap.xml' ? 'sitemap' :
    url.pathname === '/papers' ? 'directory' : 'paper');
  const id = url.searchParams.get('id') || url.pathname.match(/^\/papers\/([\w-]+)$/)?.[1] || '';
  function respond(code: number, body: string, xml = false) {
    res.statusCode = code;
    res.setHeader('Content-Type', (xml ? 'application/xml' : 'text/html') + '; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    if (code === 200) {
      res.setHeader('Vercel-CDN-Cache-Control', view === 'paper' ? 's-maxage=300' : 's-maxage=3600, stale-while-revalidate=300');
    } else {
      res.setHeader('Cache-Control', 'no-store');
      if (code === 404) res.setHeader('X-Robots-Tag', 'noindex');
    }
    res.end(req.method === 'HEAD' ? undefined : body);
  }
  const missing = () => respond(404, '<h1>Paper unavailable</h1><a href="/papers">Browse published papers</a>');
  if (req.method !== 'GET' && req.method !== 'HEAD') return respond(405, 'Method not allowed');
  try {
    if (view === 'sitemap') return respond(200, sitemap(await getPapers()), true);
    if (view === 'directory') {
      const [papers, semesters, departments, batches] = await Promise.all([
        getPapers(), labels('semesters', 'name'), labels('departments', 'code'), labels('batches', 'name')
      ]);
      return respond(200, directory(papers, semesters, departments, batches));
    }
    if (view !== 'paper' || !validId(id)) return missing();
    const snap = await getDoc(doc(database(), 'questions', id));
    const paper = snap.exists() && publicPaper(id, snap.data());
    if (!paper) return missing();
    const [semester, department, batch] = await Promise.all([
      label('semesters', paper.semesterId), label('departments', paper.departmentId), label('batches', paper.batchId)
    ]);
    const dev = !process.env.VERCEL && process.env.NODE_ENV !== 'production' && !process.argv.includes('--preview');
    const shell = readFileSync(join(process.cwd(), dev ? 'index.html' : 'dist/index.html'), 'utf8');
    return respond(200, paperPage(shell, paper, semester, department, batch));
  } catch (err) {
    console.warn('Archive temporarily unavailable', (err as { code?: string }).code || 'unknown');
    res.setHeader('Retry-After', '300');
    return respond(503, '<h1>Archive temporarily unavailable</h1><a href="/">Search UU Question Bank</a>');
  }
}
