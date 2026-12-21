(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.IpadInput = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const LOGICAL_WIDTH = 1000;
  const LOGICAL_HEIGHT = 340;
  const MAX_UNDO = 25;
  const ERASER_HIT_DIST = 18;

  function createVoiceController(callbacks) {
    const cb = callbacks || {};
    const SpeechCtor =
      typeof window !== 'undefined'
        ? window.SpeechRecognition || window.webkitSpeechRecognition || null
        : null;

    let recognition = null;
    let listening = false;
    let targetSection = 'S';

    function isSecureContextOk() {
      if (typeof window === 'undefined') return false;
      if (window.isSecureContext === true) return true;
      const proto = window.location && window.location.protocol;
      const host = (window.location && window.location.hostname) || '';
      return proto === 'https:' || host === 'localhost' || host === '127.0.0.1';
    }

    function isWebSpeechAvailable() {
      return Boolean(SpeechCtor) && isSecureContextOk();
    }

    function isSupported() {
      return Boolean(SpeechCtor);
    }

    function isListening() {
      return listening;
    }

    function getTarget() {
      return targetSection;
    }

    function emitState() {
      if (typeof cb.onStateChange === 'function') {
        cb.onStateChange({ listening, target: targetSection });
      }
    }

    function stop() {
      if (recognition) {
        try {
          recognition.stop();
        } catch (_) {}
      }
      if (listening) {
        listening = false;
        if (typeof cb.onInterim === 'function') cb.onInterim('');
        emitState();
      }
    }

    function start(sectionKey) {
      if (sectionKey) targetSection = sectionKey;
      if (!isWebSpeechAvailable()) {
        if (typeof cb.onUnsupported === 'function') {
          cb.onUnsupported(!isSecureContextOk() ? 'insecure-context' : 'browser-unsupported');
        }
        return false;
      }

      if (recognition) {
        try {
          recognition.abort();
        } catch (_) {}
        recognition = null;
      }

      const rec = new SpeechCtor();
      rec.lang = 'ja-JP';
      rec.continuous = true;
      rec.interimResults = true;
      recognition = rec;

      rec.onstart = () => {
        listening = true;
        emitState();
      };

      rec.onresult = (event) => {
        let interim = '';
        let finalText = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const transcript = res[0] && res[0].transcript ? res[0].transcript : '';
          if (res.isFinal) {
            finalText += transcript;
          } else {
            interim += transcript;
          }
        }
        if (typeof cb.onInterim === 'function') {
          cb.onInterim(interim.trim());
        }
        if (finalText.trim()) {
          const normalized =
            typeof window !== 'undefined' &&
            window.ClinicalRules &&
            typeof window.ClinicalRules.normalizeVoiceTranscript === 'function'
              ? window.ClinicalRules.normalizeVoiceTranscript(finalText)
              : finalText.trim();
          if (normalized && typeof cb.onResult === 'function') {
            cb.onResult(normalized, targetSection);
          }
        }
      };

      rec.onerror = (event) => {
        const err = event && event.error ? event.error : 'unknown';
        if (
          err === 'not-allowed' ||
          err === 'service-not-allowed' ||
          err === 'audio-capture' ||
          err === 'network'
        ) {
          listening = false;
          if (typeof cb.onInterim === 'function') cb.onInterim('');
          emitState();
          if (typeof cb.onUnsupported === 'function') {
            cb.onUnsupported(err);
          }
          return;
        }
        if (err !== 'no-speech' && err !== 'aborted') {
          if (typeof cb.onError === 'function') cb.onError(err);
        }
      };

      rec.onend = () => {
        listening = false;
        recognition = null;
        if (typeof cb.onInterim === 'function') cb.onInterim('');
        emitState();
      };

      try {
        rec.start();
        listening = true;
        emitState();
        return true;
      } catch (e) {
        listening = false;
        recognition = null;
        emitState();
        if (typeof cb.onUnsupported === 'function') {
          cb.onUnsupported('start-failed');
        }
        return false;
      }
    }

    function toggle(sectionKey) {
      if (listening && (!sectionKey || sectionKey === targetSection)) {
        stop();
        return false;
      }
      if (listening && sectionKey && sectionKey !== targetSection) {
        targetSection = sectionKey;
        emitState();
        return true;
      }
      return start(sectionKey || targetSection);
    }

    return {
      isSupported,
      isWebSpeechAvailable,
      isListening,
      getTarget,
      setTarget(sectionKey) {
        if (sectionKey) {
          targetSection = sectionKey;
          emitState();
        }
      },
      start,
      stop,
      toggle,
    };
  }

  function cloneStrokes(list) {
    return (Array.isArray(list) ? list : []).map((st) => ({
      c: String(st.c || '#0f172a'),
      w: Number(st.w) || 3,
      p: Array.isArray(st.p) ? st.p.slice() : [],
    }));
  }

  function mountHandwritingPad(canvas, options) {
    const opts = options || {};
    const ctx = canvas.getContext('2d');
    let strokes = cloneStrokes(opts.initialStrokes);
    const undoStack = [];
    let drawing = false;
    let activePointerId = null;
    let currentStroke = null;
    let erasingDirty = false;
    let erasedInDrag = false;
    let dpr = 1;

    function getScale() {
      const rect = canvas.getBoundingClientRect();
      const cssW = Math.max(1, rect.width || LOGICAL_WIDTH);
      const cssH = Math.max(1, rect.height || LOGICAL_HEIGHT);
      return { cssW, cssH };
    }

    function resizeCanvas() {
      const { cssW, cssH } = getScale();
      dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      redraw();
    }

    function drawPaperBackground(targetCtx, width, height) {
      targetCtx.fillStyle = '#f8fafc';
      targetCtx.fillRect(0, 0, width, height);

      // Subtle ruled notebook lines
      targetCtx.strokeStyle = '#e2e8f0';
      targetCtx.lineWidth = Math.max(1, width / 1000);
      const lineSpacing = height / 6;
      for (let i = 1; i < 6; i++) {
        const y = Math.round(lineSpacing * i) + 0.5;
        targetCtx.beginPath();
        targetCtx.moveTo(0, y);
        targetCtx.lineTo(width, y);
        targetCtx.stroke();
      }
    }

    function drawStrokeOnContext(targetCtx, st, scaleX, scaleY) {
      const pts = st.p || [];
      if (pts.length < 2) return;
      const baseW = (Number(st.w) || 3) * ((scaleX + scaleY) * 0.5);
      targetCtx.strokeStyle = st.c || '#0f172a';
      targetCtx.fillStyle = st.c || '#0f172a';
      targetCtx.lineCap = 'round';
      targetCtx.lineJoin = 'round';

      if (pts.length === 2) {
        targetCtx.beginPath();
        targetCtx.arc(pts[0] * scaleX, pts[1] * scaleY, Math.max(1, baseW * 0.5), 0, Math.PI * 2);
        targetCtx.fill();
        return;
      }

      targetCtx.lineWidth = Math.max(1, baseW);
      targetCtx.beginPath();
      targetCtx.moveTo(pts[0] * scaleX, pts[1] * scaleY);
      for (let i = 2; i < pts.length; i += 2) {
        targetCtx.lineTo(pts[i] * scaleX, pts[i + 1] * scaleY);
      }
      targetCtx.stroke();
    }

    function redraw() {
      const w = canvas.width;
      const h = canvas.height;
      if (!w || !h) return;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      drawPaperBackground(ctx, w, h);

      const scaleX = w / LOGICAL_WIDTH;
      const scaleY = h / LOGICAL_HEIGHT;
      for (const st of strokes) {
        drawStrokeOnContext(ctx, st, scaleX, scaleY);
      }
      if (currentStroke) {
        drawStrokeOnContext(ctx, currentStroke, scaleX, scaleY);
      }
      ctx.restore();
    }

    function pushUndoSnapshot() {
      undoStack.push(cloneStrokes(strokes));
      if (undoStack.length > MAX_UNDO) {
        undoStack.shift();
      }
    }

    function toLogicalPoint(event) {
      const rect = canvas.getBoundingClientRect();
      const cssW = Math.max(1, rect.width);
      const cssH = Math.max(1, rect.height);
      const lx = Math.round(((event.clientX - rect.left) / cssW) * LOGICAL_WIDTH);
      const ly = Math.round(((event.clientY - rect.top) / cssH) * LOGICAL_HEIGHT);
      return {
        x: Math.max(0, Math.min(LOGICAL_WIDTH, lx)),
        y: Math.max(0, Math.min(LOGICAL_HEIGHT, ly)),
      };
    }

    function hitEraseAt(lx, ly) {
      const hitSq = ERASER_HIT_DIST * ERASER_HIT_DIST;
      const next = [];
      let removedAny = false;
      for (const st of strokes) {
        const pts = st.p || [];
        let hit = false;
        for (let i = 0; i < pts.length; i += 2) {
          const dx = pts[i] - lx;
          const dy = pts[i + 1] - ly;
          if (dx * dx + dy * dy <= hitSq) {
            hit = true;
            break;
          }
        }
        if (hit) removedAny = true;
        else next.push(st);
      }
      if (removedAny) {
        if (!erasedInDrag) {
          pushUndoSnapshot();
          erasedInDrag = true;
        }
        strokes = next;
        erasingDirty = true;
        redraw();
      }
    }

    function emitChange() {
      if (typeof opts.onChange === 'function') {
        opts.onChange(cloneStrokes(strokes));
      }
    }

    function onPointerDown(e) {
      const pencilOnly = typeof opts.isPencilOnly === 'function' && opts.isPencilOnly();
      if (pencilOnly && e.pointerType === 'touch') {
        return; // Palm rejection
      }
      e.preventDefault();
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch (_) {}
      activePointerId = e.pointerId;
      drawing = true;
      const pt = toLogicalPoint(e);
      const isEraser = typeof opts.isEraser === 'function' && opts.isEraser();

      if (isEraser) {
        erasingDirty = false;
        erasedInDrag = false;
        hitEraseAt(pt.x, pt.y);
        return;
      }

      pushUndoSnapshot();
      const baseWidth = typeof opts.getWidth === 'function' ? Number(opts.getWidth()) || 3 : 3;
      const color = typeof opts.getColor === 'function' ? opts.getColor() || '#0f172a' : '#0f172a';
      const pressureScale =
        e.pointerType === 'pen' && e.pressure > 0 ? 0.7 + Math.min(1, e.pressure) * 0.6 : 1;

      currentStroke = {
        c: color,
        w: Math.max(1, Math.round(baseWidth * pressureScale * 10) / 10),
        p: [pt.x, pt.y],
      };
      redraw();
    }

    function onPointerMove(e) {
      if (!drawing || e.pointerId !== activePointerId) return;
      e.preventDefault();
      const pt = toLogicalPoint(e);
      const isEraser = typeof opts.isEraser === 'function' && opts.isEraser();
      if (isEraser) {
        hitEraseAt(pt.x, pt.y);
        return;
      }
      if (!currentStroke) return;
      const pts = currentStroke.p;
      const lastX = pts[pts.length - 2];
      const lastY = pts[pts.length - 1];
      if (Math.abs(pt.x - lastX) < 1 && Math.abs(pt.y - lastY) < 1) return;
      pts.push(pt.x, pt.y);
      redraw();
    }

    function finishPointer(e) {
      if (!drawing) return;
      if (e && activePointerId !== null && e.pointerId !== activePointerId) return;
      drawing = false;
      activePointerId = null;

      if (currentStroke) {
        strokes.push(currentStroke);
        currentStroke = null;
        redraw();
        emitChange();
      } else if (erasingDirty) {
        erasingDirty = false;
        erasedInDrag = false;
        emitChange();
      }
    }

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', finishPointer);
    canvas.addEventListener('pointercancel', finishPointer);

    let resizeObserver = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => resizeCanvas());
      resizeObserver.observe(canvas);
    } else {
      window.addEventListener('resize', resizeCanvas);
    }

    resizeCanvas();

    return {
      undo() {
        if (undoStack.length === 0) return false;
        strokes = undoStack.pop();
        redraw();
        emitChange();
        return true;
      },
      clear() {
        if (strokes.length === 0) return;
        pushUndoSnapshot();
        strokes = [];
        redraw();
        emitChange();
      },
      getStrokes() {
        return cloneStrokes(strokes);
      },
      setStrokes(nextStrokes) {
        strokes = cloneStrokes(nextStrokes);
        undoStack.length = 0;
        redraw();
      },
      exportPngDataUrl() {
        const exportCanvas = document.createElement('canvas');
        exportCanvas.width = LOGICAL_WIDTH;
        exportCanvas.height = LOGICAL_HEIGHT;
        const ex = exportCanvas.getContext('2d');
        drawPaperBackground(ex, LOGICAL_WIDTH, LOGICAL_HEIGHT);
        for (const st of strokes) {
          drawStrokeOnContext(ex, st, 1, 1);
        }
        return exportCanvas.toDataURL('image/png');
      },
      destroy() {
        canvas.removeEventListener('pointerdown', onPointerDown);
        canvas.removeEventListener('pointermove', onPointerMove);
        canvas.removeEventListener('pointerup', finishPointer);
        canvas.removeEventListener('pointercancel', finishPointer);
        if (resizeObserver) {
          resizeObserver.disconnect();
          resizeObserver = null;
        } else {
          window.removeEventListener('resize', resizeCanvas);
        }
      },
    };
  }

  return {
    LOGICAL_WIDTH,
    LOGICAL_HEIGHT,
    createVoiceController,
    mountHandwritingPad,
  };
});
