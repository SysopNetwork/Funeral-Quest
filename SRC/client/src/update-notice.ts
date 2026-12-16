// 26.11.26.6 01:22AM
/**
 * "A new version is ready" notice for the browser front ends (game client and admin panel).
 * Every server response carries X-FQ-Build; when it differs from the build this page was loaded
 * from, the page shows one small bar with a Reload button. It never reloads by itself, so
 * nothing a player is typing is lost.
 */
let shown = false;

export function checkBuild(serverBuild: string | null, ownBuild: string): void {
  if (shown || !serverBuild || serverBuild === ownBuild) return;
  shown = true;
  const bar = document.createElement('div');
  bar.className = 'update-notice';
  bar.setAttribute('role', 'status');
  const text = document.createElement('span');
  text.textContent = 'A new version of Funeral Quest is ready.';
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Reload';
  button.addEventListener('click', () => location.reload());
  const later = document.createElement('button');
  later.type = 'button';
  later.className = 'later';
  later.textContent = 'Later';
  later.setAttribute('aria-label', 'Dismiss: reload later');
  later.addEventListener('click', () => bar.remove());
  bar.append(text, button, later);
  document.body.append(bar);
}

/** Asks the server which build it runs (used when the live connection comes back after a restart). */
export async function pollBuild(url: string, ownBuild: string): Promise<void> {
  try {
    const res = await fetch(url, { cache: 'no-store', credentials: 'same-origin' });
    checkBuild(res.headers.get('x-fq-build'), ownBuild);
  } catch { /* offline: try again on the next request */ }
}
