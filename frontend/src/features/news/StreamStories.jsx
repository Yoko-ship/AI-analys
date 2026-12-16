import React from "react";
import { EDNEWS_TX } from "./editorial.jsx";
import { OriginalTitle, RegionLabel, StoryKicker, StoryLink, newsDeskTickers, useStory } from "./NewsCards.jsx";
import { StoryArt } from "./StoryArt.jsx";
import { clockTime } from "./newsFront.js";
import { headlineFigure } from "./newsStream.js";

const toneOf = item => ["positive", "negative"].includes(item.tone) ? `is-${item.tone}` : "";
const Time = ({ item }) => <time dateTime={item.published_at || undefined}>{clockTime(item.published_at)}</time>;
// The headline says the figure too; a screen reader hears it once.
const Figure = ({ text }) => text ? <span className="story-figure" aria-hidden="true">{text}</span> : null;
const Fresh = ({ story, item }) => story.isFresh(item) ? <span className="story-fresh">{story.copy.fresh}</span> : null;

function useForm(item, story) {
  const told = useStory(item, story.language);
  return { ...told, figure: headlineFigure(told.head.text), region: item.regions?.[0], text: told.head.original ? <OriginalTitle head={told.head} /> : told.summary && <small>{told.summary}</small>,
    link: <StoryLink item={item} language={story.language} onOpen={story.onOpen}>{told.head.text}</StoryLink>,
    kicker: <StoryKicker item={item} language={story.language} securitiesMap={story.securitiesMap} region={story.region} onRegion={story.onRegion} /> };
}

/** The day's first story with a photo: the whole width, the words over the picture. */
function Feature({ item, story }) {
  const { picture, onPictureError, figure, region, kicker, link, text } = useForm(item, story);
  return <article data-story={item.id ?? item.url} className="stream-story newsdesk-feature story-cover">
      <StoryArt className="is-cover" picture={picture} onPictureError={onPictureError} region={region} />
      <span className="newsdesk-feature-copy">
        <span className="story-marks"><Time item={item} /><Figure text={figure} /><Fresh story={story} item={item} /></span>
        {kicker}{link}{text}
      </span>
    </article>;
}

/** Time and tone at the left, the words, the picture at the right. */
function Row({ item, story }) {
  const { picture, onPictureError, region, kicker, link, text } = useForm(item, story), art = picture || region;
  return <article data-story={item.id ?? item.url} className={`stream-story newsdesk-row ${toneOf(item)}${art ? " has-art" : ""}`}>
      <span className="newsdesk-row-time"><Time item={item} /><Fresh story={story} item={item} /></span>
      <span className="newsdesk-row-copy">{kicker}{link}{text}</span>
      {art && <StoryArt className="newsdesk-row-picture" picture={picture} onPictureError={onPictureError} region={region} />}
    </article>;
}

/** One of two cards side by side, the picture on top. */
function Tile({ item, story }) {
  const { picture, onPictureError, figure, region, kicker, link, text } = useForm(item, story);
  return <article data-story={item.id ?? item.url} className={`stream-story newsdesk-tile ${toneOf(item)}`}>
      <span className="newsdesk-tile-top"><StoryArt className="newsdesk-tile-picture" picture={picture} onPictureError={onPictureError} region={region} /><Time item={item} /><Figure text={figure} /></span>
      <span className="newsdesk-tile-copy"><Fresh story={story} item={item} />{kicker}{link}{text}</span>
    </article>;
}

/** A story with nothing more to read here: its headline, and its figure in large. */
function Brief({ item, story }) {
  const { figure, link, head, text } = useForm(item, story), words = EDNEWS_TX[story.language] || EDNEWS_TX.ru, toned = toneOf(item);
  const tickers = newsDeskTickers(item).slice(0, 3), regions = item.regions || [];
  return <article data-story={item.id ?? item.url} className={`stream-story newsdesk-brief ${toned} topic-${item.type}`}>
      <span className="newsdesk-brief-top"><Time item={item} />{words.cat[item.type] && <span className={`newsdesk-type is-${item.type}`}>{words.cat[item.type]}</span>}
        <Fresh story={story} item={item} />{item.source && <span className="newsdesk-row-source">{item.source}</span>}</span>
      <Figure text={figure} />
      {link}
      {head.original && text}
      {(tickers.length > 0 || regions.length > 0 || toned) && <span className="newsdesk-brief-foot">
          {tickers.map(ticker => <b key={ticker}>{ticker}</b>)}
          {regions.map(code => <RegionLabel key={code} code={code} language={story.language} onRegion={story.onRegion} />)}
          {toned && <span className={`newsdesk-row-tone ${item.tone === "positive" ? "pos" : "neg"}`}><span aria-hidden="true">{item.tone === "positive" ? "↑" : "↓"}</span>{words.tone[item.tone]}</span>}
        </span>}
    </article>;
}

/** The short view: one line a story. */
export function Line({ item, story }) {
  const { link } = useForm(item, story), words = EDNEWS_TX[story.language] || EDNEWS_TX.ru, toned = toneOf(item);
  return <article data-story={item.id ?? item.url} className={`stream-story newsdesk-line ${toned}`}>
      <Time item={item} /><i title={toned ? words.tone[item.tone] : undefined} aria-hidden="true" />{link}
      <span className="newsdesk-line-foot"><Fresh story={story} item={item} />{newsDeskTickers(item).slice(0, 2).map(ticker => <b key={ticker}>{ticker}</b>)}{item.source}</span>
    </article>;
}

const FORMS = { feature: Feature, pair: Tile, briefs: Brief, row: Row };
/** Blocks of a day as drawn: neighbouring rows stand in one group, which wide screens set in two columns. */
export function DayStories({ blocks, story }) {
  const groups = [];
  for (const { form, items } of blocks) {
    if (form === "row" && groups.at(-1)?.form === "row") groups.at(-1).items.push(...items);
    else groups.push({ form, items: [...items] });
  }
  return <div className="stream-items">{groups.map(({ form, items }) => {
      const Form = FORMS[form];
      return <div key={items[0].id || items[0].url} className={`stream-${form}`}>{items.map(item => <Form key={item.id || item.url} item={item} story={story} />)}</div>;
    })}</div>;
}
