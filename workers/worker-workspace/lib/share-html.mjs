export const ARTIFACT_SANDBOX_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none';";

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderShareHtml(snapshot) {
  const title = escapeHtml(snapshot?.title || "Shared Study Thread");
  const role = escapeHtml(snapshot?.role === "coordinator" ? "Coordinator Brief" : "Worker Thread");
  const updated = escapeHtml(snapshot?.updatedAt || "");
  const nodes = Array.isArray(snapshot?.nodes) ? snapshot.nodes : [];
  const artifacts = Array.isArray(snapshot?.artifacts) ? snapshot.artifacts : [];

  const turnsHtml = nodes
    .map((n) => {
      const who = n.role === "user" ? "STUDENT" : "AI TUTOR";
      const cls = n.role === "user" ? "turn user" : "turn model";
      const safeBody = escapeHtml(n.text || "").replace(/\n/g, "<br>");
      return `<div class="${cls}"><div class="who">${who}</div><div class="body">${safeBody}</div></div>`;
    })
    .join("\n");

  const artifactsHtml = artifacts
    .map((a) => {
      const aTitle = escapeHtml(a.title || "Artifact");
      const aType = escapeHtml(String(a.type || "markdown").toUpperCase());
      if (a.type === "html") {
        const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${escapeHtml(ARTIFACT_SANDBOX_CSP)}" />`;
        const rawHtml = String(a.content || "");
        const srcdocHtml = /<head[\s>]/i.test(rawHtml)
          ? rawHtml.replace(/<head([^>]*)>/i, `<head$1>${cspMeta}`)
          : `<!DOCTYPE html><html><head>${cspMeta}</head><body>${rawHtml}</body></html>`;
        return `<section class="artifact"><h3>${aType}: ${aTitle}</h3><iframe sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="${escapeHtml(srcdocHtml)}" title="${aTitle}"></iframe></section>`;
      }
      if (a.type === "quiz") {
        let quiz = null;
        try { quiz = JSON.parse(String(a.content || "")); } catch {}
        const qs = Array.isArray(quiz?.questions) ? quiz.questions : [];
        if (qs.length) {
          const cards = qs.map((q, qi) => {
            const opts = (Array.isArray(q.options) ? q.options : []).map((o, oi) =>
              `<li>${String.fromCharCode(65 + oi)}. ${escapeHtml(String(o || ""))}</li>`
            ).join("");
            const ansIdx = Number.isInteger(q.correctIndex) ? q.correctIndex : 0;
            const ansLetter = String.fromCharCode(65 + ansIdx);
            return `<div class="quiz-q"><div><strong>Q${qi + 1}.</strong> ${escapeHtml(String(q.question || ""))}</div><ul>${opts}</ul><details><summary>Answer (${ansLetter})</summary><p>${escapeHtml(String(q.explanation || ""))}</p></details></div>`;
          }).join("");
          return `<section class="artifact"><h3>${aType}: ${aTitle}</h3>${cards}</section>`;
        }
      }
      return `<section class="artifact"><h3>${aType}: ${aTitle}</h3><pre>${escapeHtml(a.content || "")}</pre></section>`;
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title} — Threadbook Shared Snapshot</title>
  <style>
    body{margin:0;background:#0b1020;color:#e2e8f0;font-family:system-ui,-apple-system,sans-serif;line-height:1.55;}
    main{max-width:880px;margin:0 auto;padding:28px 18px 64px;}
    header{border-bottom:1px solid #283454;padding-bottom:14px;margin-bottom:22px;}
    .badge{display:inline-block;padding:2px 8px;border-radius:4px;background:#1e293b;color:#38bdf8;font-size:12px;font-weight:600;}
    h1{margin:8px 0 4px;font-size:1.35rem;}
    .meta{color:#94a3b8;font-size:0.85rem;}
    .turn{background:#141b2d;border:1px solid #283454;border-radius:8px;padding:14px 16px;margin-bottom:14px;}
    .turn.user{background:#17223b;border-color:#334155;}
    .who{font-size:11px;font-weight:700;letter-spacing:.06em;color:#38bdf8;margin-bottom:6px;}
    .artifact{margin-top:20px;background:#141b2d;border:1px solid #283454;border-radius:8px;padding:14px;}
    .artifact iframe{width:100%;height:400px;border:1px solid #334155;border-radius:6px;background:#0f172a;}
    .quiz-q{border-top:1px solid #283454;padding:10px 0;margin-top:8px;}
    .quiz-q ul{list-style:none;padding-left:12px;margin:6px 0;}
    .quiz-q details{color:#94a3b8;font-size:0.85rem;margin-top:6px;}
    pre{white-space:pre-wrap;word-break:break-word;margin:0;font-family:ui-monospace,monospace;font-size:0.85rem;color:#cbd5e1;}
  </style>
</head>
<body>
  <main>
    <header>
      <span class="badge">${role} · Read-Only Snapshot</span>
      <h1>${title}</h1>
      <div class="meta">${updated ? `Updated ${updated}` : "Threadbook Study Workspace"}</div>
    </header>
    ${turnsHtml || '<div class="meta">No messages in this snapshot.</div>'}
    ${artifactsHtml}
  </main>
</body>
</html>`;
}
