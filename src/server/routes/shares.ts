import type { Express, Request, Response } from 'express';
import { escapeHtml } from '../../../web/lib/studio-core.mjs';
import type { ServerRuntimeContext } from '../types.js';

export function registerShareRoutes(app: Express, ctx: ServerRuntimeContext): void {
  app.get('/s/:token', async (req: Request, res: Response) => {
    const token = String(req.params.token || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
    const snap = token
      ? typeof ctx.localEdge?.getShareRecordAsync === 'function'
        ? await ctx.localEdge.getShareRecordAsync(token)
        : typeof ctx.localEdge?.getShareRecord === 'function'
          ? ctx.localEdge.getShareRecord(token)
          : null
      : null;
    if (!snap) {
      if (req.query.format === 'json') {
        return res.status(404).json({ ok: false, error: 'Share snapshot not found or revoked.' });
      }
      return res
        .status(404)
        .type('html')
        .send(
          `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Share Not Found</title><style>body{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#e2e8f0;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;}main{max-width:460px;background:#1e293b;border:1px solid #334155;border-radius:14px;padding:24px;text-align:center;}a{color:#60a5fa;}</style></head><body><main><h1>Share Link Unavailable</h1><p>This shared deliverable was revoked or does not exist.</p><p><a href="/">Return to App</a></p></main></body></html>`
        );
    }
    if (req.query.format === 'json') {
      return res.json({ ok: true, share: snap });
    }
    const artifacts = Array.isArray(snap.artifacts) ? snap.artifacts : [];
    const nodes = Array.isArray(snap.nodes) ? snap.nodes : [];
    const artifactsHtml = artifacts
      .map((art: any) => {
        const t = String(art?.type || 'markdown').toLowerCase();
        const title = escapeHtml(art?.title || 'Deliverable Artifact');
        const content = String(art?.content || '');
        const version = Number(art?.version || 1) || 1;
        let bodyHtml = `<pre class="share-pre">${escapeHtml(content)}</pre>`;
        if (t === 'html') {
          const htmlSrc = /^(?:<!doctype|<html)/i.test(content.trim())
            ? content
            : `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font-family:system-ui,sans-serif;padding:16px;color:#0f172a;margin:0}</style></head><body>${content}</body></html>`;
          bodyHtml = `<iframe class="share-iframe" sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="${escapeHtml(htmlSrc)}" title="${title}"></iframe>`;
        } else if (t === 'svg') {
          bodyHtml = `<iframe class="share-iframe" sandbox="" referrerpolicy="no-referrer" srcdoc="${escapeHtml(`<!DOCTYPE html><html><body style="margin:0;display:grid;place-items:center;background:#fff">${content}</body></html>`)}" title="${title}"></iframe>`;
        } else if (t === 'slides') {
          try {
            const parsed = JSON.parse(content);
            const slides = Array.isArray(parsed?.slides) ? parsed.slides : [];
            bodyHtml = `<div class="share-slides">${slides
              .map(
                (s: any, idx: number) =>
                  `<div class="share-slide"><div class="share-slide-num">Slide ${idx + 1}</div><h3>${escapeHtml(s?.title || '')}</h3><ul>${(Array.isArray(s?.bullets) ? s.bullets : []).map((b: any) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>${s?.callout ? `<div class="share-callout">${escapeHtml(s.callout)}</div>` : ''}</div>`
              )
              .join('')}</div>`;
          } catch {}
        } else if (t === 'sheet') {
          try {
            const parsed = JSON.parse(content);
            const cols = Array.isArray(parsed?.columns) ? parsed.columns : [];
            const rows = Array.isArray(parsed?.rows) ? parsed.rows : [];
            if (cols.length) {
              bodyHtml = `<div class="share-table-wrap"><table class="share-table"><thead><tr>${cols.map((c: any) => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead><tbody>${rows
                .slice(0, 60)
                .map(
                  (r: any) =>
                    `<tr>${cols.map((_: any, ci: number) => `<td>${escapeHtml(Array.isArray(r) ? (r[ci] ?? '') : '')}</td>`).join('')}</tr>`
                )
                .join('')}</tbody></table></div>`;
            }
          } catch {}
        } else if (t === 'dashboard') {
          try {
            const parsed = JSON.parse(content);
            const kpis = Array.isArray(parsed?.kpis) ? parsed.kpis : [];
            bodyHtml = `<div class="share-kpis">${kpis
              .map(
                (k: any) =>
                  `<div class="share-kpi"><span>${escapeHtml(k?.label || '')}</span><strong>${escapeHtml(k?.value || '')}</strong><small>${escapeHtml(k?.delta || '')}</small></div>`
              )
              .join('')}</div><pre class="share-pre">${escapeHtml(parsed?.insights?.join('\n') || '')}</pre>`;
          } catch {}
        }
        return `<section class="share-card"><header class="share-card-head"><div><h2>${title}</h2><span class="share-badge">${escapeHtml(t.toUpperCase())} · v${version}</span></div></header>${bodyHtml}</section>`;
      })
      .join('\n');

    const notesHtml = nodes
      .filter((n: any) => String(n?.text || '').trim())
      .map(
        (n: any) =>
          `<div class="share-msg share-msg-${n.role === 'user' ? 'user' : 'model'}"><div class="share-msg-role">${n.role === 'user' ? 'Prompt' : 'Output'}</div><pre class="share-pre">${escapeHtml(n.text)}</pre></div>`
      )
      .join('\n');

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(snap.title)} · Shared Deliverable</title>
<style>
  :root{color-scheme:dark;}
  body{font-family:Inter,system-ui,-apple-system,sans-serif;background:#0b1220;color:#e2e8f0;margin:0;padding:24px 16px;line-height:1.55;}
  .wrap{max-width:960px;margin:0 auto;display:flex;flex-direction:column;gap:18px;}
  .top{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;padding-bottom:14px;border-bottom:1px solid #1e293b;}
  .top h1{margin:0;font-size:1.35rem;}
  .meta{color:#94a3b8;font-size:0.85rem;}
  .back{color:#60a5fa;text-decoration:none;font-weight:600;font-size:0.9rem;}
  .share-card{background:#111b2e;border:1px solid #24324a;border-radius:12px;padding:16px;}
  .share-card-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;}
  .share-card-head h2{margin:0;font-size:1.05rem;}
  .share-badge{font-size:0.75rem;color:#93c5fd;font-weight:600;}
  .share-pre{margin:0;white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:0.84rem;background:#0b1324;border:1px solid #1e293b;border-radius:8px;padding:12px;}
  .share-iframe{width:100%;height:520px;border:1px solid #24324a;border-radius:8px;background:#fff;}
  .share-slides{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;}
  .share-slide{background:#0b1324;border:1px solid #24324a;border-radius:8px;padding:12px;}
  .share-slide-num{font-size:0.72rem;color:#60a5fa;text-transform:uppercase;font-weight:700;}
  .share-slide h3{margin:4px 0 8px;font-size:0.96rem;}
  .share-callout{margin-top:8px;padding:8px;border-left:3px solid #3b82f6;background:#132038;font-size:0.84rem;}
  .share-table-wrap{overflow:auto;}
  .share-table{width:100%;border-collapse:collapse;font-size:0.84rem;}
  .share-table th,.share-table td{border:1px solid #24324a;padding:6px 10px;text-align:left;}
  .share-table th{background:#17253e;}
  .share-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:12px;}
  .share-kpi{background:#0b1324;border:1px solid #24324a;border-radius:8px;padding:10px;display:flex;flex-direction:column;gap:2px;}
  .share-kpi span{font-size:0.76rem;color:#94a3b8;}.share-kpi strong{font-size:1.15rem;}
  .share-msg{background:#111b2e;border:1px solid #24324a;border-radius:10px;padding:12px;}
  .share-msg-role{font-size:0.75rem;text-transform:uppercase;color:#94a3b8;margin-bottom:6px;font-weight:700;}
</style>
</head>
<body>
<main class="wrap">
  <header class="top">
    <div>
      <h1>${escapeHtml(snap.title || 'Shared Deliverable')}</h1>
      <div class="meta">Read-only snapshot · Shared ${escapeHtml(String(snap.sharedAt || snap.updatedAt || '').slice(0, 19).replace('T', ' '))}</div>
    </div>
    <a class="back" href="/">Open Workspace →</a>
  </header>
  ${artifactsHtml}
  ${notesHtml}
</main>
</body>
</html>`);
  });
}
