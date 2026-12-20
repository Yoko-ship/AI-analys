import { useEffect, useState, useSyncExternalStore } from "react";
import { createSession } from "./session.js";
import { sharedReads } from "./sharedReads.js";
import { isNativeApp } from "../lib/nativeApp.js";

// The mobile app is served from https://localhost, which is the app itself and
// not a developer's machine: it never asks for the local demo session.
const localHostname = () => (isNativeApp() ? "" : window.location.hostname);

/** React adapter; session ordering, persistence and races belong to session.js. */
export function useSession(language) {
  const [session] = useState(() => createSession({
    persistentStorage: localStorage,
    temporaryStorage: sessionStorage,
    // Every account read goes through the shared reads, so the shell and a page
    // asking for the same data at once make one request (sharedReads.js).
    fetcher: sharedReads.fetch,
  }));
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);

  useEffect(() => {
    const expired = event => session.rejectSession(event.detail);
    window.addEventListener('uz-session-expired', expired);
    return () => window.removeEventListener('uz-session-expired', expired);
  }, [session]);

  useEffect(() => {
    session.startLocalSession(localHostname());
  }, [session]);

  useEffect(() => {
    if (snapshot.token) session.refreshSession().catch(() => {
      session.startLocalSession(localHostname());
    });
  }, [session, snapshot.token]);

  useEffect(() => {
    if (snapshot.user) session.refreshProfile().catch(() => {});
  }, [session, snapshot.user, language]);

  return { ...snapshot,
    acceptSession: session.acceptSession,
    refreshProfile: session.refreshProfile,
    saveProfile: session.saveProfile,
    logout: session.logout,
  };
}
