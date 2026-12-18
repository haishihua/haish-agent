import React from 'react';

// Keep callback prop identities stable while always invoking the latest
// committed closure. Useful when a memoized child receives handlers rebuilt by
// the shell on every streaming batch.
export function useLatestCallbacks(callbacks) {
  const latest = React.useRef(callbacks);
  latest.current = callbacks;
  const keys = React.useRef(Object.keys(callbacks));
  return React.useMemo(() => {
    const stable = {};
    for (const key of keys.current) {
      stable[key] = (...args) => latest.current[key]?.(...args);
    }
    return stable;
  }, []);
}
