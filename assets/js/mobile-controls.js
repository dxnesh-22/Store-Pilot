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

  function resetStick() {
    activePointerId = null;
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
    const nx = dist > 1e-6 ? (dx / dist) * scaled : 0;
    const ny = dist > 1e-6 ? (dy / dist) * scaled : 0;

    state.strafe = Math.max(-1, Math.min(1, nx));
    state.fwd = Math.max(-1, Math.min(1, -ny));
    state.turn = 0;
  }

  function onPointerDown(e) {
    e.preventDefault();
    e.stopPropagation();
    if (e.pointerId === undefined || e.pointerId === null) return;
    if (activePointerId !== null) return;

    const rect = baseEl.getBoundingClientRect();
    centerX = rect.left + rect.width * 0.5;
    centerY = rect.top + rect.height * 0.5;

    activePointerId = e.pointerId;
    state.active = true;
    baseEl.classList.add('is-active');

    if (typeof baseEl.setPointerCapture === 'function') {
      try {
        baseEl.setPointerCapture(e.pointerId);
      } catch (_err) {
        // Ignore synthetic pointer events without active capture
      }
    }
    updateFromClientPos(e.clientX, e.clientY);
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
    if (typeof baseEl.releasePointerCapture === 'function') {
      try {
        if (baseEl.hasPointerCapture && baseEl.hasPointerCapture(e.pointerId)) {
          baseEl.releasePointerCapture(e.pointerId);
        }
      } catch (_err) {}
    }
    resetStick();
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

  baseEl.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove, { passive: false });
  window.addEventListener('pointerup', onPointerRelease);
  window.addEventListener('pointercancel', onPointerRelease);
  wrapEl.addEventListener('pointerdown', stopBubble);
  wrapEl.addEventListener('pointerup', stopBubble);
  wrapEl.addEventListener('click', stopBubble);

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
      baseEl.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerRelease);
      window.removeEventListener('pointercancel', onPointerRelease);
      wrapEl.removeEventListener('pointerdown', stopBubble);
      wrapEl.removeEventListener('pointerup', stopBubble);
      wrapEl.removeEventListener('click', stopBubble);
      if (toggleBtn) toggleBtn.removeEventListener('click', onToggleClick);
      window.removeEventListener('resize', syncViewportVisibility);
      window.removeEventListener('orientationchange', syncViewportVisibility);
      resetStick();
    },
  };
}
