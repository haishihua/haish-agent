// Both libraries use rAF timestamps, so skipping a draw doesn't slow their clocks.
// Only share the budget when both loops are visible and missing 60 Hz deadlines.
export function createFrameBudget() {
  let previous = -1;
  let phase = 0;
  let slow = 0;
  let healthy = 0;
  let limited = false;
  const seen = [-Infinity, -Infinity];
  return (lane, now) => {
    seen[lane] = now;
    if (now !== previous) {
      const gap = now - previous;
      previous = now;
      phase ^= 1;
      if (gap > 150 || now - seen[1 - lane] > 150) {
        slow = healthy = 0;
        limited = false;
      } else if (limited) {
        healthy = gap < 21 ? healthy + 1 : 0;
        if (healthy >= 120) {
          limited = false;
          slow = healthy = 0;
        }
      } else {
        slow = Math.max(0, slow + (gap > 24 ? 3 : -1));
        limited = slow >= 12;
      }
    }
    return !limited || phase === lane;
  };
}

const shouldDraw = createFrameBudget();
function schedule(lane, draw) {
  const handle = { id: 0 };
  function frame(now) {
    if (shouldDraw(lane, now)) draw(now);
    else handle.id = window.requestAnimationFrame(frame);
  }
  handle.id = window.requestAnimationFrame(frame);
  return handle;
}

export const avatarFrame = draw => schedule(0, draw);
export const orbFrame = draw => schedule(1, draw);
export const cancelFrame = handle => window.cancelAnimationFrame(handle?.id);
