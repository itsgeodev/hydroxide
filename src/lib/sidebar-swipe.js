import { useLayoutEffect } from 'react';

// Opening starts near the left side of the screen. The app padding moves the
// workspace edge inward, so this is wider than a narrow system edge strip.
const swipeArea = 72;
const directionThreshold = 10;
const commitDistance = 64;

export function attachSidebarSwipe(surface, panel, open, animate, setSidebarOpen) {
    const direction = open ? -1 : 1;
    let gesture = null;

    function cancel() {
      gesture = null;
      panel.classList.remove('sidebar-dragging');
      panel.style.removeProperty('transform');
    }

    function start(event) {
      if (event.touches.length !== 1) {
        cancel();
        return;
      }
      const touch = event.touches[0];
      // Opening starts at the left side; closing can start anywhere in the panel.
      if (!open && (touch.clientX > swipeArea ||
        event.target.closest('input, textarea, select, [contenteditable], dialog, pre, table'))) return;

      gesture = { x: touch.clientX, y: touch.clientY, offset: 0, dragging: false };
    }

    function move(event) {
      if (!gesture) return;
      if (!event.cancelable || event.touches.length !== 1) {
        cancel();
        return;
      }

      const touch = event.touches[0];
      const distance = direction * (touch.clientX - gesture.x);
      const vertical = Math.abs(touch.clientY - gesture.y);
      if (!gesture.dragging) {
        if (Math.max(Math.abs(distance), vertical) < directionThreshold) return;
        if (distance < directionThreshold || distance < 1.25 * vertical) {
          cancel();
          return;
        }

        gesture.dragging = true;
        if (animate) {
          // Pick up from the current position if the panel is already moving.
          const bounds = panel.getBoundingClientRect();
          gesture.offset = bounds.left;
          gesture.width = bounds.width;
          panel.classList.add('sidebar-dragging');
        }
      }
      event.preventDefault();
      if (animate) {
        const offset = gesture.offset + direction * Math.max(0, distance);
        panel.style.transform = `translateX(${Math.max(-gesture.width, Math.min(0, offset))}px)`;
      }
    }

    function end(event) {
      if (
        gesture?.dragging &&
        direction * (event.changedTouches[0].clientX - gesture.x) >= commitDistance
      ) {
        // Let the layout-effect cleanup release the panel into its transition.
        setSidebarOpen(!open);
      } else {
        cancel();
      }
    }

    surface.addEventListener('touchstart', start, { passive: true });
    surface.addEventListener('touchmove', move, { passive: false });
    surface.addEventListener('touchend', end, { passive: true });
    surface.addEventListener('touchcancel', cancel, { passive: true });
    return () => {
      surface.removeEventListener('touchstart', start);
      surface.removeEventListener('touchmove', move);
      surface.removeEventListener('touchend', end);
      surface.removeEventListener('touchcancel', cancel);
      cancel();
    };
}

export function useSidebarSwipe(surface, sidebar, enabled, open, animate, setSidebarOpen) {
  useLayoutEffect(() => {
    if (!enabled) return;
    return attachSidebarSwipe(surface.current, sidebar.current, open, animate, setSidebarOpen);
  }, [surface, sidebar, enabled, open, animate, setSidebarOpen]);
}
