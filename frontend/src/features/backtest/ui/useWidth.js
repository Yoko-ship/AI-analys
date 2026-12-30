import React from "react";

/** The width of what `ref` stands on, for a drawing made to fit it. */
export function useWidth(first = 600) {
  const ref = React.useRef(null);
  const [width, setWidth] = React.useState(first);
  React.useLayoutEffect(() => {
    const read = () => setWidth(Math.max(200, ref.current.clientWidth));
    read();
    const watch = new ResizeObserver(read);
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, []);
  return [ref, width];
}
