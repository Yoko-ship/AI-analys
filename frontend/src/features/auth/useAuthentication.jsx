import { MarketWelcomeDialog } from './MarketWelcomeDialog.jsx';
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { REMEMBER_KEY as AUTH_REMEMBER_KEY } from "../../session/session.js";
import { t } from "../../shared/i18n.jsx";
import { translateAuthError } from "../../lib/passwordStrength.js";
import { AuthView } from "./AuthView.jsx";
import { authPageText } from "./copy.jsx";
import { WelcomeSplash } from "./WelcomeSplash.jsx";
import { isNativeApp, testGuestCredentials } from "../../lib/nativeApp.js";
import { guestView } from "../../lib/guestAccess.js";

const nativeApp = isNativeApp();
// Only an app test build is given the test account (uzstock-mobile D-01).
const testGuest = nativeApp ? testGuestCredentials() : null;

// The page a sign-in through Google was asked for from, for this tab only.
const RETURN_KEY = "uz_sign_in_from";

const NO_MESSAGE = { text: "", error: false };
const EMPTY_REGISTRATION = { full_name: "", email: "", password: "" };
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Refusals about the address itself: registration returns to the step that has it.
const EMAIL_REFUSALS = new Set(["Email is required", "Enter a valid email address", "Email already registered"]);

async function postAuthJson(path, body) {
  let res;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Request failed");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(typeof data.detail === "string" ? data.detail : "Request failed");
    error.status = res.status;
    throw error;
  }
  return data;
}

async function exchangeOauthCode(body) {
  const data = await postAuthJson("/api/auth/oauth/exchange", body);
  if (!data.token) throw new Error("Request failed");
  return data;
}

/**
 * Sign-in, registration and account recovery. `welcome` is the composition
 * root's hold on the page after registration: while `welcome.active`, a
 * signed-in newcomer stays here to choose interests.
 */
export function useAuthentication({ navigation: navigationModule, session: sessionModule, toasts: toastsModule, preferences: preferencesModule, market, welcome }) {
  const { activeView, setActiveView, returnView } = navigationModule;
  const { acceptSession, loadProfile, endSession, token, profileUser, apiFetch, guestOpen } = sessionModule;
  const { addToast } = toastsModule;
  const { language } = preferencesModule;
  const copy = authPageText(language, { guestOpen });

  const marketWelcome = useRef(null);
  const wipeRef = useRef(null);
  // Change screens behind the liquid when the page is open, at once otherwise.
  const transition = (update, tone) => (wipeRef.current ? wipeRef.current(update, tone) : update());

  const [authTab, setAuthTab] = useState("login");
  const [registerStep, setRegisterStep] = useState("contact");
  const [authFlow, setAuthFlow] = useState(null);

  const [loginForm, setLoginForm] = useState({ email: "", password: "", otp: "" });
  const [authOtpRequired, setAuthOtpRequired] = useState(false);
  const [registerForm, setRegisterForm] = useState(EMPTY_REGISTRATION);
  const [emailInvalid, setEmailInvalid] = useState(false);
  const [authCode, setAuthCode] = useState("");
  const [resetNewPassword, setResetNewPassword] = useState("");
  const [interests, setInterests] = useState([]);
  const [splash, setSplash] = useState(null);

  const [rememberLogin, setRememberLogin] = useState(() => localStorage.getItem(AUTH_REMEMBER_KEY) !== "0");
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState(NO_MESSAGE);

  const [resendAt, setResendAt] = useState(0);
  const [resendTick, setResendTick] = useState(0);
  // null until the server answers whether it can send mail.
  const [emailCodesEnabled, setEmailCodesEnabled] = useState(null);

  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  // Set by the app's «Создать аккаунт»: the form opens on registration.
  const wantsAccount = useRef(false);

  useEffect(() => {
    if (activeView !== "auth") return undefined;
    const register = wantsAccount.current || (!returnView && new URLSearchParams(window.location.search).get("tab") === "register");
    wantsAccount.current = false;
    setAuthTab(register ? "register" : "login");
    setRegisterStep("contact");
    setMessage(NO_MESSAGE);
    let alive = true;
    fetch("/api/auth/options")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (alive && data) setEmailCodesEnabled(Boolean(data.email_codes)); })
      .catch(() => {});
    return () => { alive = false; };
  }, [activeView, returnView]);

  useEffect(() => {
    // Leaving the login screen drops a reset nobody asked a code for yet; a form
    // that waits for an emailed code stays.
    if (activeView !== "auth") setAuthFlow((flow) => (flow?.kind === "forgot" && flow.step === "email" ? null : flow));
  }, [activeView]);

  useLayoutEffect(() => {
    // The app's tabs and stars open the login from anywhere down a page.
    if (nativeApp && activeView === "auth") window.scrollTo(0, 0);
  }, [activeView]);

  useEffect(() => {
    if (!authFlow || resendAt <= Date.now()) return undefined;
    const timer = window.setTimeout(() => setResendTick((n) => n + 1), 1000);
    return () => window.clearTimeout(timer);
  }, [authFlow, resendAt, resendTick]);

  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const oauthError = hash.get("oauth_error") || hash.get("error");
    const oauthCode = hash.get("oauth_code");
    const provider = hash.get("provider") || hash.get("oauth");

    if (oauthError) {
      addToast(decodeURIComponent(oauthError.replace(/\+/g, " ")), "error");
      clearHash();
    } else if (oauthCode) {
      // The redirect carries a short-lived one-time code, never the token
      // itself (a token in the URL survives in history/logs). Exchange it.
      clearHash();
      exchangeOauthCode({ code: oauthCode })
        .then((data) => finishOauthLogin(data.token, data.provider || provider))
        .catch((error) => {
          if (/two-factor code required/i.test(error.message)) {
            // The provider proved the inbox, not the second factor: the
            // server holds the code until the authenticator code arrives.
            setAuthFlow({ kind: "oauth-otp", oauthCode, provider });
            setAuthCode("");
            setActiveView("auth");
          } else addToast(translateAuthError(error.message, language), "error");
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clearHash = () => {
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  };

  const fail = (error) => setMessage({ text: translateAuthError(error.message, language), error: true });

  /** One request at a time; a refusal goes to `refused`, or under the form. */
  const submit = async (work, refused = fail) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setMessage(NO_MESSAGE);
    try {
      await work();
    } catch (error) {
      refused(error);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };

  // --- Moving between screens ------------------------------------------------

  const showTab = (tab, text = "") => {
    setAuthFlow(null);
    setAuthCode("");
    setResetNewPassword("");
    setShowPassword(false);
    setAuthTab(tab);
    setRegisterStep("contact");
    setMessage({ text, error: false });
  };

  const showFlow = (flow) => {
    setAuthFlow(flow);
    setAuthCode("");
    setResetNewPassword("");
    setShowPassword(false);
    setMessage(NO_MESSAGE);
  };

  const startEmailVerification = (data, origin, password, fullName) => transition(() => {
    showFlow({ kind: "verify", origin, email: data.email, password, full_name: fullName });
    setResendAt(Date.now() + (data.retry_after || 60) * 1000);
  });

  // --- Sessions ----------------------------------------------------------------

  // Where a finished sign-in leads. A locked screen opens by itself. Otherwise the
  // login is a step aside from reading, so it returns to the page it was opened
  // from and leaves no login form in the Back history. On the website a login
  // reached by its own address, with no page of the site before it, opens `websiteView`.
  const leaveLogin = (websiteView) => {
    if (returnView) return;
    if (!nativeApp && window.history.state?.view !== "auth") setActiveView(websiteView);
    else if (window.history.length > 1) window.history.back();
    else setActiveView("market");
  };

  const openDestination = () => {
    welcome.end();
    leaveLogin("profile");
  };

  function finishOauthLogin(newToken, providerName) {
    acceptSession({ token: newToken }, { remember: rememberLogin });
    const providerLabel = providerName === "google" ? "Google" : providerName || "";
    addToast(providerLabel ? `${providerLabel}: ${t(language, "auth.messages.loginOk")}` : t(language, "auth.messages.loginOk"), "success");
    let from = null;
    try {
      from = sessionStorage.getItem(RETURN_KEY);
      sessionStorage.removeItem(RETURN_KEY);
      if (from) window.history.replaceState({}, "", new URL(from, window.location.origin));
    } catch { from = null; /* storage blocked, or not an address of this site */ }
    if (!from) { openDestination(); return; }
    welcome.end();
    window.dispatchEvent(new PopStateEvent("popstate"));
  }

  const finishSignIn = async (data) => {
    flushSync(() => {
      acceptSession(data, { remember: rememberLogin });
      setAuthOtpRequired(false);
      showTab("login");
      setLoginForm((form) => ({ ...form, password: "", otp: "" }));
      openDestination();
    });
    addToast(t(language, "auth.messages.loginOk"), "success");
    await loadProfile();
  };

  const finishRegistration = (data) => transition(() => {
    acceptSession(data, { remember: rememberLogin });
    showTab("login");
    setRegisterForm(EMPTY_REGISTRATION);
    setInterests([]);
    welcome.begin();
  });

  // The code was right, but a two-factor account still owes its authenticator code.
  const askAuthenticatorAtLogin = (email, text) => transition(() => {
    showTab("login", text);
    setLoginForm((form) => ({ ...form, email, otp: "" }));
    setAuthOtpRequired(true);
  });

  // --- Forms ---------------------------------------------------------------------

  const signIn = (credentials) => submit(async () => {
    const data = await postAuthJson("/api/auth/login", { otp: "", ...credentials, language });
    if (data.verification_required) startEmailVerification(data, "login", credentials.password, "");
    else await finishSignIn(data);
  }, (error) => {
    if (/two-factor code required/i.test(error.message)) setAuthOtpRequired(true);
    fail(error);
  });

  const handleLogin = (event) => {
    event.preventDefault();
    signIn(loginForm);
  };

  const handleContact = (event) => {
    event.preventDefault();
    const email = registerForm.email.trim();
    if (!EMAIL_SHAPE.test(email)) {
      setEmailInvalid(true);
      event.currentTarget.querySelector("input[type=email]").focus();
      return;
    }
    transition(() => {
      setRegisterForm((form) => ({ ...form, email }));
      setShowPassword(false);
      setMessage(NO_MESSAGE);
      setRegisterStep("password");
    });
  };

  const handleRegister = (event) => {
    event.preventDefault();
    submit(async () => {
      const data = await postAuthJson("/api/auth/register", { ...registerForm, language });
      if (data.verification_required) startEmailVerification(data, "register", registerForm.password, registerForm.full_name);
      else finishRegistration(data);
    }, (error) => {
      if (EMAIL_REFUSALS.has(error.message)) transition(() => { setRegisterStep("contact"); fail(error); });
      else fail(error);
    });
  };

  const verifyEmail = (code) => submit(async () => {
    const data = await postAuthJson("/api/auth/email/verify", {
      email: authFlow.email,
      code,
      password: authFlow.password || undefined,
      full_name: authFlow.full_name || undefined,
    });
    if (!data.token) askAuthenticatorAtLogin(authFlow.email, copy.verifiedSignIn);
    else if (authFlow.origin === "register") finishRegistration(data);
    else await finishSignIn(data);
  }, (error) => {
    // A refused code is retyped; after a network failure the same one is resent.
    if (error.status === 400) setAuthCode("");
    fail(error);
  });

  const verifyOauthOtp = (otp) => submit(async () => {
    const data = await exchangeOauthCode({ code: authFlow.oauthCode, otp });
    showTab("login");
    finishOauthLogin(data.token, data.provider || authFlow.provider);
  }, (error) => {
    if (/invalid two-factor code/i.test(error.message)) {
      setAuthCode("");
      fail(error);
    } else if (error.status) {
      // Spent or expired (or too many wrong codes): start the sign-in again.
      transition(() => { showTab("login"); fail(error); });
    } else fail(error);
  });

  const handleForgotRequest = (event) => {
    event.preventDefault();
    submit(async () => {
      await postAuthJson("/api/auth/password/forgot", { email: authFlow.email, language });
      transition(() => {
        showFlow({ kind: "forgot", step: "code", email: authFlow.email.trim().toLowerCase() });
        setResendAt(Date.now() + 60 * 1000);
      });
    });
  };

  const handlePasswordReset = (event) => {
    event.preventDefault();
    submit(async () => {
      const data = await postAuthJson("/api/auth/password/reset", {
        email: authFlow.email,
        code: authCode,
        new_password: resetNewPassword,
      });
      if (data.token) await finishSignIn(data);
      else askAuthenticatorAtLogin(authFlow.email, copy.resetDone);
    });
  };

  const handleResendCode = () => submit(async () => {
    const path = authFlow.kind === "forgot" ? "/api/auth/password/forgot" : "/api/auth/email/resend";
    await postAuthJson(path, { email: authFlow.email, language });
    setResendAt(Date.now() + 60 * 1000);
    setMessage({ text: copy.resent, error: false });
  });

  const handleGoogleLogin = () => {
    localStorage.setItem(AUTH_REMEMBER_KEY, rememberLogin ? "1" : "0");
    // Google brings the reader back to the home page: remember what they were reading.
    const from = returnView ? window.location.pathname + window.location.search : window.history.state?.from;
    try {
      if (from) sessionStorage.setItem(RETURN_KEY, from);
      else sessionStorage.removeItem(RETURN_KEY);
    } catch { /* storage blocked: the profile opens instead */ }
    window.location.href = "/api/auth/oauth/google/start";
  };

  const handleLogout = async () => {
    const revoked = endSession();
    setMessage(NO_MESSAGE);
    // Where reading needs no account, signing out leaves the reader on a page
    // that is open to everyone, or takes them from their own one to the market.
    if (!guestOpen) setActiveView("auth");
    else if (nativeApp || !(activeView === "main" || guestView(activeView))) setActiveView("market");
    addToast(t(language, "auth.messages.logoutOk"), "info");
    await revoked;
  };

  // --- Welcome after registration ----------------------------------------------

  // The splash covers the page; the reader's own destination loads under it.
  const finishWelcome = (interestsSaved) => transition(() => {
    setMessage(NO_MESSAGE);
    setSplash({ name: profileUser.full_name?.trim(), interestsSaved });
    welcome.end();
    leaveLogin("market");
  }, "success");

  const handleInterests = (event) => {
    event.preventDefault();
    submit(async () => {
      if (interests.length) {
        const res = await apiFetch("/api/profile/preferences", { method: "PATCH", body: JSON.stringify({ investment_interests: interests }) });
        if (!res.ok) throw new Error("Request failed");
        loadProfile().catch(() => {});
      }
      finishWelcome(interests.length > 0);
    }, () => setMessage({ text: copy.interestsFailed, error: true }));
  };

  // --- What the page shows ---------------------------------------------------------

  const screen = welcome.active ? "interests"
    : token && profileUser ? "account"
      : authFlow?.kind === "forgot" ? (authFlow.step === "code" ? "reset" : "forgot")
        : authFlow ? authFlow.kind
          : authTab === "login" ? "login" : registerStep;

  // Registration's steps as this server runs them: no code step without mail.
  const steps = ["contact", "password", ...(emailCodesEnabled === false ? [] : ["verify"]), "interests"];
  const registering = screen !== "verify" || authFlow.origin === "register";
  const step = registering ? steps.indexOf(screen) : -1;

  const auth = {
    copy, language, screen, steps, step, message, pending, profileUser,
    loginForm, setLoginForm, authOtpRequired, rememberLogin, setRememberLogin, emailCodesEnabled,
    registerForm, setRegisterForm, emailInvalid, setEmailInvalid,
    authFlow, setAuthFlow, authCode, setAuthCode, resetNewPassword, setResetNewPassword,
    resendWait: Math.max(0, Math.ceil((resendAt - Date.now()) / 1000)),
    showPassword, togglePassword: () => setShowPassword((shown) => !shown),
    openLogin: () => transition(() => showTab("login")),
    openRegister: () => transition(() => showTab("register")),
    openForgot: () => transition(() => showFlow({ kind: "forgot", step: "email", email: loginForm.email })),
    changeEmail: () => transition(() => showTab("register")),
    submitCode: (code) => (authFlow.kind === "oauth-otp" ? verifyOauthOtp(code) : verifyEmail(code)),
    handleLogin, handleContact, handleRegister, handleForgotRequest, handlePasswordReset, handleResendCode,
    // Google refuses its sign-in page inside an app's WebView; the app gets
    // native Google sign-in (uzstock-mobile phase 2).
    handleGoogleLogin: nativeApp ? null : handleGoogleLogin,
    signInAsGuest: testGuest ? () => signIn(testGuest) : null,
    handleLogout, openProfile: () => setActiveView("profile"),
    interests, handleInterests,
    toggleInterest: (key) => setInterests((chosen) => (chosen.includes(key) ? chosen.filter((item) => item !== key) : [...chosen, key])),
    skipInterests: () => finishWelcome(false),
  };

  const view = <>
    {/* A web visitor who clicked the board is told why it needs an account; the
        app opens on this login screen by design, so it is not covered over. */}
    {!token && returnView === "market" && !nativeApp && (
      <MarketWelcomeDialog language={language} dialogRef={marketWelcome}
        onClose={() => document.getElementById("auth-page-title")?.focus()} onAuthTab={showTab} />
    )}
    {activeView === "auth" && <AuthView auth={auth} wipeRef={wipeRef} intro={!token} />}
  </>;
  // Apart from `view`: it is drawn over the change of page, which draws `view` anew.
  const welcomeSplash = splash && token && <WelcomeSplash {...splash} copy={copy} language={language} market={market} onClose={() => setSplash(null)} />;
  return { openRegistration: () => { wantsAccount.current = true; setActiveView("auth"); }, handleLogout, showMarketWelcome: () => marketWelcome.current?.showModal(), view, welcomeSplash };
}
