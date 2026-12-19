// An app added to the home screen can stay open for days, so it would keep showing an old version.
// When the app comes back to the screen, or every 30 minutes, this asks the server which version is
// current. Signed out, it reloads at once. Signed in, it shows a bar to tap, so nothing being typed is lost.

const CHECK_EVERY = 30 * 60 * 1000;

function currentBuild() {
  const tag = document.querySelector('script[type="module"][src*="/assets/"]');
  return tag ? new URL(tag.src, window.location.href).pathname : null;
}

async function latestBuild() {
  const res = await fetch('/', { cache: 'no-store', headers: { Accept: 'text/html' } });
  if (!res.ok) return null;
  const html = await res.text();
  const match = /src="(\/assets\/[^"]+\.js)"/.exec(html);
  return match ? match[1] : null;
}

function showBar() {
  if (document.getElementById('update-bar')) return;
  const bar = document.createElement('button');
  bar.id = 'update-bar';
  bar.type = 'button';
  bar.className = 'update-bar';
  bar.textContent = 'A new version of the app is ready. Tap to update.';
  bar.addEventListener('click', () => window.location.reload());
  document.body.appendChild(bar);
}

let checking = false;
async function check() {
  if (checking || document.visibilityState !== 'visible') return;
  checking = true;
  try {
    const now = currentBuild();
    const latest = await latestBuild();
    if (now && latest && now !== latest) {
      let signedIn = false;
      try {
        signedIn = Boolean(window.localStorage.getItem('cc_token'));
      } catch {
        /* no storage */
      }
      if (signedIn) showBar();
      else window.location.reload();
    }
  } catch {
    /* offline: try again later */
  } finally {
    checking = false;
  }
}

export function watchForUpdates() {
  document.addEventListener('visibilitychange', check);
  window.addEventListener('focus', check);
  window.addEventListener('pageshow', check);
  setInterval(check, CHECK_EVERY);
}

// Called after signing in or out, when a reload loses nothing.
export async function updateIfNewer() {
  try {
    const now = currentBuild();
    const latest = await latestBuild();
    if (now && latest && now !== latest) window.location.reload();
  } catch {
    /* offline */
  }
}
