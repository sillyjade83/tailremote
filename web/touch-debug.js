// Deliberately session-local. Observe only surface touch pointers and the
// touch protocol, never keyboard events or arbitrary data-channel payloads.
export function installTouchDebug(stage, build) {
  if (new URLSearchParams(location.search).get('touchDebug') !== '1') return null;
  const panel = document.createElement('pre');
  panel.id = 'touchDebug';
  stage.parentElement.append(panel);
  const pointers = new Set();
  let lastPointer = 'none', sent, acked, last, host, result, epoch;
  let motion = '', started, elapsed;
  let scheduled = false;
  function draw() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      const label = document.querySelector('#mouseButton .modeLabel').textContent;
      panel.textContent = [
        build ? 'v' + build.version + ' ' + build.build : 'development',
        label + ' · epoch ' + epoch,
        'Surface ' + pointers.size + ' [' + [...pointers].join(',') + '] ' + lastPointer,
        motion && motion + ' · ' + elapsed + ' ms',
        'Sent ' + sent + ' · acked ' + acked + ' · ' + last,
        'Host ' + host,
        result,
      ].filter(Boolean).join('\n');
    });
  }
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
    stage.addEventListener(type, event => {
      if (event.pointerType !== 'touch') return;
      if (type === 'pointerdown') pointers.add(event.pointerId);
      if (type === 'pointerup' || type === 'pointercancel') pointers.delete(event.pointerId);
      lastPointer = type.slice(7) + ' #' + event.pointerId + ' ' +
        Math.round(event.clientX) + ',' + Math.round(event.clientY);
      draw();
    }, { passive: true });
  }
  window.addEventListener('blur', () => { pointers.clear(); draw(); });
  document.getElementById('mouseButton').addEventListener('click', draw);
  function reset() {
    sent = acked = 0;
    motion = '';
    epoch = last = host = '—';
    result = 'Waiting for host';
    pointers.clear();
    draw();
  }
  reset();
  return {
    reset,
    motion(peak, radius) {
      const state = !radius ? 'off' : peak <= radius ? 'anchored' : 'moving';
      motion = 'Peak ' + peak.toFixed(1) + ' / ' + radius + ' CSS px · ' + state;
      draw();
    },
    sent(event) {
      if (event.action === 'down') {
        motion = '';
        started = performance.now();
      }
      elapsed = Math.round(performance.now() - started);
      sent++;
      last = event.action + ' #' + event.id + ' ' + event.x.toFixed(3) + ',' + event.y.toFixed(3);
      draw();
    },
    receive(message) {
      if (message.epoch != null) epoch = message.epoch;
      if (message.type === 'InputCapabilities') {
        result = !message.nativeTouch ? (message.touchReason || 'Unavailable') + ' · Win32 ' + (message.touchError ?? '—')
          : message.touchDebug ? 'Ready' : 'Host has no touch diagnostics';
      } else if (message.type === 'TouchGeometry') {
        result = 'Geometry changed';
      } else {
        if (message.type === 'TouchResult') acked++;
        host = 'received ' + message.received + ' · accepted ' + message.accepted +
          ' · active ' + (message.active >= 0 ? '#' + message.active : 'none');
        result = 'seq ' + message.seq + ' · ' + message.x + ',' + message.y +
          ' · ' + (message.type === 'TouchResult' ? 'injected' : message.error + ' Win32 ' + message.win32);
      }
      draw();
    },
    close() {
      pointers.clear();
      result = 'Disconnected';
      draw();
    },
  };
}
