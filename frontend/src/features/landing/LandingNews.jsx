import { dataFetch as fetch } from "../../session/dataFetch.js";
import { useEffect, useState } from 'react';
import { edHeadline, newsArticlePath, interceptNav, newsRelTime } from '../news/index.js';
import { LandingArrow } from './LandingHero.jsx';
import { pageData } from '../../lib/pageData.js';
import { useNearViewport } from '../../shared/useNearViewport.js';

const FEED = '/api/news/feed?limit=3&days=30&section=general';

export function LandingNews({ copy, lang, onOpenNews, onNavigate }) {
  const [state, setState] = useState(() => ({ loading: !pageData.peek(FEED), error: false, items: pageData.peek(FEED) || [] }));
  const [section, near] = useNearViewport();
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (!near) return undefined;
    const controller = new AbortController();
    const kept = pageData.peek(FEED), keep = pageData.keeper(FEED);
    setState({ loading: !kept, error: false, items: kept || [] });
    fetch(FEED, { signal: controller.signal })
      .then(async response => {
        const data = await response.json();
        if (!response.ok || !data.ok || !Array.isArray(data.items)) throw new Error('News unavailable');
        return data.items;
      })
      .then(items => { keep(items.slice(0, 3)); setState({ loading: false, error: false, items: items.slice(0, 3) }); })
      .catch(error => { if (error.name !== 'AbortError' && !kept) setState({ loading: false, error: true, items: [] }); });
    return () => controller.abort();
  }, [near, reload]);
  return <section ref={section} className="landing-news" aria-labelledby="landing-news-title">
    <div className="landing-section-heading"><div><p className="landing-eyebrow">{copy.newsEyebrow}</p><h2 id="landing-news-title">{copy.newsTitle}</h2></div>
      <button className="landing-text-link" type="button" onClick={() => onNavigate('news')}>{copy.allNews}<LandingArrow /></button>
    </div>
    {state.loading ? <div className="landing-loading" role="status">{copy.newsLoading}</div>
      : state.error ? <div className="landing-data-notice" role="alert"><p>{copy.newsError}</p><button type="button" onClick={() => setReload(value => value + 1)}>{copy.retry}</button></div>
      : !state.items.length ? <p className="landing-data-notice">{copy.newsEmpty}</p>
      : <ul className="landing-news-list" role="list">{state.items.map((item, index) => <li key={item.id || index}><a className="landing-news-row" href={newsArticlePath(item, lang)}
        onClick={item.id ? interceptNav(() => onOpenNews(item.id)) : undefined}>
        <span className="landing-news-meta"><span className="landing-news-source">{item.source_name || item.source || 'UZStock'}</span>
          <time dateTime={item.published_at}>{newsRelTime(item.published_at, lang)}</time></span>
        <h3>{edHeadline(item, lang).text}</h3>
        <LandingArrow />
      </a></li>)}</ul>}
  </section>;
}
