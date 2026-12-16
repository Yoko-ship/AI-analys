// Whether the page on screen was reached with the browser's Back or Forward.
// The navigation hook records it; long lists read it when they mount.
// A reload, or Back from another site, opens the document anew but is a return too.
const opened = typeof performance === "undefined" ? "" : performance.getEntriesByType?.("navigation")?.[0]?.type;
export const openedAgain = opened === "reload" || opened === "back_forward";
let returned = openedAgain;
export const markNavigation = byHistory => { returned = byHistory; };
export const returnedByHistory = () => returned;
