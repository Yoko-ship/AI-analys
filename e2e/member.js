// The website opens market screens to a signed-in reader only; a spec that is
// not about signing in starts as this member.
export const MEMBER = { id: 1, email: "member@example.test" };

export const signIn = (page) => page.addInitScript(() => localStorage.setItem("uz_stock_analyzer_token", "member"));
