import type { QuestionPaper } from '../src/types.js';

export const ORIGIN = 'https://uuqnbank.vercel.app';
export const validId = (id: string) => /^[\w-]{1,128}$/.test(id);
const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const clean = (value: unknown) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, 160) : '';

export function publicPaper(id: string, data: Partial<QuestionPaper>) {
  const title = clean(data.courseName);
  if (data.status !== 'published' || !validId(id) || !title) return null;
  const code = clean(data.courseCode);
  const raw = clean(data.imageUrls?.[0] || data.imageUrl).replace('i.ibb.co.com/', 'i.ibb.co/');
  const image = /^(https:\/\/i\.ibb\.co\/|\/api\/image\/)[\w./%-]+$/.test(raw) ? raw : '';
  return {
    id, title, code: /^N\/?A$/i.test(code) ? '' : code,
    exam: data.examType === 'Final' ? 'Final' : 'Midterm',
    shift: data.shift === 'Evening' ? 'Evening' : 'Day',
    semesterId: clean(data.semesterId), departmentId: clean(data.departmentId), batchId: clean(data.batchId), image
  };
}
export type PublicPaper = NonNullable<ReturnType<typeof publicPaper>>;

export function sitemap(papers: PublicPaper[]) {
  const urls = ['/', '/papers', ...papers.map(p => '/papers/' + p.id)];
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map(path => `  <url><loc>${ORIGIN}${path}</loc></url>`).join('\n') + '\n</urlset>';
}

export function directory(papers: PublicPaper[], semesters: Map<string, string>, departments: Map<string, string>, batches = new Map<string, string>()) {
  const cards = [...papers].sort((a, b) => a.title.localeCompare(b.title)).map(p => {
    const details = [departments.get(p.departmentId), p.code, semesters.get(p.semesterId), batches.get(p.batchId)].filter(Boolean).join(' · ');
    return `<li><a href="/papers/${p.id}"><small>${escape(details)}</small><strong>${escape(p.title)}</strong><span>${p.exam} exam · ${p.shift} shift</span></a></li>`;
  });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Uttara University Question Papers by Course | UU Question Bank</title>
<meta name="description" content="Browse Uttara University past exam papers from A to Z. Find a course code, semester, midterm or final in the Machine Learning Club’s question bank.">
<link rel="canonical" href="${ORIGIN}/papers"><link rel="icon" href="/favicon.svg">
<style>
*{box-sizing:border-box}body{margin:0;background:#f5f7fd;color:#121935;font:16px/1.55 system-ui,sans-serif}
main{max-width:1160px;margin:auto;padding:24px 18px 48px}a{color:#4338ca;text-decoration:none}nav{display:flex;align-items:center;gap:12px;font-weight:700;margin-bottom:22px}
nav a:last-child{margin-left:auto;font-size:14px}header{background:linear-gradient(115deg,#20204a,#121d33);border-radius:22px;padding:clamp(20px,4vw,38px);color:white}
h1{font-size:clamp(24px,4vw,38px);line-height:1.2;margin:8px 0 12px}p{margin:8px 0;color:#d7def7}header small{color:#a5f3fc;font-weight:700}
ul{list-style:none;padding:0;display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(min(300px,100%),1fr));margin:22px 0}
li a{display:flex;flex-direction:column;height:100%;background:white;border:1px solid #dbe2ef;padding:20px;border-radius:16px;overflow-wrap:anywhere}
li a:hover,li a:focus-visible{border-color:#4f46e5}strong{font-size:18px;color:#121935;margin:5px 0 16px}li small{color:#52607a}span{font-size:14px;margin-top:auto;font-weight:600}
</style></head><body><main><nav><img src="/favicon.svg" width="32" height="32" alt=""><a href="/">UU Question Bank</a><a href="/">Search papers</a></nav>
<header><small>${cards.length} published papers · A–Z</small><h1>Uttara University question papers by course</h1>
<p>Choose a course and semester to view its midterm or final exam paper. Each listing shows the Day or Evening shift.</p>
<p>Managed by the Machine Learning Club, Uttara University (UUMLC).</p></header>
<ul>${cards.join('\n')}</ul><a href="/">Return to UU Question Bank</a></main></body></html>`;
}

export function paperPage(shell: string, paper: PublicPaper, semester: string, department: string, batch = '') {
  const url = ORIGIN + '/papers/' + paper.id;
  const label = [paper.code, paper.title, paper.exam, semester].filter(Boolean).join(' ');
  const title = escape(label + ' | UU Question Bank');
  const details = [department, semester, batch, paper.shift + ' shift'].filter(Boolean).join(' · ');
  const description = escape(`View the Uttara University ${paper.exam.toLowerCase()} exam paper for ${paper.title}. ${details}. Managed by UUMLC.`);
  const body = `<div id="root"><main style="margin:auto;max-width:56rem;padding:2rem;font-family:system-ui">
<a href="/">UU Question Bank</a> / <a href="/papers">All courses</a>
<h1 style="font-size:1.6rem;font-weight:700">${escape(label)} question paper</h1>
<p>Uttara University · ${escape(details)}</p><p>Managed by the Machine Learning Club, Uttara University (UUMLC).</p>
${paper.image ? `<img src="${escape(paper.image)}" alt="${escape(label)} exam paper" style="max-width:100%">` : ''}
</main></div>`;
  return shell.replace(/<title>[\s\S]*?<meta name="robots"/, () => `<title>${title}</title>
    <meta name="description" content="${description}">
    <link rel="canonical" href="${url}">
    <meta name="robots"`)
    .replace(/<meta property="og:url"[\s\S]*?<meta property="og:image"/, () =>
      `<meta property="og:url" content="${url}"><meta property="og:title" content="${title}"><meta property="og:description" content="${description}"><meta property="og:image"`)
    .replace(/<div id="root">[\s\S]*?<\/main>\s*<\/div>/, () => body);
}
