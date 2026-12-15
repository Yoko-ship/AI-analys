// Whether the page on screen was reached with the browser's Back or Forward.
// The navigation hook records it; long lists read it when they mount.
let returned = false;
export const markNavigation = byHistory => { returned = byHistory; };
export const returnedByHistory = () => returned;
