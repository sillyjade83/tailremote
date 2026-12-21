// Only the video moves. The same cached rectangle maps local input to the remote desktop.
export function createZoom(stage, video) {
  let viewport, frame, baseWidth, baseHeight, savedZoom = null;
  let pixelPerfect = false;
  let verticalAlignment = 'center';
  // The keyboard can make a portrait stage wider than it is tall.
  const portrait = matchMedia('(orientation: portrait)');
  let scale = 1,
    maxScale = 1,
    dpr = 1,
    sourceWidth = 0,
    sourceHeight = 0,
    keyboard = null;

  function offset(start, viewLength, imageLength) {
    return imageLength <= viewLength
      ? (viewLength - imageLength) / 2
      : Math.max(viewLength - imageLength, Math.min(0, start));
  }

  // The stage already ends at the top of the deck. Only move the
  // video, keeping the cached input transform identical to what is drawn.
  function reveal(start, fraction, size, length) {
    if (!Number.isFinite(fraction) || size <= length) return start;
    const margin = Math.min(36, length / 4);
    const point = start + fraction * size;
    return offset(start + Math.max(margin, Math.min(length - margin, point)) - point, length, size);
  }

  let onChange = null;

  function place(requested, u, v, point) {
    // Snap the video origin after keyboard focus panning. Use the same
    // device-aligned rectangle for cursor motion and input coordinates.
    scale = pixelPerfect ? sourceWidth / (baseWidth * dpr) : Math.max(1, Math.min(maxScale, requested));
    const width = pixelPerfect ? sourceWidth / dpr : baseWidth * scale;
    const height = pixelPerfect ? sourceHeight / dpr : baseHeight * scale;
    let x = offset(point.x - viewport.left - u * width, viewport.width, width);
    let y = offset(point.y - viewport.top - v * height, viewport.height, height);
    if (height < viewport.height) {
      const align = keyboard?.text && keyboard.imeOpen ? 'bottom'
        : portrait.matches ? verticalAlignment : 'center';
      if (align === 'top') y = 0;
      if (align === 'bottom') y = viewport.height - height;
    }
    if (keyboard && !keyboard.manual) {
      const anchor = keyboard.getAnchor();
      x = reveal(x, anchor?.x, width, viewport.width);
      y = reveal(y, anchor?.y, height, viewport.height);
    }
    if (pixelPerfect) {
      x = Math.round((viewport.left + x) * dpr) / dpr - viewport.left;
      y = Math.round((viewport.top + y) * dpr) / dpr - viewport.top;
    }
    frame = { left: viewport.left + x, top: viewport.top + y, width, height };
    video.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0) scale(' + (pixelPerfect ? 1 : scale) + ')';
    if (scale > 1) {
      const mid = center(viewport);
      savedZoom = {
        pixelRatio: (frame.width / sourceWidth) * dpr,
        u: (mid.x - frame.left) / frame.width,
        v: (mid.y - frame.top) / frame.height,
        sourceWidth,
        sourceHeight,
      };
    } else {
      savedZoom = null;
    }
    onChange?.();
  }

  function center(rect) {
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }

  function measure() {
    const next = stage.getBoundingClientRect();
    if (!next.width || !next.height || !video.videoWidth || !video.videoHeight) {
      frame = null;
      scale = maxScale = 1;
      onChange?.();
      return;
    }
    let u = 0.5,
      v = 0.5,
      pixelRatio = 0;
    const origin = keyboard?.origin;
    if (keyboard?.fitWidth) {
      // A short landscape stage should pan to the touch target instead of
      // shrinking a previously fitted desktop to a miniature.
      pixelRatio = Math.min(next.width, keyboard.fitWidth) * window.devicePixelRatio / video.videoWidth;
    } else if (origin && origin.sourceWidth === video.videoWidth && origin.sourceHeight === video.videoHeight) {
      ({ u, v, pixelRatio } = origin);
    } else if (frame) {
      const oldCenter = center(viewport);
      u = (oldCenter.x - frame.left) / frame.width;
      v = (oldCenter.y - frame.top) / frame.height;
      pixelRatio = scale > 1 ? (frame.width / sourceWidth) * dpr : 0;
    } else if (
      savedZoom &&
      savedZoom.sourceWidth === video.videoWidth &&
      savedZoom.sourceHeight === video.videoHeight
    ) {
      ({ u, v, pixelRatio } = savedZoom);
    } else {
      savedZoom = null;
    }
    viewport = next;
    dpr = window.devicePixelRatio;
    sourceWidth = video.videoWidth;
    sourceHeight = video.videoHeight;
    const fit = Math.min(next.width / sourceWidth, next.height / sourceHeight);
    // Allow generous pinch zoom on phones even in landscape or 1x streams.
    maxScale = Math.max(5, 2 / (fit * dpr));
    baseWidth = sourceWidth * fit;
    baseHeight = sourceHeight * fit;
    sizeLayer();
    place(pixelRatio ? pixelRatio / (fit * dpr) : 1, u, v, center(next));
  }

  function sizeLayer() {
    video.style.width = (pixelPerfect ? sourceWidth / dpr : baseWidth) + 'px';
    video.style.height = (pixelPerfect ? sourceHeight / dpr : baseHeight) + 'px';
  }

  function zoomAt(requested, anchor, target = anchor) {
    if (pixelPerfect) {
      pixelPerfect = false;
      if (frame) sizeLayer();
    }
    if (!frame) return;
    manualPan();
    place(
      requested,
      (anchor.x - frame.left) / frame.width,
      (anchor.y - frame.top) / frame.height,
      target,
    );
  }

  function manualPan() {
    if (!keyboard) return;
    keyboard.manual = true;
    keyboard.origin = null;
    keyboard.fitWidth = 0;
  }

  function layoutKeyboard(open, text, getAnchor, focused = false, imeOpen = false) {
    // iOS can dismiss the IME without closing or blurring the draft. Reflow
    // on that transition even if the stage already reported its new bounds.
    const modeChanged = keyboard && (keyboard.text !== text || keyboard.focused !== focused);
    if (open && !keyboard) {
      keyboard = {
        text, getAnchor, focused, imeOpen, manual: false, origin: savedZoom,
        fitWidth: scale === 1 ? frame?.width : 0,
      };
    } else if (open && (modeChanged || keyboard.imeOpen !== imeOpen)) {
      keyboard.text = text;
      keyboard.focused = focused;
      keyboard.imeOpen = imeOpen;
      if (modeChanged && (focused || !text)) keyboard.manual = false;
    } else if (!open && keyboard) {
      if (keyboard.origin || keyboard.fitWidth) {
        savedZoom = keyboard.origin;
        frame = null;
      }
      keyboard = null;
    } else {
      // A visualViewport scroll can move the stage without resizing it.
      const next = stage.getBoundingClientRect();
      if (viewport && next.top === viewport.top && next.left === viewport.left &&
          next.width === viewport.width && next.height === viewport.height) return;
    }
    measure();
  }

  const view = {
    get viewport() {
      return viewport;
    },
    get frame() {
      return frame;
    },
    get scale() {
      return scale;
    },
    get isZoomed() {
      return scale > 1;
    },
    zoomAt,
    layoutKeyboard,
    get verticalAlignment() { return verticalAlignment; },
    setVerticalAlignment(value) {
      const next = value === 'top' || value === 'bottom' ? value : 'center';
      if (next === verticalAlignment) return;
      verticalAlignment = next;
      if (!portrait.matches || !frame || frame.height >= viewport.height) return;
      // Reuse the current origin and scale so horizontal panning survives.
      place(scale, 0, 0, { x: frame.left, y: frame.top });
    },
    get pixelPerfect() { return pixelPerfect; },
    setPixelPerfect(enabled) {
      pixelPerfect = enabled;
      if (!frame) return;
      manualPan();
      sizeLayer();
      const mid = center(viewport);
      place(1, (mid.x - frame.left) / frame.width, (mid.y - frame.top) / frame.height, mid);
    },
    panBy(dx, dy) {
      if (frame && scale > 1) {
        manualPan();
        place(scale, 0, 0, { x: frame.left + dx, y: frame.top + dy });
      }
    },
    set onChange(fn) {
      onChange = fn;
    },
  };
  new ResizeObserver(measure).observe(stage);
  video.addEventListener('resize', measure);
  video.addEventListener('emptied', measure);
  window.addEventListener('resize', measure);
  function watchDensity() {
    const query = matchMedia('(resolution: ' + window.devicePixelRatio + 'dppx)');
    query.addEventListener(
      'change',
      () => {
        measure();
        watchDensity();
      },
      { once: true },
    );
  }
  watchDensity();
  measure();
  return view;
}


export function createDesktopView(stage, video, extent, getHostScale) {
  let viewMode = 'fit';
  let viewport, imageWidth = 0, imageHeight = 0;
  stage.classList.add('desktopView');
  extent.hidden = false;

  function measure() {
    const bounds = stage.getBoundingClientRect();
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    viewport = { left: bounds.left, top: bounds.top, width, height };
    const hostScale = typeof getHostScale === 'function' ? Number(getHostScale()) : 0;
    const logicalScale = hostScale > 0 ? 1 / hostScale : 1 / devicePixelRatio;
    const scale = viewMode === 'actual' ? logicalScale :
      Math.min(width / video.videoWidth, height / video.videoHeight);
    imageWidth = video.videoWidth * scale || 0;
    imageHeight = video.videoHeight * scale || 0;
    extent.style.width = imageWidth + 'px';
    extent.style.height = imageHeight + 'px';
    const left = Math.max(0, (width - imageWidth) / 2);
    const top = Math.max(0, (height - imageHeight) / 2);
    video.style.width = imageWidth + 'px';
    video.style.height = imageHeight + 'px';
    video.style.transform = 'translate(' + left + 'px,' + top + 'px)';
  }

  new ResizeObserver(measure).observe(stage);
  video.addEventListener('resize', measure);
  video.addEventListener('emptied', measure);
  window.addEventListener('resize', measure);
  function watchDensity() {
    matchMedia('(resolution: ' + devicePixelRatio + 'dppx)').addEventListener('change', () => {
      measure();
      watchDensity();
    }, { once: true });
  }
  watchDensity();
  measure();
  return {
    get viewport() { return viewport; },
    get frame() {
      if (!imageWidth || !imageHeight) return null;
      return {
        left: viewport.left + Math.max(0, (viewport.width - imageWidth) / 2) - stage.scrollLeft,
        top: viewport.top + Math.max(0, (viewport.height - imageHeight) / 2) - stage.scrollTop,
        width: imageWidth,
        height: imageHeight,
      };
    },
    layoutKeyboard: measure,
    get viewMode() { return viewMode; },
    setViewMode(next) {
      viewMode = next;
      stage.classList.toggle('actualPixels', next === 'actual');
      stage.scrollTo(0, 0);
      measure();
    },
  };
}
