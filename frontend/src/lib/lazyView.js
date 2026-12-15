import { lazy } from "react";

/**
 * A page that can be downloaded before it is opened.
 *
 * `React.lazy` alone starts the download on the click and always suspends once,
 * even for a module that has already arrived. After `preload()` the page renders
 * in the same pass as the click; without it, it loads like any lazy component.
 */
export function lazyView(load, name) {
  let module = null;
  let pending = null;
  const preload = () => {
    pending ||= load().then(loaded => (module = { default: loaded[name] }), error => {
      pending = null; // A dropped connection must not leave the page unreachable.
      throw error;
    });
    return pending;
  };
  const View = lazy(() => module ? { then: resolve => resolve(module) } : preload());
  return Object.assign(View, { preload });
}
