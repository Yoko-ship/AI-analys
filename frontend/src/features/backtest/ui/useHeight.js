import React from "react";

/** The height given to what `ref` stands on, for a chart that takes all of it; null until it is known. */
export function useHeight(active) {
  const ref = React.useRef(null);
  const [height, setHeight] = React.useState(null);
  React.useLayoutEffect(() => {
    if (!active) return undefined;
    // Hidden, it keeps the height it had.
    const read = () => { const now = ref.current?.clientHeight; if (now) setHeight(now); };
    read();
    const watch = new ResizeObserver(read);
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, [active]);
  return [ref, height];
}
