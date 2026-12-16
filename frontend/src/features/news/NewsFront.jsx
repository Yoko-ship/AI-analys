import React from "react";
import { dayMonth } from "../../lib/dayMonth.js";
import { OriginalTitle, StoryKicker, StoryLink, useStory } from "./NewsCards.jsx";
import { StoryArt } from "./StoryArt.jsx";
import { clockTime, storyDay } from "./newsFront.js";
import { MAP_HEIGHT, MAP_WIDTH, REGION_SHAPES } from "./regionMapPaths.js";
import { REGION_CODES, periodDates } from "./newsRegions.js";

const COPY = {
  ru: { title: "Главное", inRegion: "Главное в регионе", country: "по всей стране", lead: "главное" },
  en: { title: "Top stories", inRegion: "Top stories in the region", country: "whole country", lead: "top story" },
  uz: { title: "Asosiy yangiliklar", inRegion: "Hududdagi asosiy yangiliklar", country: "butun mamlakat bo‘yicha", lead: "asosiysi" },
};

/** Where in the country the story happened, at a glance. */
function Place({ regions }) {
  return <span className="front-place" aria-hidden="true"><svg viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}>
      {REGION_CODES.map(code => <path key={code} d={REGION_SHAPES[code].d}
        {...(regions.includes(code) && { className: "is-here", style: { "--region": `var(--region-${code})` } })} />)}
    </svg></span>;
}

function FrontStory({ item, place, copy, story }) {
  const { language } = story, { head, summary, picture, onPictureError } = useStory(item, language);
  const lead = place === 0, regions = item.regions || [], day = storyDay(item);
  return <article data-story={item.id ?? item.url} className={`${lead ? "newsdesk-lead" : "newsdesk-card"} story-cover${picture ? " has-art" : ""}`}>
      <StoryArt className="is-cover" picture={picture} onPictureError={onPictureError} region={regions[0]} first={lead} />
      <span className="front-number" aria-hidden="true">{String(place + 1).padStart(2, "0")}{lead && ` · ${copy.lead}`}</span>
      {/* With a region chosen every story would carry the same small map. */}
      {regions.length > 0 && !story.region && <Place regions={regions} />}
      <span className="front-copy">
        <StoryKicker item={item} language={language} securitiesMap={story.securitiesMap} region={story.region} onRegion={story.onRegion} />
        <StoryLink item={item} language={language} onOpen={story.onOpen}>{head.text}</StoryLink>
        {lead && (summary ? <small>{summary}</small> : <OriginalTitle head={head} />)}
        {day && <time dateTime={item.published_at}>{[dayMonth(day, language), clockTime(item.published_at)].filter(Boolean).join(" · ")}</time>}
      </span>
    </article>;
}

/** The stories that matter most: the first one large, the next two beside it, three below. */
export function NewsFront({ front, story }) {
  const copy = COPY[story.language] || COPY.ru, stories = [front.lead, ...front.cards];
  const days = stories.map(storyDay).filter(Boolean).sort(), [start, end] = [days[0], days.at(-1)];
  // The front takes only the latest days: its dates are those of the stories on it, not of the period.
  const dates = !end ? "" : start === end ? dayMonth(end, story.language) : periodDates({ start, end }, story.language);
  return <section aria-labelledby="news-front-title">
      <header className="front-head">
        <h2 id="news-front-title">{story.region ? copy.inRegion : copy.title}</h2>
        <span>{[!story.region && copy.country, dates].filter(Boolean).join(" · ")}</span>
      </header>
      <div className={`newsdesk-front has-${front.cards.length}`}>
        {stories.map((item, place) => <FrontStory key={item.id ?? item.url} item={item} place={place} copy={copy} story={story} />)}
      </div>
    </section>;
}

export function FrontSkeleton() {
  return <div aria-hidden="true"><div className="front-head is-loading" /><div className="newsdesk-front has-5">
      <span className="newsdesk-loading-lead" />{[0, 1, 2, 3, 4].map(i => <span key={i} className="newsdesk-loading-card" />)}
    </div></div>;
}
