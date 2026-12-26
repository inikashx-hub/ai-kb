import { createCodingStorageAdapter } from './storage-adapter.mjs';

const storage = createCodingStorageAdapter();

async function refreshSessions() {
  const statusEl = document.getElementById('statusLine');
  const listEl = document.getElementById('sessionList');
  if (!statusEl || !listEl) return;
  try {
    const res = await fetch('/api/coding/sessions');
    if (!res.ok) {
      statusEl.textContent = 'Sign in from the main workspace to view active coding sessions.';
      return;
    }
    const data = await res.json();
    const sessions = Array.isArray(data?.sessions) ? data.sessions : [];
    storage.set('lastSessions', sessions.slice(0, 20));
    statusEl.textContent = sessions.length
      ? `${sessions.length} active session(s)`
      : 'No active coding sessions yet.';
    listEl.replaceChildren();
    for (const s of sessions) {
      const li = document.createElement('li');
      li.className = 'session-item';
      const title = document.createElement('strong');
      title.textContent = s.title || s.sessionId || 'Session';
      const meta = document.createElement('span');
      meta.textContent = `${s.branch || 'main'} · epoch ${Number(s.worktreeEpoch || 0)}`;
      li.append(title, meta);
      listEl.appendChild(li);
    }
  } catch {
    statusEl.textContent = 'Unable to reach coding server.';
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    refreshSessions();
    const btn = document.getElementById('refreshBtn');
    if (btn) btn.addEventListener('click', refreshSessions);
  });
}
