import { setFollowHostMute } from './audio.js';
import { av1Available, av1DecodeInfo } from './codec.js';
import { maxTouchDeadZone } from './input-touch.js';
import { api } from './api.js';
import { av1LevelLabel, av1RateReport, av1Rates, customAv1Rate, measuredFps } from './video-quality.js';
import { displayModeControls, getDisplayModeVersion, viewerMatchTarget, windowsDisplayModes } from './display-mode.js';
import { t } from './i18n.js';

const $ = (id) => document.getElementById(id);

export function formatNetworkPath(path) {
  if (!path) return '';
  if (path === 'direct') return 'Direct';
  if (path.startsWith('relay:')) {
    const region = path.slice(6).trim();
    return region ? 'DERP (' + region + ')' : 'DERP';
  }
  return '';
}

function el(tag, text, css) {
  const n = document.createElement(tag);
  if (text) n.textContent = text;
  if (css) n.className = css;
  return n;
}

function segmentedField(parent, label, choices, selected, onChange) {
  const row = el('div', null, 'field');
  const group = el('div', null, 'segmented');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  const buttons = [];
  for (const [value, title] of choices) {
    const button = el('button', title);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(value === selected));
    button.onclick = () => {
      for (const item of buttons) item.setAttribute('aria-pressed', String(item === button));
      onChange(value);
    };
    buttons.push(button);
    group.append(button);
  }
  row.append(el('span', label), group);
  parent.append(row);
  return row;
}

function selectField(parent, label, choices, selected, onChange) {
  const row = el('label', null, 'field');
  const select = el('select');
  for (const [value, title] of choices) select.add(new Option(title, value));
  select.value = selected;
  select.onchange = () => onChange(select.value);
  row.append(el('span', label), select);
  parent.append(row);
  return row;
}

export function installPanels({
  debugVideo,
  refreshTouchMode,
  panel,
  toolbar,
  stage,
  zoom,
  touchViewer,
  phoneViewer = false,
  iphoneViewer = false,
  input,
  getHost,
  setHost,
  getDisplay,
  setDisplay,
  getPrefs,
  getCurrent,
  save,
  streamMode,
  selectDisplay,
  beginSelection,
  getSelectionGeneration,
  isSelectionCurrent,
  connect,
  load,
  refreshBadges,
  refreshHud,
  scheduleHide,
  clearHideTimer,
  showToast,
}) {
  const content = $('panelContent');
  let activeTrigger = null;
  let statTimer = null;
  let streamUpdates = Promise.resolve();
  let disposeModes = () => {};
  let syncDataSaverUi = null;
  let syncOpenDisplayPanel = null;
  let creatingVirtualDisplay = false;

  function closePanel() {
    if (!panel.open) return;
    disposeModes();
    panel.close();
  }

  function openPanel(title, trigger) {
    if (!getPrefs() || !getDisplay()) return false;
    if (panel.open && activeTrigger === trigger) {
      closePanel();
      return false;
    }
    if (activeTrigger) activeTrigger.setAttribute('aria-expanded', 'false');
    clearInterval(statTimer);
    input.releaseAll();
    disposeModes();
    syncDataSaverUi = null;
    syncOpenDisplayPanel = null;
    content.replaceChildren();
    $('viewerVersion').hidden = trigger !== $('qualityButton');
    panel.setAttribute('aria-label', title);
    activeTrigger = trigger || null;
    if (activeTrigger) activeTrigger.setAttribute('aria-expanded', 'true');
    if (!panel.open) panel.show();
    clearHideTimer();
    return true;
  }

  panel.addEventListener('close', () => {
    if (panel.open) return;
    disposeModes();
    syncDataSaverUi = null;
    syncOpenDisplayPanel = null;
    clearInterval(statTimer);
    if (activeTrigger) {
      activeTrigger.setAttribute('aria-expanded', 'false');
      activeTrigger = null;
    }
    if (!input.isEditingText()) stage.focus({ preventScroll: true });
    scheduleHide();
  });
  document.addEventListener('pointerdown', (e) => {
    if (!panel.open) return;
    if (panel.contains(e.target) || toolbar.contains(e.target)) return;
    closePanel();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && panel.open) {
      e.preventDefault();
      closePanel();
    }
  });

  $('displayButton').onclick = async () => {
    if (!openPanel(t('toolbar.display'), $('displayButton'))) return;
    const listBox = el('div', null, 'displaySection');
    content.append(listBox);

    const hostSnapshot = getHost();
    const clearDisplayError = () => listBox.querySelectorAll('.displayError').forEach((n) => n.remove());
    const showDisplayError = (msg) => {
      clearDisplayError();
      listBox.append(el('p', msg, 'sub displayError'));
    };

    const renderDisplayList = (hostData) => {
      const nodes = [el('div', t('panel.displays'), 'sectionLabel first')];
      const activeDisplay = getDisplay();
      for (const d of hostData.displays || []) {
        const isCurrent = d.id === activeDisplay?.id;
        const row = el('div', null, 'displayRow' + (isCurrent ? ' active' : ''));
        const main = el('button', null, 'displayRowMain');
        main.type = 'button';
        main.disabled = isCurrent;
        main.setAttribute('aria-pressed', isCurrent ? 'true' : 'false');
        const check = el('span', isCurrent ? '✓' : '', 'rowCheck');
        check.setAttribute('aria-hidden', 'true');
        const info = el('span', null, 'rowInfo');
        const scaleText = Number((d.pixelWidth / d.width).toFixed(2)) + '×';
        info.append(
          el('span', d.name, 'rowTitle'),
          el('span', `${d.width} × ${d.height} · ${scaleText}`, 'rowMeta'),
        );
        main.append(check, info);
        main.onclick = () => {
          if (d.id === getDisplay()?.id) return;
          closePanel();
          selectDisplay(d, true);
        };

        const actions = el('div', null, 'displayRowActions');
        const link = el('a', '↗', 'rowIconBtn');
        link.href = '/display/' + encodeURIComponent(d.id);
        link.target = '_blank';
        link.rel = 'noopener';
        link.title = t('panel.openNewTab');
        link.setAttribute('aria-label', t('panel.openNamedNewTab', { name: d.name }));
        actions.append(link);

        if (d.isVirtual) {
          const remove = el('button', '×', 'rowIconBtn danger');
          remove.type = 'button';
          remove.title = t('panel.removeVirtual');
          remove.setAttribute('aria-label', t('panel.removeVirtual'));
          remove.onclick = async () => {
            clearDisplayError();
            remove.disabled = true;
            const removalGeneration = getSelectionGeneration();
            try {
              await api('/api/displays/' + encodeURIComponent(d.id), 'DELETE');
              if (!isSelectionCurrent(removalGeneration)) return;
              closePanel();
              if (getDisplay()?.id === d.id) {
                const refreshed = await api('/api/status');
                if (!isSelectionCurrent(removalGeneration)) return;
                setHost(refreshed);
                const fallback = refreshed.displays.find((item) => item.primary) || refreshed.displays[0];
                if (fallback) await selectDisplay(fallback, true);
                else {
                  history.replaceState(null, '', '/');
                  await load();
                }
              }
            } catch (error) {
              remove.disabled = false;
              showDisplayError(error.message);
            }
          };
          actions.append(remove);
        }
        row.append(main, actions);
        nodes.push(row);
      }

      if (hostData.virtualDisplays !== false && !(hostData.displays || []).some((d) => d.isVirtual)) {
        const add = el('button', t('panel.addVirtualRow'), 'addVirtualRow');
        add.type = 'button';
        add.title = t('panel.addVirtualTitle');
        add.disabled = creatingVirtualDisplay;
        add.onclick = async () => {
          if (creatingVirtualDisplay) return;
          clearDisplayError();
          creatingVirtualDisplay = true;
          add.disabled = true;
          const creationGeneration = beginSelection();
          closePanel();
          const driverHintTimer =
            hostData.platform === 'windows' && showToast
              ? setTimeout(() => {
                  if (isSelectionCurrent(creationGeneration)) showToast(t('panel.addingVirtualDriver'), 8000);
                }, 1000)
              : null;
          try {
            const created = await api('/api/displays', 'POST', viewerMatchTarget(hostData.platform));
            if (!isSelectionCurrent(creationGeneration)) return;
            await selectDisplay(created, true, creationGeneration);
          } catch (error) {
            if (!isSelectionCurrent(creationGeneration)) return;
            if (showToast) showToast(error.message, 5000);
            else showDisplayError(error.message);
          } finally {
            creatingVirtualDisplay = false;
            if (driverHintTimer) clearTimeout(driverHintTimer);
            const activeAdd = content.querySelector('.addVirtualRow');
            if (activeAdd) activeAdd.disabled = false;
          }
        };
        nodes.push(add);
      }
      listBox.replaceChildren(...nodes);
    };

    // Render cached displays immediately on open.
    renderDisplayList(hostSnapshot);

    if (iphoneViewer) {
      const alignment = selectField(content, t('panel.verticalAlignment'), [
        ['top', t('panel.alignTop')],
        ['center', t('panel.alignCenter')],
        ['bottom', t('panel.alignBottom')],
      ], zoom.verticalAlignment, value => {
        zoom.setVerticalAlignment(value);
        getPrefs().verticalAlignment = zoom.verticalAlignment;
        save();
      });
      alignment.classList.add('verticalAlignment');
    }

    const showModes = !phoneViewer && hostSnapshot.displayModes !== false;
    let modeHost = null;
    const renderModeControls = (hostData) => {
      if (!modeHost || !showModes) return;
      disposeModes();
      modeHost.replaceChildren();
      const generation = getSelectionGeneration();
      const modeChanged = (updated, applied) => {
        if (!isSelectionCurrent(generation) || getDisplay()?.id !== updated.id) return;
        const currentHost = getHost();
        if (currentHost?.displays) {
          setHost({
            ...currentHost,
            displays: currentHost.displays.map((d) => (d.id === updated.id ? updated : d)),
          });
        }
        setDisplay(updated);
        refreshBadges();
        if (!touchViewer && getPrefs()) zoom.setViewMode(getPrefs().view);
        if (listBox.isConnected) {
          const activeMeta = listBox.querySelector('.displayRow.active .rowMeta');
          if (activeMeta) {
            const scaleText = Number((updated.pixelWidth / updated.width).toFixed(2)) + '×';
            activeMeta.textContent = `${updated.width} × ${updated.height} · ${scaleText}`;
          }
        } else if (applied) {
          syncOpenDisplayPanel?.(updated);
        }
        const connState = getCurrent()?.pc?.connectionState;
        const reprobe = customAv1Rate(getPrefs()) && getPrefs().fps !== 30;
        if (applied && (reprobe || updated.reconnectRequired || !getCurrent()?.id ||
            connState === 'failed' || connState === 'disconnected' || connState === 'closed')) return connect();
      };
      if (hostData.platform === 'windows') {
        disposeModes = windowsDisplayModes(modeHost, getDisplay(), modeChanged, () => getCurrent()?.id);
      } else {
        disposeModes = displayModeControls(modeHost, getDisplay().id, modeChanged, hostData);
      }
    };
    syncOpenDisplayPanel = (updated) => {
      if (!listBox.isConnected || getDisplay()?.id !== updated.id) return;
      const activeMeta = listBox.querySelector('.displayRow.active .rowMeta');
      if (activeMeta) {
        const scaleText = Number((updated.pixelWidth / updated.width).toFixed(2)) + '×';
        activeMeta.textContent = `${updated.width} × ${updated.height} · ${scaleText}`;
      }
      if (!modeHost?.querySelector('fieldset:disabled')) renderModeControls(getHost());
    };
    if (!touchViewer || showModes) {
      content.append(el('div', null, 'panelDivider'));

      const controlsBox = el('div', null, 'controlsSection');
      content.append(controlsBox);
      if (!touchViewer) {
        segmentedField(
          controlsBox,
          t('panel.scale'),
          [
            ['fit', t('panel.fit')],
            ['actual', t('panel.actual')],
          ],
          zoom.viewMode,
          (mode) => {
            const prefs = getPrefs();
            if (!prefs) return;
            prefs.view = mode;
            save();
            zoom.setViewMode(mode);
          },
        );
      }
      if (showModes) {
        modeHost = el('div', null, 'modeHost');
        controlsBox.append(modeHost);
        renderModeControls(hostSnapshot);
      }
    }
    const generation = getSelectionGeneration();
    const listSignature = (h) =>
      JSON.stringify([
        h.virtualDisplays !== false,
        (h.displays || []).map((d) => [d.id, d.name, d.width, d.height, d.pixelWidth, d.pixelHeight, Boolean(d.isVirtual), Boolean(d.canRestore)]),
      ]);
    const initialSignature = listSignature(hostSnapshot);

    const statusVersion = getDisplayModeVersion();
    let latestHost;
    try {
      latestHost = await api('/api/status');
      if (!isSelectionCurrent(generation) || !listBox.isConnected) return;
      if (statusVersion !== getDisplayModeVersion() || modeHost?.querySelector('fieldset:disabled')) return;
      setHost(latestHost);
    } catch (error) {
      if (listBox.isConnected) listBox.append(el('p', error.message, 'sub'));
      return;
    }
    const prevDisplay = getDisplay();
    if (!prevDisplay) return;
    const latestDisplay = (latestHost.displays || []).find((d) => d.id === prevDisplay.id);
    const displayChanged =
      latestDisplay &&
      (latestDisplay.width !== prevDisplay.width ||
        latestDisplay.height !== prevDisplay.height ||
        latestDisplay.pixelWidth !== prevDisplay.pixelWidth ||
        latestDisplay.pixelHeight !== prevDisplay.pixelHeight ||
        Boolean(latestDisplay.canRestore) !== Boolean(prevDisplay.canRestore) ||
        Boolean(latestDisplay.isVirtual) !== Boolean(prevDisplay.isVirtual));
    if (displayChanged) {
      setDisplay(latestDisplay);
      refreshBadges();
      if (!touchViewer) zoom.setViewMode(getPrefs().view);
    }
    if (listSignature(latestHost) !== initialSignature) {
      renderDisplayList(latestHost);
    }
    if (displayChanged) {
      renderModeControls(latestHost);
    }
  };

  function updateLiveStream(payload) {
    const session = getCurrent();
    streamUpdates = streamUpdates.then(async () => {
      if (getCurrent() !== session) return;
      await applyLiveStream(payload);
    });
  }

  async function applyLiveStream(payload) {
    const current = getCurrent();
    if (current?.id) {
      try {
        await api('/api/sessions/' + encodeURIComponent(current.id) + '/stream', 'POST', payload);
        if (current === getCurrent() && payload.videoQuality) current.sendRaw?.('request-keyframe');
        return;
      } catch {
      }
    }
    if (current !== getCurrent()) return;
    connect();
  }

  function setDataSaver(enabled) {
    const currentPrefs = getPrefs();
    if (!currentPrefs) return;
    currentPrefs.dataSaver = Boolean(enabled);
    const mode = streamMode(currentPrefs);
    const reprobe = currentPrefs.codec === 'AV1' && mode.fps !== currentPrefs.fps;
    currentPrefs.fps = mode.fps;
    save();
    refreshBadges();
    syncDataSaverUi?.(currentPrefs.dataSaver);
    if (reprobe) {
      // A different AV1 rate needs a fresh decoder probe and SDP level.
      closePanel();
      connect();
      return;
    }
    updateLiveStream({
      fps: mode.fps,
      ...(getHost()?.platform === 'windows' && { videoQuality: mode.videoQuality }),
      updateBitrate: true,
      maxBitrateMbps: mode.maxBitrateMbps,
    });
  }

  $('qualityButton').onclick = () => {
    if (!openPanel(t('toolbar.stream'), $('qualityButton'))) return;
    const prefs = getPrefs();
    const modeRow = segmentedField(
      content,
      t('panel.streamMode'),
      [
        ['auto', t('panel.auto')],
        ['saver', t('panel.dataSaver')],
      ],
      prefs.dataSaver ? 'saver' : 'auto',
      (value) => setDataSaver(value === 'saver'),
    );
    const modeButtons = [...modeRow.querySelectorAll('.segmented button')];
    let fpsRow;
    syncDataSaverUi = (isSaver) => {
      if (fpsRow) fpsRow.hidden = !customAv1Rate(prefs);
      if (modeButtons[0]) modeButtons[0].setAttribute('aria-pressed', String(!isSaver));
      if (modeButtons[1]) modeButtons[1].setAttribute('aria-pressed', String(Boolean(isSaver)));
    };
    content.append(el('p', t('panel.streamModeDesc'), 'sub'));
    if (getHost()?.platform === 'windows') {
      const supported = getHost().supportsFollowHostMute === true;
      const row = selectField(content, t('panel.followHostMute'), supported
        ? [['on', t('panel.on')], ['off', t('panel.off')]]
        : [['na', t('panel.muteUnavailable')]], supported ? 'on' : 'na', async value => {
          select.disabled = true;
          error.hidden = true;
          try {
            await setFollowHostMute(getCurrent(), value === 'on', getCurrent);
          } catch {
            error.hidden = false;
          } finally {
            syncMute();
          }
        });
      const error = el('p', t('panel.muteFailed'), 'sub');
      error.hidden = true;
      error.setAttribute('role', 'alert');
      content.append(error);
      const select = row.querySelector('select');
      select.id = 'followHostMute';
      function syncMute() {
        const session = getCurrent();
        select.disabled = !supported || !session?.id || Boolean(session.mutePending);
        if (supported) select.value = session?.followHostMute === false ? 'off' : 'on';
      }
      syncMute();
      // A previous panel may have closed before its POST completed.
      getCurrent()?.mutePending?.then(syncMute, syncMute);
      const available = av1Available(getHost());
      const codecRow = selectField(content, t('panel.codec'), [
        ['H264', 'H.264'], ['AV1', available ? 'AV1 · libaom (CPU)' : t('panel.av1Unavailable')],
      ], prefs.codec, value => {
        if ((value !== 'H264' && !(value === 'AV1' && available)) || prefs.codec === value) return;
        prefs.codec = value;
        prefs.fps = streamMode(prefs).fps;
        save();
        refreshBadges();
        closePanel();
        connect();
      });
      const codecSelect = codecRow.querySelector('select');
      codecSelect.id = 'videoCodec';
      codecSelect.options[1].disabled = !available;
      if (available) {
        const note = el('p', t('panel.av1Note'), 'sub');
        content.append(note);
        const probe = prefs.codec === 'AV1' ? Promise.resolve(getCurrent()?.av1Trace?.info)
          : av1DecodeInfo(getDisplay());
        probe.then(info => {
          if (info?.smooth != null && note.isConnected) note.textContent += ' ' + t('panel.av1Decode', {
            smooth: info.smooth ? '✓' : '✗', efficient: info.powerEfficient ? '✓' : '✗',
          });
        });
      }
      const qualityRow = selectField(content, t('panel.videoQuality'), [
        ['auto', t('panel.auto')], ['sharp', t('panel.sharp')], ['smooth', t('panel.smooth')],
      ], prefs.videoQuality, value => {
        prefs.videoQuality = value;
        // Selecting a quality target explicitly leaves the 3 Mbps saver cap.
        setDataSaver(false);
      });
      qualityRow.querySelector('select').id = 'videoQuality';
      if (prefs.codec === 'AV1') {
        fpsRow = selectField(content, t('panel.av1Fps'), av1Rates.map(rate => [String(rate), String(rate)]),
          String(prefs.av1Fps), value => {
            if (!customAv1Rate(prefs) || !av1Rates.includes(Number(value))) return;
            prefs.av1Fps = Number(value);
            setDataSaver(false);
          });
        fpsRow.querySelector('select').id = 'av1Fps';
        fpsRow.hidden = !customAv1Rate(prefs);
        const applied = getCurrent()?.appliedFps;
        if (applied && applied !== prefs.fps) {
          fpsRow.append(el('small', t('panel.av1Applied', { requested: prefs.fps, applied }), 'sub'));
        }
      }
    }
    if (touchViewer) {
      const pixels = el('button', zoom.pixelPerfect ? t('panel.fit') : t('panel.pixel'), 'panelActionBtn');
      pixels.type = 'button';
      pixels.onclick = () => {
        zoom.setPixelPerfect(!zoom.pixelPerfect);
        closePanel();
      };
      content.append(pixels);
    }
    segmentedField(
      content,
      t('panel.statsHud'),
      [
        ['off', t('panel.off')],
        ['on', t('panel.on')],
      ],
      prefs.hud ? 'on' : 'off',
      (v) => {
        const currentPrefs = getPrefs();
        if (!currentPrefs) return;
        currentPrefs.hud = v === 'on';
        save();
        refreshHud();
      },
    );
    if (touchViewer) {
      if (getHost()?.platform === 'windows') {
        const zones = Array.from({ length: maxTouchDeadZone + 1 }, (_, px) =>
          [String(px), px ? px + ' px' : t('panel.off')]);
        const zone = selectField(content, t('panel.touchDeadZone'), zones, String(prefs.touchDeadZone), value => {
          prefs.touchDeadZone = Number(value);
          save();
        });
        zone.querySelector('select').id = 'touchDeadZone';
        segmentedField(content, t('panel.secureMouse'), [['off', t('panel.off')], ['on', t('panel.on')]],
          prefs.secureMouse ? 'on' : 'off', v => {
            input.releaseAll();
            prefs.secureMouse = v === 'on';
            save();
            refreshTouchMode();
          });
      }
      content.append(el('h3', t('toolbar.trackpad')));
      const row = el('label', null, 'field');
      const delay = el('input');
      delay.type = 'range';
      delay.min = '200';
      delay.max = '600';
      delay.step = '10';
      delay.value = prefs.dragHoldMs;
      const value = el('span');
      const showDelay = () => { value.textContent = delay.value + ' ms'; };
      showDelay();
      delay.oninput = showDelay;
      delay.onchange = () => {
        prefs.dragHoldMs = delay.valueAsNumber;
        save();
      };
      row.append(el('span', t('panel.dragHold')), delay, value);
      content.append(row);
      segmentedField(content, t('panel.tapDrag'), [['off', t('panel.off')], ['on', t('panel.on')]],
        prefs.tapDrag ? 'on' : 'off', v => {
          prefs.tapDrag = v === 'on';
          save();
        });
    }
    if (getHost()?.platform === 'windows') {
      const cadBtn = el('button', t('panel.sendCad'), 'panelActionBtn');
      cadBtn.type = 'button';
      cadBtn.onclick = () => {
        input?.sendSas?.();
        closePanel();
      };
      content.append(cadBtn);
    }
    const details = el('details');
    const summary = el('summary', t('panel.advanced'));
    details.append(summary);
    const readings = el('dl', null, 'readings');
    function reading(label) {
      const value = el('dd', 'Waiting for media…');
      readings.append(el('dt', label), value);
      return value;
    }
    const sender = reading('Host Encoder');
    const receiver = reading('Browser Decoder');
    const av1 = prefs.codec === 'AV1' ? reading('AV1 FPS · Selected → sent → host ceiling') : null;
    let trial;
    if (av1) {
      av1.id = 'av1RateReport';
      if (debugVideo) {
        trial = el('button', 'Test 60 fps once (reconnect)', 'panelActionBtn');
        trial.type = 'button';
        trial.id = 'av1Trial';
        trial.hidden = true;
        trial.onclick = () => {
          if (trial.hidden || previousSession !== getCurrent() || !customAv1Rate(getPrefs())) return;
          closePanel();
          connect(false, { test60: true });
        };
        details.append(trial);
      }
    }
    const network = reading('Connection');
    const relayFixRow = el('dd', null, 'relay-fix-row');
    relayFixRow.hidden = true;
    const relayFixBtn = el('button', t('panel.relayFixAction'), 'relay-fix-btn');
    relayFixBtn.type = 'button';
    let relayCopyTimer = null;
    relayFixBtn.onclick = async () => {
      const path = formatNetworkPath(lastNetworkPath) || 'DERP';
      const detail = lastRttText ? ' (' + lastRttText + ')' : '';
      const host = getHost().name || 'this host';
      const prompt = t('panel.relayFixPrompt', { path, detail, host });
      try {
        await navigator.clipboard.writeText(prompt);
      } catch {
        const ta = document.createElement('textarea');
        ta.value = prompt;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.append(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      relayFixBtn.textContent = t('panel.relayFixCopied');
      clearTimeout(relayCopyTimer);
      relayCopyTimer = setTimeout(() => {
        relayFixBtn.textContent = t('panel.relayFixAction');
      }, 1800);
    };
    relayFixRow.append(relayFixBtn);
    readings.append(relayFixRow);
    details.append(readings);
    content.append(details);
    const wakeablePeers = getHost()?.wakeablePeers;
    if (Array.isArray(wakeablePeers) && wakeablePeers.length > 0) {
      const wolSection = el('div', null, 'wolSection');
      wolSection.append(el('div', t('wol.section'), 'wolTitle'));
      const wolList = el('div', null, 'wolList');
      const formatLastSeen = (raw) => {
        if (!raw || typeof raw !== 'string') return '';
        const ts = Date.parse(raw);
        if (!Number.isFinite(ts) || new Date(ts).getUTCFullYear() < 2000) return '';
        const elapsed = Math.max(0, Math.floor((Date.now() - ts) / 1000));
        if (elapsed < 60) return t('time.justNow');
        if (elapsed < 3600) return t('time.minAgo', { n: Math.floor(elapsed / 60) });
        if (elapsed < 86400) return t('time.hourAgo', { n: Math.floor(elapsed / 3600) });
        return t('time.dayAgo', { n: Math.floor(elapsed / 86400) });
      };
      for (const peer of wakeablePeers) {
        if (!peer?.mac) continue;
        const row = el('div', null, 'wolRow');
        const info = el('div', null, 'wolInfo');
        const rel = formatLastSeen(peer.lastSeen);
        const meta = rel ? `${t('wol.offline')} · ${rel}` : t('wol.offline');
        info.append(el('span', peer.name || peer.mac, 'wolName'), el('span', meta, 'wolMeta'));
        const btn = el('button', t('wol.wake'), 'wolBtn');
        btn.type = 'button';
        btn.onclick = async () => {
          btn.disabled = true;
          try {
            const payload = { mac: peer.mac };
            if (peer.broadcast) payload.broadcast = peer.broadcast;
            const res = await api('/api/wake', 'POST', payload);
            const via = res?.via || getHost()?.name || '';
            if (showToast) showToast(t('wol.sentVia', { host: via }), 4000);
          } catch (error) {
            if (showToast) showToast(error?.message || t('wol.failed'), 5000);
          } finally {
            btn.disabled = false;
          }
        };
        row.append(info, btn);
        wolList.append(row);
      }
      if (wolList.childElementCount > 0) {
        wolSection.append(wolList);
        content.append(wolSection);
      }
    }
    let previousSession, previousSender, previousReceiver, sampling;
    let lastNetworkPath = '';
    let lastRttText = '';
    let lastMbpsText = '';
    const renderNetwork = () => {
      network.textContent = join(formatNetworkPath(lastNetworkPath), lastRttText, lastMbpsText) || 'Waiting for network…';
      relayFixRow.hidden = !lastNetworkPath.startsWith('relay:');
    };
    const join = (...values) => values.filter(Boolean).join(' · ');
    const isVisible = (session) =>
      document.visibilityState === 'visible' &&
      session === getCurrent() &&
      panel.open &&
      details.open &&
      details.isConnected;

    function mediaReadout(record, implementation, efficient, timeKey, frameKey, previous) {
      const count = record[frameKey] - (previous?.[frameKey] ?? 0);
      const seconds = record[timeKey] - (previous?.[timeKey] ?? 0);
      return join(
        record[implementation],
        record[efficient] === true && 'HW',
        record[implementation] === 'av1_libaom' && 'CPU',
        record[implementation] === 'av1_libaom' && record.captureFps && '≤' + record.captureFps + ' fps',
        Number.isInteger(record.av1LevelIdx) &&
          'L' + av1LevelLabel(record.av1LevelIdx) + (record.av1Compatibility ? ' compat' : ' normal'),
        record.captureWidth && record.captureHeight &&
          'source ' + record.captureWidth + ' × ' + record.captureHeight,
        record.frameWidth && record.frameHeight && record.frameWidth + ' × ' + record.frameHeight,
        !av1 && Number.isFinite(record.framesPerSecond) && Math.round(record.framesPerSecond) + ' fps',
        count > 0 && seconds >= 0 && `${((seconds * 1000) / count).toFixed(1)} ms/f`,
      );
    }
    async function readSender(session) {
      const record = await api('/api/sessions/' + encodeURIComponent(session.id) + '/stats');
      if (!isVisible(session)) return;
      sender.textContent =
        mediaReadout(
          record,
          'encoderImplementation',
          'powerEfficientEncoder',
          'totalEncodeTime',
          'framesEncoded',
          previousSender,
        ) || 'Waiting for encoder…';
      lastNetworkPath = record.networkPath || '';
      renderNetwork();
      const fps = av1 && measuredFps(record, previousSender, 'framesEncoded', 'sampleMs');
      previousSender = record;
      return fps;
    }
    async function readReceiver(session) {
      const report = await session.pc.getStats();
      if (session !== getCurrent() || !panel.open || !details.isConnected) return;
      const inbound = [...report.values()].find(
        (r) => r.type === 'inbound-rtp' && r.kind === 'video',
      );
      if (!inbound) return;
      const codec = report.get(inbound.codecId)?.mimeType?.split('/')[1];
      if (!details.open) return;
      const pair = report.get(report.get(inbound.transportId)?.selectedCandidatePairId);
      const dt = previousReceiver ? (inbound.timestamp - previousReceiver.timestamp) / 1000 : 0;
      const bits = (inbound.bytesReceived - previousReceiver?.bytesReceived) * 8;
      receiver.textContent = join(
        codec,
        mediaReadout(
          inbound,
          'decoderImplementation',
          'powerEfficientDecoder',
          'totalDecodeTime',
          'framesDecoded',
          previousReceiver,
        ),
        Number.isFinite(inbound.framesDropped) && `dropped ${inbound.framesDropped}`,
      );
      lastRttText = Number.isFinite(pair?.currentRoundTripTime)
        ? `${Math.round(pair.currentRoundTripTime * 1000)} ms RTT`
        : '';
      lastMbpsText = dt > 0 && bits >= 0 ? (bits / 1e6 / dt).toFixed(1) + ' Mbps' : '';
      renderNetwork();
      const fps = av1 && measuredFps(inbound, previousReceiver, 'framesDecoded', 'timestamp');
      previousReceiver = inbound;
      return fps;
    }
    async function sample() {
      const session = getCurrent();
      if (sampling || !session?.id || !isVisible(session)) return;
      if (session !== previousSession) {
        previousSession = session;
        previousReceiver = previousSender = null;
        lastNetworkPath = lastRttText = lastMbpsText = '';
      }
      sampling = true;
      const results = await Promise.allSettled([readSender(session), readReceiver(session)]);
      if (isVisible(session)) {
        if (av1) {
          const host = results[0].status === 'fulfilled' ? previousSender : null;
          const report = av1RateReport(session, host, results[0].value, results[1].value);
          if (report) {
            av1.textContent = [report.path, 'Reason · ' + report.reason, 'Probe · ' + report.probe,
              'Display · ' + report.limits, report.measured].join('\n');
          } else av1.textContent = '—';
          if (trial) trial.hidden = !report?.canTest60;
        }
        for (const [i, result] of results.entries()) {
          if (result.status === 'rejected')
            [sender, receiver][i].textContent = result.reason?.message || String(result.reason);
        }
      }
      sampling = false;
    }
    details.ontoggle = () => {
      clearInterval(statTimer);
      if (av1) previousSender = previousReceiver = null;
      if (!details.open) return;
      sample();
      statTimer = setInterval(sample, 1000);
    };
    const current = getCurrent();
    if (current) readReceiver(current).catch((error) => (receiver.textContent = error.message));
  };

  return { closePanel, setDataSaver };
}
