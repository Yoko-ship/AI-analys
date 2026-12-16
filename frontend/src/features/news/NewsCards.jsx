import { EDNEWS_TX, edHeadline, interceptNav, newsArticlePath, newsRelTime } from "./editorial.jsx";
import React from "react";
import { newsHeadline, newsDek, _TONE_CLS, edSummary } from "./newsText.jsx";
import { useBrowserHeadline } from "./newsTranslation.js";
import { clockTime } from "./newsFront.js";
import { REGION_NAMES } from "./newsRegions.js";
import { CompanyLogo } from "../../shared/CompanyLogo.jsx";
export function NewsCard({
  item,
  language,
  tx,
  variant,
  onOpen
}) {
  const open = () => {
    if (item.ticker) onOpen(item.ticker);
  };
  const cls = variant === "lead" ? "news-lead" : "news-card";
  const TitleTag = variant === "lead" ? "h2" : "h3";
  return <article className={`${cls} cat-${item.type}`} role="button" tabIndex={0} onClick={open} onKeyDown={e => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      open();
    }
  }}>
      <div className="news-meta">
        <span className={`news-tag cat-${item.type}`}>{tx.cat[item.type] || tx.cat.report}</span>
        <span className="news-time">{newsRelTime(item.date, language)}</span>
      </div>
      <TitleTag className={variant === "lead" ? "news-lead-title" : "news-card-title"}>{newsHeadline(item, language, tx)}</TitleTag>
      <p className={variant === "lead" ? "news-lead-dek" : "news-card-dek"}>{newsDek(item, language)}</p>
      {item.ticker && <span className="news-ticker">{item.ticker}</span>}
    </article>;
}
export function EdNewsCard({
  item,
  language,
  variant,
  onOpen
}) {
  const etx = EDNEWS_TX[language] || EDNEWS_TX.ru;
  const isLead = variant === "lead";
  const TitleTag = isLead ? "h2" : "h3";
  const [imgOk, setImgOk] = React.useState(true);
  const inApp = Boolean(item.id && onOpen);
  const {
    machine
  } = useBrowserHeadline(item, language);
  const head = edHeadline(item, language, machine);
  // When the Russian headline above IS our summary, printing it again as the dek would only
  // repeat the line; the source's own wording takes that slot instead. A translated headline
  // is not the summary, so there the dek goes back to doing its normal job.
  const summary = head.original && !head.machine ? "" : edSummary(item, language);
  const toneCls = _TONE_CLS[item.tone] || "neu";
  // Half our feed is issuer filings and central-bank notices that will never carry a
  // picture. A coloured slab in the photo's place only announces the absence — louder
  // than the headline on a phone — so an item without one simply has no figure and the
  // headline moves up into the space.
  const art = Boolean(item.image_url) && imgOk;
  return <a className={`${isLead ? "led-lead" : "led-story"}${art ? "" : " led-noart"}`} href={newsArticlePath(item, language)} {...inApp ? {
    onClick: interceptNav(() => onOpen(item))
  } : {
    target: "_blank",
    rel: "noopener noreferrer"
  }}>
      {art && <div className={isLead ? "led-figure" : "led-thumb"}>
          <img src={item.image_url} alt="" loading="lazy" onError={() => setImgOk(false)} />
        </div>}
      <div className="led-body">
        <div className="led-eyebrow">
          <span className="led-cat">{etx.cat[item.type] || item.type}</span>
          {item.tone && <><span className="led-sep">·</span><span className={`led-tone ${toneCls}`}>{etx.tone[item.tone] || item.tone}</span></>}
          {isLead && item.impact && item.impact !== "none" && <><span className="led-sep">·</span><span className="led-imp">{etx.impact[item.impact] || item.impact}</span></>}
        </div>
        <TitleTag className={isLead ? "led-lead-title" : "led-story-title"}>{head.text}</TitleTag>
        {summary && <p className={isLead ? "led-dek" : "led-story-dek"}>{summary}</p>}
        {head.original && <p className={`led-orig ${isLead ? "led-dek" : "led-story-dek"}`}>
            <span className="led-lang">{head.lang}</span>{head.original}
            {head.machine && <span className="led-mt">{etx.machine}</span>}
          </p>}
        <div className="led-byline">{item.source && <b>{item.source}</b>}{item.published_at ? ` · ${newsRelTime(item.published_at, language)}` : ""}</div>
      </div>
    </a>;
}
export function newsDeskTickers(item) {
  if (!item) return [];
  const values = Array.isArray(item.tickers) ? item.tickers : item.ticker ? [item.ticker] : [];
  return [...new Set(values.map(v => String(v || "").trim().toUpperCase()).filter(Boolean))];
}
// One link to a story: opens here when we hold its page, otherwise at its source.
function storyLink(item, language, onOpen) {
  const href = newsArticlePath(item, language);
  return item.id && onOpen ? { href, onClick: interceptNav(() => onOpen(item)) }
    : { href, target: "_blank", rel: "noopener noreferrer" };
}
function useStory(item, language) {
  const { machine } = useBrowserHeadline(item, language);
  const head = edHeadline(item, language, machine);
  const summary = head.original && !head.machine ? "" : edSummary(item, language);
  const [broken, setBroken] = React.useState(null);
  // Many filings and central-bank notices never carry a picture; those stories
  // are set in type alone rather than beside an empty frame.
  const picture = item.image_url && broken !== item.image_url ? item.image_url : null;
  return { head, summary, picture, onPictureError: () => setBroken(item.image_url) };
}
// The headline is the link, stretched over the whole card in newsDesk.css, so a
// region's button can stand on the card without standing inside the link.
function StoryLink({ item, language, onOpen, children }) {
  return <strong><a className="newsdesk-link" {...storyLink(item, language, onOpen)}>{children}</a></strong>;
}
function RegionLabel({ code, language, onRegion }) {
  const name = (REGION_NAMES[language] || REGION_NAMES.ru)[code];
  const colour = { "--region": `var(--region-${code})` };
  return onRegion ? <button type="button" className="newsdesk-row-region" style={colour}
      data-track-control="news_region" data-track-value={code} onClick={() => onRegion(code)}>{name}</button>
    : <span className="newsdesk-row-region" style={colour}>{name}</span>;
}
function StoryKicker({ item, language, securitiesMap, onRegion }) {
  const etx = EDNEWS_TX[language] || EDNEWS_TX.ru;
  const toned = item.tone === "positive" || item.tone === "negative";
  return <span className="newsdesk-row-kicker">
      {etx.cat[item.type] && <span className={`newsdesk-type is-${item.type}`}>{etx.cat[item.type]}</span>}
      {item.source && <span className="newsdesk-row-source">{item.source}</span>}
      {newsDeskTickers(item).slice(0, 2).map(ticker => <span key={ticker} className="newsdesk-row-tickers">
          <CompanyLogo logo={securitiesMap?.[ticker]?.logo_url} name="" ticker={ticker} />{ticker}
        </span>)}
      {(item.regions || []).map(code => <RegionLabel key={code} code={code} language={language} onRegion={onRegion} />)}
      {toned && <span className={`newsdesk-row-tone ${_TONE_CLS[item.tone]}`}><span aria-hidden="true">{item.tone === "positive" ? "↑" : "↓"}</span>{etx.tone[item.tone]}</span>}
    </span>;
}
function OriginalTitle({ head }) {
  return head.original ? <span className="newsdesk-original"><span>{head.lang}</span>{head.original}</span> : null;
}
export function NewsDeskLead({ item, language, onOpen, securitiesMap, onRegion }) {
  const { head, summary, picture, onPictureError } = useStory(item, language);
  return <article className={`newsdesk-lead${picture ? " has-art" : ""}`}>
      {picture && <span className="newsdesk-lead-picture"><img src={picture} alt="" decoding="async" fetchPriority="high" onError={onPictureError} /></span>}
      <span className="newsdesk-lead-copy">
        <StoryKicker item={item} language={language} securitiesMap={securitiesMap} onRegion={onRegion} />
        <StoryLink item={item} language={language} onOpen={onOpen}>{head.text}</StoryLink>
        {summary ? <small>{summary}</small> : <OriginalTitle head={head} />}
        <time dateTime={item.published_at}>{newsRelTime(item.published_at, language)}</time>
      </span>
    </article>;
}
export function NewsDeskCard({ item, language, onOpen, securitiesMap, onRegion }) {
  const { head, summary, picture, onPictureError } = useStory(item, language);
  return <article className={`newsdesk-card${picture ? " has-art" : ""}`}>
      {picture && <span className="newsdesk-card-picture"><img src={picture} alt="" decoding="async" onError={onPictureError} /></span>}
      <span className="newsdesk-card-copy">
        <StoryKicker item={item} language={language} securitiesMap={securitiesMap} onRegion={onRegion} />
        <StoryLink item={item} language={language} onOpen={onOpen}>{head.text}</StoryLink>
        {!picture && summary && <small>{summary}</small>}
        <time dateTime={item.published_at}>{newsRelTime(item.published_at, language)}</time>
      </span>
    </article>;
}
export function NewsDeskRow({ item, language, onOpen, securitiesMap, onRegion }) {
  const { head, summary, picture, onPictureError } = useStory(item, language);
  return <article className={`newsdesk-row${picture ? " has-art" : ""}`}>
      <time dateTime={item.published_at || undefined}>{clockTime(item.published_at)}</time>
      <span className="newsdesk-row-copy">
        <StoryKicker item={item} language={language} securitiesMap={securitiesMap} onRegion={onRegion} />
        <StoryLink item={item} language={language} onOpen={onOpen}>{head.text}</StoryLink>
        {head.original ? <OriginalTitle head={head} /> : summary && <small>{summary}</small>}
      </span>
      {picture && <span className="newsdesk-row-picture">
          <img src={picture} alt="" loading="lazy" decoding="async" onError={onPictureError} />
        </span>}
    </article>;
}
