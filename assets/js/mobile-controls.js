/**
 * Virtual Touch Walk Controls (Thumbstick) for Store Pilot.
 * Uses strict pointerId isolation and stopPropagation so simultaneous
 * left-thumb walking + right-thumb camera look drag never conflict.
 */

export function isTouchOrNarrowViewport() {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
    window.innerWidth <= 900
  );
}

export function createMobileControls({
  wrapEl,
  toggleBtn = null,
  deadzone = 0.12,
  maxRadius = 38,
  recenterOnDown = true,
} = {}) {
  const state = {
    fwd: 0,
    strafe: 0,
    turn: 0,
    active: false,
  };

  if (!wrapEl) {
    return {
      getInput: () => state,
      isPointerActive: () => false,
      setVisible: () => {},
      isVisible: () => false,
      destroy: () => {},
    };
  }

  wrapEl.innerHTML = `
    <div class="joystick-base" role="application" aria-label="Virtual walk joystick">
      <div class="joystick-ring"></div>
      <div class="joystick-knob"></div>
    </div>
  `;

  const baseEl = wrapEl.querySelector('.joystick-base');
  const knobEl = wrapEl.querySelector('.joystick-knob');

  let activePointerId = null;
  let captureEl = null;
  let userOverride = null; // null | boolean
  let visible = false;
  let centerX = 0;
  let centerY = 0;

  function applyVisibility(nextVisible) {
    visible = Boolean(nextVisible);
    wrapEl.classList.toggle('is-visible', visible);
    wrapEl.setAttribute('aria-hidden', visible ? 'false' : 'true');
    if (toggleBtn) {
      toggleBtn.classList.toggle('active', visible);
      toggleBtn.setAttribute('aria-pressed', visible ? 'true' : 'false');
      toggleBtn.textContent = visible ? 'Walk Pad: On' : 'Walk Pad: Off';
    }
    if (!visible) {
      resetStick();
    }
  }

  function releaseActiveCapture() {
    if (captureEl && activePointerId !== null && typeof captureEl.releasePointerCapture === 'function') {
      try {
        if (!captureEl.hasPointerCapture || captureEl.hasPointerCapture(activePointerId)) {
          captureEl.releasePointerCapture(activePointerId);
        }
      } catch (_err) {}
    }
  }

  function resetStick() {
    releaseActiveCapture();
    activePointerId = null;
    captureEl = null;
    state.fwd = 0;
    state.strafe = 0;
    state.turn = 0;
    state.active = false;
    if (baseEl) baseEl.classList.remove('is-active');
    if (knobEl) knobEl.style.transform = 'translate3d(0px, 0px, 0px)';
  }

  function updateFromClientPos(clientX, clientY) {
    const dx = clientX - centerX;
    const dy = clientY - centerY;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(maxRadius, dist);
    const angle = dist > 1e-6 ? Math.atan2(dy, dx) : 0;
    const px = Math.cos(angle) * clampedDist;
    const py = Math.sin(angle) * clampedDist;

    if (knobEl) {
      knobEl.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0px)`;
    }

    const normMag = clampedDist / maxRadius;
    if (normMag < deadzone) {
      state.fwd = 0;
      state.strafe = 0;
      state.turn = 0;
      return;
    }

    const scaled = (normMag - deadzone) / (1 - deadzone);
    const curved = scaled * (0.45 + 0.55 * scaled);
    const nx = dist > 1e-6 ? (dx / dist) * curved : 0;
    const ny = dist > 1e-6 ? (dy / dist) * curved : 0;

    state.strafe = Math.max(-1, Math.min(1, nx));
    state.fwd = Math.max(-1, Math.min(1, -ny));
    state.turn = 0;
  }

  function acquirePointer(e, targetEl) {
    e.preventDefault();
    e.stopPropagation();
    if (e.pointerId === undefined || e.pointerId === null) return;
    if (activePointerId !== null) return;

    if (recenterOnDown) {
      centerX = e.clientX;
      centerY = e.clientY;
    } else {
      const rect = baseEl.getBoundingClientRect();
      centerX = rect.left + rect.width * 0.5;
      centerY = rect.top + rect.height * 0.5;
    }

    activePointerId = e.pointerId;
    captureEl = targetEl || baseEl;
    state.active = true;
    baseEl.classList.add('is-active');

    if (captureEl && typeof captureEl.setPointerCapture === 'function') {
      try {
        captureEl.setPointerCapture(e.pointerId);
      } catch (_err) {
        // Ignore synthetic pointer events without active capture
      }
    }
    updateFromClientPos(e.clientX, e.clientY);
  }

  function onBasePointerDown(e) {
    acquirePointer(e, baseEl);
  }

  function onWrapPointerDown(e) {
    e.stopPropagation();
    if (e.target === wrapEl) {
      acquirePointer(e, wrapEl);
    }
  }

  function onPointerMove(e) {
    if (e.pointerId !== activePointerId) return;
    e.preventDefault();
    e.stopPropagation();
    updateFromClientPos(e.clientX, e.clientY);
  }

  function onPointerRelease(e) {
    if (e.pointerId !== activePointerId) return;
    e.stopPropagation();
    resetStick();
  }

  function onLostPointerCapture(e) {
    if (e.pointerId !== activePointerId) return;
    resetStick();
  }

  function onWindowBlur() {
    if (activePointerId !== null || state.active) {
      resetStick();
    }
  }

  function stopBubble(e) {
    e.stopPropagation();
  }

  function onToggleClick(e) {
    e.stopPropagation();
    userOverride = !visible;
    applyVisibility(userOverride);
  }

  function syncViewportVisibility() {
    if (userOverride !== null) return;
    applyVisibility(isTouchOrNarrowViewport());
  }

  baseEl.addEventListener('pointerdown', onBasePointerDown);
  baseEl.addEventListener('lostpointercapture', onLostPointerCapture);
  wrapEl.addEventListener('pointerdown', onWrapPointerDown);
  wrapEl.addEventListener('click', stopBubble);
  wrapEl.addEventListener('lostpointercapture', onLostPointerCapture);
  window.addEventListener('pointermove', onPointerMove, { passive: false });
  window.addEventListener('pointerup', onPointerRelease);
  window.addEventListener('pointercancel', onPointerRelease);
  window.addEventListener('blur', onWindowBlur);

  if (toggleBtn) {
    toggleBtn.addEventListener('click', onToggleClick);
  }
  window.addEventListener('resize', syncViewportVisibility);
  window.addEventListener('orientationchange', syncViewportVisibility);

  // Initialize visibility
  syncViewportVisibility();

  return {
    getInput: () => state,
    isPointerActive: (pointerId) =>
      pointerId !== undefined && pointerId !== null && activePointerId !== null && pointerId === activePointerId,
    setVisible: (v) => {
      userOverride = Boolean(v);
      applyVisibility(userOverride);
    },
    isVisible: () => visible,
    destroy: () => {
      baseEl.removeEventListener('pointerdown', onBasePointerDown);
      baseEl.removeEventListener('lostpointercapture', onLostPointerCapture);
      wrapEl.removeEventListener('pointerdown', onWrapPointerDown);
      wrapEl.removeEventListener('click', stopBubble);
      wrapEl.removeEventListener('lostpointercapture', onLostPointerCapture);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerRelease);
      window.removeEventListener('pointercancel', onPointerRelease);
      window.removeEventListener('blur', onWindowBlur);
      if (toggleBtn) toggleBtn.removeEventListener('click', onToggleClick);
      window.removeEventListener('resize', syncViewportVisibility);
      window.removeEventListener('orientationchange', syncViewportVisibility);
      resetStick();
    },
  };
}
