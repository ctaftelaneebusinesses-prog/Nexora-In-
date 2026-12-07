import { useCallback, useState } from 'react';

/** Shrink a fixed-width paper page to fit narrow screens. */
export function usePageZoom(widthInches: number) {
  const [zoom, setZoom] = useState(1);
  const [observer] = useState(() => ({ current: null as ResizeObserver | null }));
  const ref = useCallback(
    (el: HTMLDivElement | null) => {
      observer.current?.disconnect();
      if (!el) return;
      observer.current = new ResizeObserver(([entry]) => setZoom(Math.max(0.4, Math.min(1, (entry.contentRect.width - 4) / (widthInches * 96)))));
      observer.current.observe(el);
    },
    [widthInches, observer],
  );
  return { ref, zoom };
}
