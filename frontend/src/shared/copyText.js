const DEADLINE_MS = 400;

/** The selection and copy command every browser still honours; true if it says it copied. */
function copyBySelection(value, host) {
  const focused = document.activeElement;
  const field = document.createElement("textarea");
  try {
    field.value = value;
    field.setAttribute("readonly", "");
    // 16px: a phone zooms the page in on a smaller field.
    field.style.cssText = "position:fixed;top:0;left:0;opacity:0;font-size:16px";
    host.appendChild(field);
    field.focus({ preventScroll: true });
    field.select();
    return document.execCommand("copy") === true;
  } catch {
    return false;
  } finally {
    field.remove();
    focused?.focus?.({ preventScroll: true });
  }
}

/**
 * Copies text and tells whether it was copied; never throws and never leaves the
 * caller waiting. The clipboard is tried first, but its promise is not guaranteed
 * to settle: without the permission, or in a window that is not the focused one, it
 * can hang. So it has a deadline, and anything but a yes falls through to the old
 * command, which the reader's press still allows by then.
 * `host`: where the field to select from is put. A menu that closes when the focus
 * leaves it must pass a node of its own.
 */
export async function copyText(value, host = document.body) {
  let timer;
  try {
    if (navigator.clipboard?.writeText) {
      const copied = await Promise.race([
        navigator.clipboard.writeText(value).then(() => true, () => false),
        new Promise((resolve) => { timer = setTimeout(() => resolve(false), DEADLINE_MS); }),
      ]);
      if (copied) return true;
    }
  } catch { /* As good as a refusal. */ } finally { clearTimeout(timer); }
  return copyBySelection(value, host);
}
