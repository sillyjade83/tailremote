import { t } from './i18n.js';

// Build metadata never establishes ordering. Compare decimal strings by
// length first so even identifiers larger than Number.MAX_SAFE_INTEGER work.
function parse(value) {
  if (typeof value !== 'string' || value.length > 128) return null;
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(value);
  if (!match) return null;
  const pre = match[4]?.split('.') || [];
  if (pre.some(id => /^0\d+$/.test(id))) return null;
  return { core: match.slice(1, 4), pre };
}

function compare(a, b) {
  const an = /^\d+$/.test(a), bn = /^\d+$/.test(b);
  if (an !== bn) return an ? -1 : 1;
  if (an && a.length !== b.length) return a.length - b.length;
  return a === b ? 0 : a > b ? 1 : -1;
}

export function newer(candidate, current) {
  const a = parse(candidate), b = parse(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    const order = compare(a.core[i], b.core[i]);
    if (order) return order > 0;
  }
  if (!a.pre.length || !b.pre.length) return !a.pre.length && !!b.pre.length;
  for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i++) {
    const order = compare(a.pre[i], b.pre[i]);
    if (order) return order > 0;
  }
  return a.pre.length > b.pre.length;
}

const id = info => info.version + '+' + info.build;
const label = info => 'v' + info.version + ' · ' + info.build;
const valid = info => info?.channel === 'custom-ui' && parse(info.version) && /^[a-f0-9]{16}$/.test(info.build);
const pendingKey = 'tailremote.pendingViewer';

async function retireLegacyWorker() {
  if (window.caches) {
    const names = await caches.keys();
    await Promise.all(names.filter(name => /^tailremote(?:[-_:]|$)/i.test(name)).map(name => caches.delete(name)));
  }
  if (!navigator.serviceWorker) return;
  const registration = await navigator.serviceWorker.getRegistration('/');
  if (!registration?.active || registration.scope !== location.origin + '/') return;
  const script = new URL(registration.active.scriptURL);
  if (['/sw.js', '/service-worker.js'].includes(script.pathname)) await registration.update();
}

export function verifyViewer(running) {
  retireLegacyWorker().catch(error => console.warn('Worker retirement', error));
  if (!running) return true;
  console.info('TailRemote custom-ui', label(running));
  const url = new URL(location.href);
  const expected = sessionStorage.getItem(pendingKey);
  const htmlBuild = document.querySelector('meta[name="tailremote-build"]')?.content;
  const target = url.searchParams.get('tr_build');
  // If a deployment advanced again while the tab was asleep, a later
  // verified release may supersede the pending target. Equal versions may not.
  const superseded = expected && newer(running.version, expected.split('+')[0]);
  const previous = sessionStorage.getItem('tailremote.lastViewer');
  const missed = (target && target !== running.build) || (expected && expected !== id(running));
  if (htmlBuild !== running.build || (missed && !superseded) || newer(previous, running.version)) {
    // Never start a mixed or downgraded viewer. No automatic reload loop.
    document.body.textContent = t('update.failed') + ' ' + label(running) + ' / ' + (expected || target || previous || htmlBuild);
    return false;
  }
  sessionStorage.setItem('tailremote.lastViewer', running.version);
  if (expected) {
    console.info('TailRemote viewer update verified', id(running));
    sessionStorage.removeItem(pendingKey);
  }
  if (target) {
    url.searchParams.delete('tr_build');
    history.replaceState(history.state, '', url);
  }
  document.getElementById('viewerVersion').textContent = 'TailRemote custom-ui ' + label(running);
  return true;
}

export function watchViewer(running, notify, release) {
  if (!running) return () => {};
  const button = document.getElementById('updateButton');
  const dialog = document.getElementById('viewerUpdate');
  const accept = dialog.querySelector('.updatePrimary');
  let offered, announced, warning, generation = 0;

  function warn(message) {
    if (warning !== message) notify(message);
    warning = message;
  }

  async function discover() {
    const response = await fetch('/version.json', {
      cache: 'no-store',
      headers: { 'X-TailRemote-Viewer': id(running) },
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 404) return null; // Pre-handshake host
    if (!response.ok) throw new Error('Viewer version unavailable');
    const next = await response.json();
    const host = response.headers.get('X-TailRemote-Host');
    if (!valid(next)) throw new Error('Invalid viewer identity');
    if (host && host !== id(next)) {
      warn(t('update.mismatch') + ' ' + host + ' / ' + label(next));
      return null;
    }
    return next;
  }

  function show() {
    if (!offered || dialog.open) return;
    release();
    dialog.querySelector('.updateVersion').textContent = 'v' + offered.version;
    dialog.querySelector('.updateNotes').textContent = label(running) + ' → ' + label(offered);
    button.setAttribute('aria-expanded', 'true');
    dialog.showModal();
  }

  function hide() {
    offered = null;
    button.hidden = true;
    dialog.close();
  }

  async function check() {
    if (document.hidden || accept.disabled) return;
    const current = ++generation;
    try {
      const next = await discover();
      if (current !== generation) return;
      if (!next || !newer(next.version, running.version)) {
        hide();
        if (next && id(next) !== id(running)) warn(t('update.mismatch') + ' ' + label(running) + ' / ' + label(next));
        return;
      }
      offered = next;
      button.hidden = false;
      if (announced !== id(next)) {
        announced = id(next);
        dialog.close();
        show();
      }
    } catch (error) {
      if (current !== generation) return;
      hide();
      console.warn('Viewer version check', error);
      warn(t('update.failed'));
    }
  }

  accept.onclick = async () => {
    if (!offered || accept.disabled) return;
    accept.disabled = true;
    ++generation;
    try {
      const next = await discover();
      if (!next || id(next) !== id(offered) || !newer(next.version, running.version)) throw new Error('Offer changed');
      const url = new URL(location.href);
      url.searchParams.set('tr_build', next.build);
      const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      const html = new DOMParser().parseFromString(await response.text(), 'text/html');
      if (!response.ok || html.querySelector('meta[name="tailremote-build"]')?.content !== next.build ||
          !html.querySelector('script[src="/app.js?build=' + next.build + '"]')) throw new Error('Stale viewer document');
      const entry = await fetch('/app.js?build=' + next.build, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!entry.ok || !(await entry.text()).includes(next.build)) throw new Error('Stale viewer script');
      sessionStorage.setItem(pendingKey, id(next));
      location.replace(url);
    } catch (error) {
      hide();
      accept.disabled = false;
      console.warn('Viewer update', error);
      notify(t('update.failed'));
    }
  };
  button.onclick = show;
  dialog.onclose = () => button.setAttribute('aria-expanded', 'false');
  window.addEventListener('focus', check);
  window.addEventListener('pageshow', check);
  document.addEventListener('visibilitychange', check);
  setInterval(check, 60000);
  check();
  return update => {
    if (update?.current && (update.current !== running.version || (update.build && update.build !== running.build))) {
      warn(t('update.mismatch') + ' ' + label(running) + ' / v' + update.current + (update.build ? ' · ' + update.build : ''));
    }
  };
}
