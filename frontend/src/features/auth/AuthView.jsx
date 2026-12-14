import { useEffect, useRef } from "react";
import { PasswordMeter } from "../../PasswordMeter.jsx";
import { passwordStrength } from "../../lib/passwordStrength.js";
import { t } from "../../shared/i18n.jsx";
import { INTERESTS, interestLabel } from "../../shared/investmentInterests.js";
import { AuthScene } from "./AuthScene.jsx";
import { useLiquidWipe } from "./useLiquidWipe.js";

const CODE_LENGTH = 6;

/** A sentence with its {email} set apart, so a long address can wrap. */
function WithEmail({ text, email }) {
  const [before, after = ""] = text.split("{email}");
  return <>{before}<strong>{email}</strong>{after}</>;
}

function Heading({ title, children }) {
  return (
    <div className="auth-hub-heading">
      <h1 id="auth-page-title" tabIndex={-1}>{title}</h1>
      {children ? <p>{children}</p> : null}
    </div>
  );
}

function PrimaryButton({ pending, className = "", ...props }) {
  return <button className={`auth-primary-button ${className}`} type="submit" aria-busy={pending || undefined} {...props} />;
}

function PasswordInput({ label, shown, onToggle, copy, ...input }) {
  return (
    <label className="auth-field">
      <span>{label}</span>
      <span className="auth-password-field">
        <input type={shown ? "text" : "password"} required {...input} />
        <button type="button" className="auth-password-toggle" aria-label={shown ? copy.hidePassword : copy.showPassword} aria-pressed={shown} onClick={onToggle}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" />
            <circle cx="12" cy="12" r="2.5" />
          </svg>
        </button>
      </span>
    </label>
  );
}

/**
 * Six cells drawn over one real input, so pasting, SMS/mail autofill and screen
 * readers meet an ordinary field. The caret always sits after the last digit,
 * because that is the cell the drawing marks.
 */
function CodeInput({ label, value, onChange, onComplete }) {
  const change = (event) => {
    const code = event.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH);
    onChange(code);
    if (code.length === CODE_LENGTH && code !== value) onComplete?.(code);
  };
  const keepCaretLast = ({ currentTarget: input }) => {
    const end = input.value.length;
    if (input.selectionStart === input.selectionEnd && input.selectionStart !== end) input.setSelectionRange(end, end);
  };
  return (
    <label className="auth-field">
      <span>{label}</span>
      <span className="auth-code">
        <input className="auth-code-input" type="text" inputMode="numeric" autoComplete="one-time-code"
          value={value} onChange={change} onSelect={keepCaretLast} required />
        <span className="auth-code-cells" aria-hidden="true">
          {Array.from({ length: CODE_LENGTH }, (_, i) => (
            <span key={i} className={i < value.length ? "is-full" : i === value.length ? "is-next" : ""}>{value[i] || ""}</span>
          ))}
        </span>
      </span>
    </label>
  );
}

function GoogleButton({ copy, onClick }) {
  if (!onClick) return null;
  return <>
    <div className="auth-divider"><span>{copy.divider}</span></div>
    <button className="auth-google-button" type="button" onClick={onClick}>
      <span className="auth-google-mark" aria-hidden="true">G</span>
      {copy.google}
    </button>
  </>;
}

function LoginScreen({ auth }) {
  const { copy, language, loginForm, setLoginForm, pending } = auth;
  return <>
    <Heading title={copy.title}>{copy.subtitle}</Heading>
    <form className="auth-hub-form" onSubmit={auth.handleLogin}>
      <label className="auth-field">
        <span>{t(language, "auth.login.email")}</span>
        <input type="email" autoComplete="email" value={loginForm.email} placeholder="name@example.com" required
          onChange={(event) => setLoginForm({ ...loginForm, email: event.target.value })} />
      </label>
      <PasswordInput label={t(language, "auth.login.password")} copy={copy} shown={auth.showPassword} onToggle={auth.togglePassword}
        autoComplete="current-password" placeholder="••••••••" value={loginForm.password}
        onChange={(event) => setLoginForm({ ...loginForm, password: event.target.value })} />
      {auth.authOtpRequired ? (
        <CodeInput label={copy.otpLabel} value={loginForm.otp} onChange={(otp) => setLoginForm((form) => ({ ...form, otp }))} />
      ) : null}
      <div className="auth-row">
        <label className="auth-remember">
          <input type="checkbox" checked={auth.rememberLogin} onChange={(event) => auth.setRememberLogin(event.target.checked)} />
          <span>{copy.remember}</span>
        </label>
        {auth.emailCodesEnabled ? (
          <button className="auth-link-button" type="button" onClick={auth.openForgot}>{copy.forgotLink}</button>
        ) : null}
      </div>
      <PrimaryButton pending={pending}>{t(language, "auth.login.submit")}</PrimaryButton>
      {auth.signInAsGuest ? (
        <button className="auth-guest-button" type="button" onClick={auth.signInAsGuest}>
          {copy.guest}<span>{copy.guestNote}</span>
        </button>
      ) : null}
    </form>
    <GoogleButton copy={copy} onClick={auth.handleGoogleLogin} />
    <p className="auth-switch">{copy.noAccount} <button type="button" className="auth-link-button" onClick={auth.openRegister}>{copy.create}</button></p>
  </>;
}

function ContactScreen({ auth }) {
  const { copy, language, registerForm, setRegisterForm, emailInvalid } = auth;
  return <>
    <Heading title={copy.registerTitle}>{copy.registerSubtitle}</Heading>
    <form className="auth-hub-form" onSubmit={auth.handleContact} noValidate>
      <label className="auth-field">
        <span>{t(language, "auth.register.fullName")} <small>{copy.optional}</small></span>
        <input type="text" autoComplete="name" maxLength={120} value={registerForm.full_name}
          onChange={(event) => setRegisterForm({ ...registerForm, full_name: event.target.value })} />
      </label>
      <label className="auth-field">
        <span>{t(language, "auth.register.email")}</span>
        <input type="email" autoComplete="email" value={registerForm.email} placeholder="name@example.com" required
          aria-invalid={emailInvalid || undefined} aria-describedby={emailInvalid ? "auth-email-error" : undefined}
          onChange={(event) => { setRegisterForm({ ...registerForm, email: event.target.value }); auth.setEmailInvalid(false); }} />
        {emailInvalid ? <span className="auth-field-error" id="auth-email-error" role="alert">{copy.emailInvalid}</span> : null}
      </label>
      <PrimaryButton>{copy.next}</PrimaryButton>
    </form>
    <GoogleButton copy={copy} onClick={auth.handleGoogleLogin} />
    <p className="auth-switch">{copy.haveAccount} <button type="button" className="auth-link-button" onClick={auth.openLogin}>{copy.signIn}</button></p>
  </>;
}

function PasswordScreen({ auth }) {
  const { copy, language, registerForm, setRegisterForm, pending } = auth;
  const who = { email: registerForm.email, fullName: registerForm.full_name };
  return <>
    <Heading title={copy.passwordTitle}><WithEmail text={copy.passwordSubtitle} email={registerForm.email} /></Heading>
    <form className="auth-hub-form" onSubmit={auth.handleRegister}>
      {/* Password managers file the new password under this address. */}
      <input className="auth-username" type="text" autoComplete="username" value={registerForm.email} readOnly tabIndex={-1} aria-hidden="true" />
      <PasswordInput label={t(language, "auth.register.password")} copy={copy} shown={auth.showPassword} onToggle={auth.togglePassword}
        autoComplete="new-password" placeholder={copy.passwordPlaceholder} aria-describedby="register-password-meter" value={registerForm.password}
        onChange={(event) => setRegisterForm({ ...registerForm, password: event.target.value })} />
      <div id="register-password-meter" className="auth-meter">
        <PasswordMeter password={registerForm.password} language={language} {...who} />
      </div>
      <PrimaryButton pending={pending} disabled={!passwordStrength(registerForm.password, who).acceptable}>
        {t(language, "auth.register.submit")}
      </PrimaryButton>
    </form>
    <button className="auth-link-button auth-back" type="button" onClick={auth.changeEmail}>{copy.changeEmail}</button>
  </>;
}

function ResendButton({ auth }) {
  const { copy, resendWait } = auth;
  return (
    <button className="auth-link-button" type="button" disabled={resendWait > 0} onClick={auth.handleResendCode}>
      {resendWait > 0 ? copy.resendIn.replace("{seconds}", resendWait) : copy.resend}
    </button>
  );
}

// The emailed sign-up code, or the authenticator code a Google sign-in still owes.
function CodeScreen({ auth, oauth }) {
  const { copy, authFlow, authCode, pending } = auth;
  const registering = authFlow.origin === "register";
  return <>
    <Heading title={oauth ? copy.otpTitle : copy.verifyTitle}>
      {oauth ? copy.otpSubtitle : <WithEmail text={copy.verifySubtitle} email={authFlow.email} />}
    </Heading>
    <form className="auth-hub-form" onSubmit={(event) => { event.preventDefault(); auth.submitCode(authCode); }}>
      <CodeInput label={oauth ? copy.otpLabel : copy.codeLabel} value={authCode} onChange={auth.setAuthCode} onComplete={auth.submitCode} />
      {oauth ? null : <div className="auth-row">
        {registering ? <button className="auth-link-button" type="button" onClick={auth.changeEmail}>{copy.changeEmail}</button> : null}
        <ResendButton auth={auth} />
      </div>}
      <PrimaryButton pending={pending} disabled={authCode.length !== CODE_LENGTH}>{copy.verifySubmit}</PrimaryButton>
    </form>
    {registering ? null : <button className="auth-link-button auth-back" type="button" onClick={auth.openLogin}>{copy.back}</button>}
  </>;
}

function ForgotScreen({ auth }) {
  const { copy, language, authFlow, setAuthFlow, pending } = auth;
  return <>
    <Heading title={copy.forgotTitle}>{copy.forgotSubtitle}</Heading>
    <form className="auth-hub-form" onSubmit={auth.handleForgotRequest}>
      <label className="auth-field">
        <span>{t(language, "auth.login.email")}</span>
        <input type="email" autoComplete="email" value={authFlow.email} placeholder="name@example.com" required
          onChange={(event) => setAuthFlow({ ...authFlow, email: event.target.value })} />
      </label>
      <PrimaryButton pending={pending}>{copy.forgotSubmit}</PrimaryButton>
    </form>
    <button className="auth-link-button auth-back" type="button" onClick={auth.openLogin}>{copy.back}</button>
  </>;
}

function ResetScreen({ auth }) {
  const { copy, language, authFlow, authCode, resetNewPassword, pending } = auth;
  const ready = authCode.length === CODE_LENGTH && passwordStrength(resetNewPassword, { email: authFlow.email }).acceptable;
  return <>
    <Heading title={copy.forgotTitle}><WithEmail text={copy.resetSubtitle} email={authFlow.email} /></Heading>
    <form className="auth-hub-form" onSubmit={auth.handlePasswordReset}>
      <CodeInput label={copy.codeLabel} value={authCode} onChange={auth.setAuthCode} />
      <input className="auth-username" type="text" autoComplete="username" value={authFlow.email} readOnly tabIndex={-1} aria-hidden="true" />
      <PasswordInput label={copy.newPassword} copy={copy} shown={auth.showPassword} onToggle={auth.togglePassword}
        autoComplete="new-password" placeholder={copy.passwordPlaceholder} aria-describedby="reset-password-meter" value={resetNewPassword}
        onChange={(event) => auth.setResetNewPassword(event.target.value)} />
      <div id="reset-password-meter" className="auth-meter">
        <PasswordMeter password={resetNewPassword} email={authFlow.email} language={language} />
      </div>
      <PrimaryButton pending={pending} disabled={!ready}>{copy.resetSubmit}</PrimaryButton>
    </form>
    <div className="auth-row">
      <button className="auth-link-button" type="button" onClick={auth.openLogin}>{copy.back}</button>
      <ResendButton auth={auth} />
    </div>
  </>;
}

function InterestsScreen({ auth }) {
  const { copy, language, interests, pending } = auth;
  return <>
    <Heading title={copy.interestsTitle}>{copy.interestsSubtitle}</Heading>
    <form className="auth-hub-form" onSubmit={auth.handleInterests}>
      <div className="auth-chips" role="group" aria-labelledby="auth-page-title">
        {INTERESTS.map((row) => (
          <button key={row[0]} type="button" aria-pressed={interests.includes(row[0])} onClick={() => auth.toggleInterest(row[0])}>
            {interestLabel(row, language)}
          </button>
        ))}
      </div>
      <PrimaryButton pending={pending}>{copy.interestsSubmit}</PrimaryButton>
    </form>
    <button className="auth-link-button auth-back" type="button" onClick={auth.skipInterests}>{copy.skip}</button>
  </>;
}

function DoneScreen({ auth }) {
  const { copy, language, interests, profileUser } = auth;
  const name = profileUser.full_name?.trim();
  return <div className="auth-done">
    <svg width="96" height="96" viewBox="0 0 96 96" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="48" cy="48" r="38" /><path d="m31 49 11 11 23-24" />
    </svg>
    <Heading title={name ? `${copy.doneTitle}, ${name}` : copy.doneTitle}>
      <WithEmail text={copy.doneSubtitle} email={profileUser.email} />
    </Heading>
    {interests.length ? <p className="auth-done-topics">
      {INTERESTS.filter((row) => interests.includes(row[0])).map((row) => <span key={row[0]}>{interestLabel(row, language)}</span>)}
    </p> : null}
    <PrimaryButton type="button" className="is-success" onClick={auth.finishWelcome}>{auth.returning ? copy.next : copy.openMarket}</PrimaryButton>
  </div>;
}

function SignedInScreen({ auth }) {
  const { copy, language, profileUser } = auth;
  return <>
    <Heading title={copy.signedInTitle}>{copy.signedInSubtitle}</Heading>
    <div className="auth-account-summary">
      <strong>{profileUser.full_name || profileUser.email}</strong>
      <span>{profileUser.email}</span>
    </div>
    <PrimaryButton type="button" onClick={auth.openProfile}>{copy.openProfile}</PrimaryButton>
    <button className="auth-secondary-button" type="button" onClick={auth.handleLogout}>{t(language, "auth.logout")}</button>
  </>;
}

const SCREENS = {
  login: LoginScreen,
  contact: ContactScreen,
  password: PasswordScreen,
  verify: CodeScreen,
  "oauth-otp": (props) => <CodeScreen {...props} oauth />,
  forgot: ForgotScreen,
  reset: ResetScreen,
  interests: InterestsScreen,
  done: DoneScreen,
  account: SignedInScreen,
};

export function AuthView({ auth, wipeRef, intro }) {
  const { copy, screen, steps, step } = auth;
  const card = useRef(null);
  const canvas = useRef(null);
  const content = useRef(null);
  useLiquidWipe({ wipeRef, cardRef: card, canvasRef: canvas, contentRef: content, intro });

  // A new screen takes the keyboard with it. Touch devices get the heading
  // instead of a field, so the on-screen keyboard does not cover the step.
  const shown = useRef(screen);
  useEffect(() => {
    if (shown.current === screen) return;
    shown.current = screen;
    const field = window.matchMedia("(pointer: fine)").matches
      && content.current.querySelector("input:not([type=checkbox]):not([readonly])");
    (field || content.current.querySelector("h1")).focus({ preventScroll: true });
    if (card.current.getBoundingClientRect().top < 0) card.current.scrollIntoView({ block: "start" });
  }, [screen]);

  const Screen = SCREENS[screen];
  return (
    <section className="auth-hub-page" aria-labelledby="auth-page-title">
      <AuthScene />
      <div className="auth-layout-grid">
        <aside className="auth-side">
          <p className="auth-slogan">{copy.slogan.map((line) => <span key={line}>{line} </span>)}</p>
          <p className="auth-lead">{copy.lead}</p>
          {step >= 0 ? (
            <ol className="auth-road" aria-label={copy.stepsLabel}>
              {steps.map((key, i) => (
                <li key={key} className={i < step ? "is-done" : ""} aria-current={i === step ? "step" : undefined}>
                  <i aria-hidden="true">{i < step ? "✓" : i + 1}</i>{copy.steps[key]}
                </li>
              ))}
            </ol>
          ) : null}
        </aside>
        <div className="auth-main">
          <article className="auth-hub-card" ref={card}>
            <div ref={content}>
              <div className="auth-body" key={screen} data-screen={screen}>
                {step >= 0 && step < steps.length ? <div className="auth-progress">
                  <p>{copy.stepOf.replace("{step}", step + 1).replace("{total}", steps.length)}</p>
                  <div aria-hidden="true">{steps.map((key, i) => <span key={key} className={i <= step ? "is-on" : ""} />)}</div>
                </div> : null}
                <Screen auth={auth} />
                <div className={`auth-message${auth.message.error ? " is-error" : ""}`} role="status" aria-live="polite">{auth.message.text}</div>
              </div>
            </div>
            <canvas className="auth-liquid" ref={canvas} aria-hidden="true" />
          </article>
          <p className="auth-privacy-note">{copy.privacy}</p>
        </div>
      </div>
    </section>
  );
}
