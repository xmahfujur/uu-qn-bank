export type PopupKind = 'announcement' | 'install';
const DAY_MS = 24 * 60 * 60 * 1000;
const key = (kind: PopupKind) => 'uu_qn_bank_' + kind + '_shown_at';
const fallback = new Map<PopupKind, number>();

// Prefer the shared value so a reload or another tab sees the same cooldown.
export function popupDue(kind: PopupKind, now = Date.now()) {
  let last = fallback.get(kind);
  if (last === undefined) {
    try {
      const stored = localStorage.getItem(key(kind));
      if (stored) last = Number(stored);
    } catch { /* Storage may be disabled. */ }
  }
  return last === undefined || !Number.isFinite(last) || last > now || now - last >= DAY_MS;
}

export function markPopupShown(kind: PopupKind, now = Date.now()) {
  try {
    localStorage.setItem(key(kind), String(now));
    fallback.delete(kind);
  } catch {
    fallback.set(kind, now);
  }
}

export function resetAnnouncementTimer() {
  fallback.delete('announcement');
  try { localStorage.removeItem(key('announcement')); } catch { /* Memory only. */ }
}

export function nextPopup(announcementEnabled: boolean, installAvailable: boolean): PopupKind | null {
  if (announcementEnabled && popupDue('announcement')) return 'announcement';
  if (installAvailable && popupDue('install')) return 'install';
  return null;
}
