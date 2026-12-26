import { useCountUp } from "./arrival.js";

/** A printed figure that counts up from zero when it is first seen. */
export function CountUp({ text, language }) {
  return <span className="count-up" ref={useCountUp(String(text), language)}>{String(text)}</span>;
}
