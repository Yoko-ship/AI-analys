import React from "react";

/** One request of a decision: what is being saved and what went wrong, in the server's words. */
export function useDecision(apiFetch, t) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const send = async (url, options) => {
    setBusy(true); setError("");
    try {
      const response = await apiFetch(url, options);
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof body?.detail === "string" ? body.detail : "");
      return body;
    } catch (failure) {
      setError(failure.message || t("Не удалось сохранить. Попробуйте ещё раз.", "Saqlab bo‘lmadi. Qayta urinib ko‘ring.", "Could not save. Try again."));
      return null;
    } finally { setBusy(false); }
  };
  return { busy, error, send };
}
export const asJson = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
