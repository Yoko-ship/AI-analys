import { matchesSecurity } from "../../lib/nameSearch.js";
import { Suspense, useEffect, useState } from "react";
import { t } from "../../shared/i18n.jsx";
import { ProfileAvatar, readFileAsDataUrl } from "./avatar.jsx";
import { formatDateLabel, formatMarketNumber, formatSignedPercent } from "../../shared/format.jsx";
import { Icons } from "../../shared/Icons.jsx";
import { InvestmentInterests, AccountSecuritySummary } from "./InvestmentInterests.jsx";
import { PortfolioView, PortfolioPreview } from "../portfolio/index.js";
import { ProfileGlyph } from "./ProfileGlyph.jsx";
import { profileMarketQuote } from "../../shared/marketModel.jsx";
import { ProfileAccountCenter, ProfileFavoriteEditor, ProfileNoteEditor } from "./Editors.jsx";
import { AppWatchlist } from "../../app/AppWatchlist.jsx";
import { isNativeApp } from "../../lib/nativeApp.js";

// The app has a tab of its own for the watchlist, so the profile does not
// repeat it there; and a CSV download has nowhere to land inside the app.
const nativeApp = isNativeApp();

export function useProfile({ session: sessionModule, toasts: toastsModule, preferences: preferencesModule, navigation: navigationModule, market: marketModule, auth: authModule, favorites: favoritesModule }) {
  const { profile, token, user, saveProfile, loadProfile, profileUser, apiFetch, hasProAccess } = sessionModule;
  const { addToast } = toastsModule;
  const [workspaceTab,setWorkspaceTab]=useState("overview");
  const label=(ru,en,uz)=>language==="en"?en:language==="uz"?uz:ru;
  const { language, theme, setLanguage, setTheme } = preferencesModule;
  const { activeView, setActiveView, openCompanyPage } = navigationModule;
  const { companies, marketRows, securitiesMap, marketTradeStats } = marketModule;
  const { handleLogout } = authModule;
  const { handleToggleFavorite } = favoritesModule;
  const [profileForm, setProfileForm] = useState({ full_name: "" });
  const [watchSearch, setWatchSearch] = useState("");

  const [profileAvatarFile, setProfileAvatarFile] = useState(null);

  const [profileAvatarPreview, setProfileAvatarPreview] = useState("");

  const [showProfileEdit, setShowProfileEdit] = useState(false);

  const [profileSettingsTab, setProfileSettingsTab] = useState("profile");

  const [profileFavoriteEditor, setProfileFavoriteEditor] = useState(null);

  const [profileNoteEditor, setProfileNoteEditor] = useState({ open: false, note: null });

  const [profileSaving, setProfileSaving] = useState(false);

  const [profileAvatarCleared, setProfileAvatarCleared] = useState(false);

  useEffect(() => {
    if (profile?.user?.full_name || profile?.user?.email) {
      setProfileForm((prev) =>
        prev.full_name && prev.full_name !== ""
          ? prev
          : {
              full_name: profile.user.full_name || "",
            }
      );
    }
  }, [profile]);

  const handleProfileSave = async (event) => {
    event.preventDefault();
    if (!token) {
      addToast(t(language, "auth.messages.authRequired"), "error");
      return;
    }

    const payload = {};
    const nextName = profileForm.full_name.trim();
    const currentName = (profile?.user?.full_name ?? user?.full_name ?? "").trim();

    if (nextName !== currentName) {
      payload.full_name = nextName;
    }

    if (profileAvatarFile) {
      payload.avatar_data_url = await readFileAsDataUrl(profileAvatarFile);
    } else if (profileAvatarCleared) {
      payload.avatar_data_url = null;
    }

    if (!Object.keys(payload).length) {
      addToast(t(language, "profile.noChanges"), "info");
      return;
    }

    setProfileSaving(true);
    try {
      const data = await saveProfile(payload);
      if (!data) return; // The session changed while the edit was in flight.
      setProfileAvatarFile(null);
      setProfileAvatarPreview("");
      setProfileAvatarCleared(false);
      setProfileForm({ full_name: data.user.full_name || "" });
      setShowProfileEdit(false);
      addToast(t(language, "profile.save"), "success");
      await loadProfile();
    } catch (error) {
      addToast(error.message, "error");
    } finally {
      setProfileSaving(false);
    }
  };

  const profileAvatar = profileUser?.avatar_data_url;

  const profileHistory = Array.isArray(profile?.recent_analyses) ? profile.recent_analyses : [];

  const profileFavorites = Array.isArray(profile?.favorites) ? profile.favorites : [];
  const watchLabel = language === "en" ? "Search watchlist" : language === "uz" ? "Tanlanganlardan qidirish" : "Поиск в избранном";
  const exportWatchLabel = language === "en" ? "Export watchlist CSV" : language === "uz" ? "Tanlanganlarni CSV eksport qilish" : "Экспорт избранного CSV";
  const shownFavorites = profileFavorites.filter(item => matchesSecurity(watchSearch, [item.ticker], [item.company_name]));
  const exportWatchlist = () => {
    const cell = value => `"${String(value ?? "").replace(/^[=+@-]/, "'$&").replace(/"/g, '""')}"`;
    const rows = [["Ticker", "Company", "Price UZS", "Change %"], ...shownFavorites.map(item => {
      const quote = profileMarketQuote(item.ticker, marketRows, securitiesMap);
      return [item.ticker, item.company_name || "", quote.price, quote.change];
    })];
    const url = URL.createObjectURL(new Blob(["\ufeff" + rows.map(row => row.map(cell).join(";")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = "uzstock-watchlist.csv"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const profileNotes = Array.isArray(profile?.notes) ? profile.notes : [];

  const profileSecurity = profile?.security || {};

  const profileMemberSince = profileUser?.created_at ? `${t(language, "profile.memberSince")} ${formatDateLabel(profileUser.created_at, language)}` : "";

  const displayedProfileAvatar = profileAvatarPreview || (profileAvatarCleared ? "" : profileAvatar || "");

  const onAvatarChange = async (event) => {
    const file = event.target.files?.[0];
    if (!file) {
      setProfileAvatarFile(null);
      setProfileAvatarPreview("");
      return;
    }
    if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
      event.target.value = "";
      setProfileAvatarFile(null);
      setProfileAvatarPreview("");
      addToast(t(language, "profile.avatarInvalid"), "error");
      return;
    }
    if (file.size > 512 * 1024) {
      event.target.value = "";
      setProfileAvatarFile(null);
      setProfileAvatarPreview("");
      addToast(t(language, "profile.avatarTooLarge"), "error");
      return;
    }
    setProfileAvatarFile(file);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setProfileAvatarPreview(dataUrl);
      setProfileAvatarCleared(false);
    } catch (error) {
      addToast(error.message, "error");
    }
  };

  const removeAvatar = () => {
    setProfileAvatarFile(null);
    setProfileAvatarPreview("");
    setProfileAvatarCleared(true);
    addToast(language === "ru" ? "Текущий аватар будет удален после сохранения" : language === "uz" ? "Joriy avatar saqlangandan so'ng o'chiriladi" : "Current avatar will be removed after saving", "info");
  };

  const moveProfileFavorite = async (index, delta) => {
    const target = index + delta;
    if (target < 0 || target >= profileFavorites.length) return;
    const reordered = [...profileFavorites];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    try {
      await Promise.all(reordered.map((item, position) => apiFetch(`/api/favorites/${encodeURIComponent(item.ticker)}`, {
        method: "PATCH",
        body: JSON.stringify({ position }),
      }).then(async (res) => {
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Could not reorder watchlist");
      })));
      await loadProfile();
    } catch (error) {
      addToast(error.message, "error");
    }
  };

  const openProfileSettings = (tab = "profile") => {
    setProfileSettingsTab(tab);
    setShowProfileEdit(true);
  };

  const closeProfileSettings = () => {
    setShowProfileEdit(false);
    setProfileAvatarFile(null);
    setProfileAvatarPreview("");
    setProfileAvatarCleared(false);
    setProfileForm({ full_name: profileUser?.full_name || "" });
  };
  useEffect(() => { if (profile?.user) setProfileForm({ full_name: profile.user.full_name || "" }); }, [profile]);

  const favoriteEditor = <Suspense fallback={null}>
    <ProfileFavoriteEditor item={profileFavoriteEditor} language={language} apiFetch={apiFetch} onClose={() => setProfileFavoriteEditor(null)} onRefresh={loadProfile} onRemove={async (item) => { await handleToggleFavorite(item.ticker, item.company_name); setProfileFavoriteEditor(null); }} />
  </Suspense>;

  const view = <>
  {activeView === "watchlist" && <>
    <AppWatchlist language={language} favorites={profileFavorites} loading={!profile}
      marketRows={marketRows} tradeStats={marketTradeStats} securitiesMap={securitiesMap} companies={companies}
      onOpenCompany={openCompanyPage} onOpenMarket={() => setActiveView("market")} onAlerts={setProfileFavoriteEditor} />
    {favoriteEditor}
  </>}
  {activeView === "profile" && (
              <section className="profile-command-center pf" aria-labelledby="profile-page-title">
                  {!profileUser ? (
                    <div className="pf-signed-out">
                      <span className="pf-signed-out-icon" aria-hidden="true">{Icons.lock}</span>
                      <h1 id="profile-page-title">{t(language, "profile.signedOutTitle")}</h1>
                      <p>{t(language, "profile.signedOutBody")}</p>
                      <button className="pf-btn pf-btn-accent" type="button" onClick={() => setActiveView("auth")}>
                        {t(language, "profile.signIn")}
                      </button>
                    </div>
                  ) : (
                    <>
                      <header className="concept-page-heading"><div><span className="hd-eyebrow">UZSTOCK · {label("РАБОЧЕЕ ПРОСТРАНСТВО","WORKSPACE","ISH MAYDONI")}</span><h2>{label("Личный кабинет","Personal account","Shaxsiy kabinet")}</h2><p>{label("Ваши компании, портфель и инвестиционные инструменты.","Your companies, portfolio and investment tools.","Kompaniyalaringiz, portfelingiz va investitsiya vositalari.")}</p></div></header>
                      <header className="pf-band pf-hero">
                        <div className="pf-hero-identity">
                          <ProfileAvatar user={profileUser} src={displayedProfileAvatar} className="pf-avatar" />
                          <h1 id="profile-page-title">{profileUser.full_name || profileUser.email.split("@")[0]}</h1>
                          <div className="pf-hero-meta">
                            {profileUser.email_verified ? (
                              <span className="pf-pill"><ProfileGlyph name="check" />{t(language, "profile.command.emailVerified")}</span>
                            ) : null}
                            <span className="pf-pill">{hasProAccess ? "PRO" : t(language, "profile.command.freePlan")}</span>
                            <span className="pf-hero-note">{[profileUser.email, profileMemberSince].filter(Boolean).join(" · ")}</span>
                          </div>
                        </div>
                        <svg className="pf-horizon" viewBox="0 0 620 244" aria-hidden="true" focusable="false">
                          {[120, 150, 186, 232].map((y) => <line key={`h${y}`} x1="0" y1={y} x2="620" y2={y} />)}
                          {[40, 160, 280, 380, 480, 600].map((x) => <line key={`v${x}`} x1="380" y1="120" x2={x} y2="244" />)}
                          <circle cx="380" cy="120" r="44" />
                        </svg>
                        <div className="pf-hero-actions">
                          <button className="pf-btn" type="button" onClick={() => openProfileSettings("profile")} aria-haspopup="dialog" aria-expanded={showProfileEdit}>
                            {t(language, "profile.command.settings")}
                          </button>
                        </div>
                      </header>

                      <div className="hd-stats" data-testid="profile-workspace-stats">{[[label('Избранное','Watchlist','Tanlanganlar'),profileFavorites.length],[label('Подписки','Subscriptions','Obunalar'),profileFavorites.filter(f=>f.news_alert_enabled||f.report_alert_enabled||f.price_alert_enabled).length],[label('Заметки','Notes','Qaydlar'),profileNotes.length],[label('Сохранённые скринеры','Saved screeners','Saqlangan skrinerlar'),profile?.preferences?.saved_screeners?.length||0]].map(([title,value])=><article key={title}><span>{title}</span><strong>{value}</strong></article>)}</div>
                      <nav className="iw-tabs" aria-label={label('Разделы кабинета','Workspace sections','Kabinet bo‘limlari')}>
                        {[['overview',label('Обзор','Overview','Umumiy')],...(nativeApp?[]:[['watch',label('Избранное','Watchlist','Tanlanganlar')]]),['portfolio',label('Мой портфель','My portfolio','Mening portfelim')],['notes',label('Заметки','Notes','Qaydlar')],['settings',label('Настройки','Settings','Sozlamalar')]].map(([key,title])=><button key={key} type="button" aria-label={key==="settings"?label("Настройки кабинета","Workspace settings","Kabinet sozlamalari"):undefined} aria-pressed={workspaceTab===key} onClick={()=>setWorkspaceTab(key)}>{title}</button>)}
                      </nav>
                      <div className={workspaceTab==='overview'?'profile-reference-grid':'profile-tab-content'}>
                      {workspaceTab==='overview'&&<section className="concept-card profile-quick-actions" data-testid="profile-quick-actions"><header><h2>{label('Быстрые действия','Quick actions','Tezkor amallar')}</h2></header><div className="concept-action-grid">{[
                        [label('Скринер','Screener','Skriner'),'⊞',()=>setActiveView('market')],
                        [label('Календарь','Calendar','Taqvim'),'▦',()=>navigationModule.openNewsTab('calendar')],
                        [label('Новая заметка','New note','Yangi qayd'),'+',()=>setProfileNoteEditor({open:true,note:null})],
                        [label('Персонализация','Personalization','Shaxsiylashtirish'),'⚙',()=>setWorkspaceTab('settings')]
                      ].map(([title,icon,action])=><button key={title} onClick={action}><span className="concept-icon" aria-hidden="true">{icon}</span><strong>{title}</strong></button>)}</div></section>}
                      {workspaceTab==='overview'&&profile?.preferences?.saved_screeners?.length>0&&<section className="concept-card profile-saved-screeners" data-testid="profile-saved-screeners"><header><h2>{label('Сохранённые скринеры','Saved screeners','Saqlangan skrinerlar')}</h2></header>{profile.preferences.saved_screeners.slice(0,3).map(s=><button className="concept-watch-row" key={s.id} onClick={()=>navigationModule.openSavedScreener(s.id)}><strong>{s.name}</strong><span>→</span></button>)}</section>}
                      {workspaceTab==='overview'&&<PortfolioPreview key={profileUser.id} apiFetch={apiFetch} language={language} onOpen={()=>setWorkspaceTab('portfolio')}/>}
                      {workspaceTab==='portfolio'&&<Suspense fallback={<p role="status">…</p>}><PortfolioView key={profileUser.id} language={language} apiFetch={apiFetch} signedIn onOpenCompany={openCompanyPage}/></Suspense>}
                      {['overview','settings'].includes(workspaceTab)&&<div className="iw-grid">
                       <InvestmentInterests key={profileUser.id} language={language} values={profile?.preferences?.investment_interests||[]} apiFetch={apiFetch} onRefresh={loadProfile} onExplore={()=>navigationModule.openNewsTab('corporate', {mode:'personal'})}/>
                       <AccountSecuritySummary language={language} security={profileSecurity} onOpen={()=>openProfileSettings('security')}/>
                      </div>}
                      {!nativeApp&&['overview','watch'].includes(workspaceTab)&&<section id="profile-favorites" className="pf-band pf-band-ink pf-watch" aria-labelledby="profile-favorites-title">
                        <h2 id="profile-favorites-title">{t(language, "profile.command.watchlist")}</h2>
                        <div className="pf-watch-tools">
                          <input type="search" aria-label={watchLabel} placeholder={watchLabel} value={watchSearch} onChange={e => setWatchSearch(e.target.value)} />
                          <button className="pf-btn pf-btn-on-ink" type="button" disabled={!shownFavorites.length} onClick={exportWatchlist}>{exportWatchLabel}</button>
                        </div>
                        {profileFavorites.length ? (
                          <ul className="pf-watch-list">
                            {shownFavorites.map((item) => {
                              const index = profileFavorites.indexOf(item);
                              const ticker = String(item.ticker || "").toUpperCase();
                              const company = companies.find((candidate) => String(candidate.ticker || "").toUpperCase() === ticker);
                              const quote = profileMarketQuote(ticker, marketRows, securitiesMap);
                              const direction = quote.change === null || Math.abs(quote.change) < 0.005 ? "flat" : quote.change > 0 ? "up" : "down";
                              const hasAlert = item.price_alert_enabled || item.news_alert_enabled || item.report_alert_enabled || item.pattern_alert_enabled;
                              return (
                                <li className="pf-watch-item" key={`${ticker}-${item.created_at || "saved"}`}>
                                  <button className="pf-watch-main" type="button" onClick={() => openCompanyPage(ticker)}>
                                    <strong>{ticker}</strong>
                                    <span className="sr-only">{item.company_name || company?.company_name || ticker}</span>
                                    <span className="pf-watch-quote">
                                      <span>{formatMarketNumber(quote.price, language)}</span>
                                      <span className={`pf-change is-${direction}`}>
                                        <span aria-hidden="true">{direction === "up" ? "▲" : direction === "down" ? "▼" : "●"}</span> {formatSignedPercent(quote.change, 2)}
                                      </span>
                                    </span>
                                  </button>
                                  <div className="pf-watch-actions">
                                    <button className="pf-watch-move" type="button" onClick={() => moveProfileFavorite(index, -1)} disabled={index === 0} aria-label={t(language, "profile.command.moveLeft")}>‹</button>
                                    <button className="pf-watch-move" type="button" onClick={() => moveProfileFavorite(index, 1)} disabled={index === profileFavorites.length - 1} aria-label={t(language, "profile.command.moveRight")}>›</button>
                                    <button className={hasAlert ? "has-alert" : ""} type="button" onClick={() => setProfileFavoriteEditor(item)} aria-label={t(language, "profile.command.alertSettings")}>
                                      <ProfileGlyph name="bell" />
                                    </button>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        ) : (
                          <p className="pf-watch-empty">{t(language, "profile.favoritesEmpty")}</p>
                        )}
                        <button className="pf-btn pf-btn-on-ink" type="button" onClick={() => setActiveView("market")}>
                          <span aria-hidden="true">＋</span>{t(language, "profile.command.addTicker")}
                        </button>
                      </section>}

                      {workspaceTab!=="portfolio"&&<div className="pf-band pf-lower">
                        {["overview","notes"].includes(workspaceTab)&&<section className="pf-lower-col" aria-labelledby="profile-notes-title">
                          <div className="pf-col-head">
                            <h2 id="profile-notes-title">{t(language, "profile.command.pinnedNotes")}</h2>
                            <button type="button" onClick={() => setProfileNoteEditor({ open: true, note: null })}>
                              <span aria-hidden="true">＋</span> {t(language, "profile.command.newNote")}
                            </button>
                          </div>
                          {profileNotes.length ? profileNotes.slice(0, workspaceTab==="notes"?profileNotes.length:3).map((item) => (
                            <button type="button" className="pf-note" key={item.id} onClick={() => setProfileNoteEditor({ open: true, note: item })}>
                              <strong>{item.title || t(language, "profile.command.untitledNote")}</strong>
                              <small>{item.body}</small>
                            </button>
                          )) : (
                            <p className="pf-muted">{t(language, "profile.command.noNotes")}</p>
                          )}
                        </section>}

                        <nav className="pf-lower-col pf-account" aria-labelledby="profile-account-title">
                          <h2 id="profile-account-title">{t(language, "profile.command.account")}</h2>
                          <button type="button" onClick={() => openProfileSettings("preferences")}>
                            <span>{t(language, "profile.command.interface")}</span><span aria-hidden="true">›</span>
                          </button>
                          <button type="button" onClick={() => openProfileSettings("security")}>
                            <span>{t(language, "profile.command.access")}</span>
                            {profileSecurity.two_factor_enabled ? <span aria-hidden="true">›</span> : <small>{t(language, "profile.command.twoFactorOff")}</small>}
                          </button>
                          <button type="button" onClick={() => openProfileSettings("notifications")}>
                            <span>{t(language, "profile.command.notifications")}</span><span aria-hidden="true">›</span>
                          </button>
                          <button type="button" onClick={() => openProfileSettings("data")}>
                            <span>{t(language, "profile.command.dataPrivacy")}</span><span aria-hidden="true">›</span>
                          </button>
                          <button type="button" className="pf-account-logout" onClick={handleLogout}>
                            <span>{t(language, "auth.logout")}</span><span aria-hidden="true">↪</span>
                          </button>
                        </nav>
                      </div>}
                      </div>
                    </>
                  )}

                {profileUser ? (
                  <Suspense fallback={null}><ProfileAccountCenter
                    open={showProfileEdit}
                    initialTab={profileSettingsTab}
                    profile={profile}
                    language={language}
                    theme={theme}
                    apiFetch={apiFetch}
                    onClose={closeProfileSettings}
                    onRefresh={loadProfile}
                    onLogout={handleLogout}
                    onLanguage={setLanguage}
                    onTheme={setTheme}
                    avatar={<ProfileAvatar user={profileUser} src={displayedProfileAvatar} />}
                    identityForm={(
                      <form className="acct-form" onSubmit={handleProfileSave}>
                        <div className="acct-section">
                          <div className="acct-row">
                            <div className="acct-row-label">
                              <label htmlFor="profile-display-name">{t(language, "profile.name")}</label>
                              <span>{language === "en" ? "Shown in the account menu and on your notes." : language === "uz" ? "Hisob menyusida va qaydlaringizda ko'rinadi." : "Так вас видно в меню аккаунта и в заметках."}</span>
                            </div>
                            <div className="acct-row-control">
                              <input id="profile-display-name" className="acct-input" type="text" maxLength="120" autoComplete="name" value={profileForm.full_name} onChange={(event) => setProfileForm({ full_name: event.target.value })} placeholder={t(language, "profile.name")} />
                            </div>
                          </div>
                          <div className="acct-row">
                            <div className="acct-row-label">
                              <strong>{t(language, "profile.avatar")}</strong>
                              <span id="avatar-input-hint">{t(language, "profile.avatarHint")}</span>
                            </div>
                            <div className="acct-row-control">
                              <div className="acct-inline">
                                <ProfileAvatar user={profileUser} src={displayedProfileAvatar} className="profile-avatar-editor-preview acct-avatar-preview" />
                                <input type="file" className="acct-file" accept="image/jpeg,image/png,image/webp" onChange={onAvatarChange} id="avatar-input" aria-describedby="avatar-input-hint" />
                                <label htmlFor="avatar-input" className="acct-btn"><span aria-hidden="true">＋</span>{language === "en" ? "Choose image" : language === "uz" ? "Rasm tanlash" : "Выбрать изображение"}</label>
                                {displayedProfileAvatar ? <button type="button" className="acct-btn acct-btn-ghost" onClick={removeAvatar}>{t(language, "profile.clearAvatar")}</button> : null}
                              </div>
                              {profileAvatarCleared ? <span className="acct-note">{language === "en" ? "Avatar will be removed after saving" : language === "uz" ? "Avatar saqlangandan keyin o'chiriladi" : "Аватар будет удалён после сохранения"}</span> : null}
                            </div>
                          </div>
                        </div>
                        <footer className="acct-footer">
                          <span />
                          <button type="button" className="acct-btn acct-btn-ghost" onClick={closeProfileSettings}>{language === "en" ? "Cancel" : language === "uz" ? "Bekor qilish" : "Отмена"}</button>
                          <button className="acct-btn acct-btn-accent" type="submit" disabled={profileSaving}>{profileSaving ? t(language, "profile.saving") : t(language, "profile.saveChanges")}</button>
                        </footer>
                      </form>
                    )}
                  /></Suspense>
                ) : null}
                {favoriteEditor}
                <Suspense fallback={null}>
                  {profileNoteEditor.open ? <ProfileNoteEditor note={profileNoteEditor.note} analyses={profileHistory} language={language} apiFetch={apiFetch} onClose={() => setProfileNoteEditor({ open: false, note: null })} onRefresh={loadProfile} /> : null}
                </Suspense>
              </section>
            )}
  </>;
  return { view };
}
