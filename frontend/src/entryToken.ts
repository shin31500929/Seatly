const KEY = 'seatly.entry';

/**
 * The in-store QR code opens the app with `?entry=<token>`. Keep the token for this
 * browser session and strip it from the address bar so it isn't shared by accident.
 */
export function captureEntryTokenFromUrl(): void {
  const url = new URL(window.location.href);
  const token = url.searchParams.get('entry');
  if (!token) return;
  sessionStorage.setItem(KEY, token);
  url.searchParams.delete('entry');
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
}

export function getEntryToken(): string {
  return sessionStorage.getItem(KEY) ?? '';
}

export function saveEntryToken(token: string): void {
  sessionStorage.setItem(KEY, token);
}
