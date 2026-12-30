// The backtest's long calculations, off the page's own thread.
import { runTask } from "./tasks.js";

self.onmessage = ({ data: { id, name, input } }) => {
  try {
    self.postMessage({ id, result: runTask(name, input) });
  } catch (error) {
    self.postMessage({ id, error: String(error?.message || error) });
  }
};
