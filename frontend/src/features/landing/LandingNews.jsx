import { edHeadline, newsArticlePath } from '../news/index.js';
import { newsDay } from './landingData.js';

export function LandingNews({ copy, lang, items, status, go, article, onRetry }) {
  return <section className="landing-block landing-news" aria-labelledby="landing-news-title">
    <header><h2 id="landing-news-title">{copy.newsTitle}</h2></header>
    {items?.length ? <ul className="landing-news-list">{items.map(item => <li key={item.id}>
      <a className="landing-news-row" {...article(newsArticlePath(item, lang), item.id)}>
        <small>{item.source_name || item.source || 'UZStock'}{item.published_at && <>, <time dateTime={item.published_at}>{newsDay(item.published_at, lang)}</time></>}</small>
        <h3>{edHeadline(item, lang).text}</h3>
      </a></li>)}</ul>
      : status === 'loading' ? <div className="landing-news-list landing-awaiting" role="status" aria-label={copy.newsLoading} />
      : items ? <p className="landing-unavailable">{copy.newsEmpty}</p>
      : <div className="landing-unavailable" role="alert"><p>{copy.newsError}</p>
        <button type="button" className="landing-button landing-button--small" onClick={onRetry}>{copy.retry}</button></div>}
    <a className="landing-more" {...go('news')}>{copy.allNews}</a>
  </section>;
}
