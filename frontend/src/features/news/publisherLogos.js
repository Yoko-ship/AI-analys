// Site icons by the publisher name in news_sources.json; files are in public/news-logos.
// tests/news-publishers.test.js fails when an enabled source has no entry here.
const FILES = {
  "openinfo.uz — material facts": "openinfo.png",
  "Central Bank of Uzbekistan": "cbu.png",
  "Central Bank of Uzbekistan — monetary policy": "cbu.png",
  "Central Bank of Uzbekistan — press releases": "cbu.png",
  "Central Bank of Uzbekistan — financial stability": "cbu.png",
  "Republican Stock Exchange Toshkent (UZSE)": "uzse.png",
  "Spot.uz": "spot.png",
  "Kun.uz": "kun.png",
  "UzDaily.uz": "uzdaily.svg",
  "UzA — National News Agency (English)": "uza.png",
  "The Times of Central Asia — Uzbekistan": "timesca.png",
  "Moody's Ratings": "moodys.png",
  "Fitch Ratings": "fitch.png",
  "President.uz": "president.png",
  "AK&M (Россия)": "akm.png",
  "NAPP (capital-market regulator)": "napp.png",
  "The Diplomat — Central Asia": "thediplomat.png",
  "IMF News": "imf.png",
  // Its site gives no icon to an ordinary request, so the initial stands in.
  "S&P Global Ratings": null,
  "Eurasianet": "eurasianet.png",
  "bne IntelliNews": "intellinews.png",
  "EBRD": "ebrd.png",
  "Caspian Policy Center": "caspianpolicy.png",
  "The Jamestown Foundation": "jamestown.png",
  "Euromoney": "euromoney.png",
};
export const KNOWN_PUBLISHERS = Object.keys(FILES);

export function publisherLogo(name) {
  const file = Object.hasOwn(FILES, name) ? FILES[name] : null;
  return file ? `/news-logos/${file}` : null;
}
export function publisherInitial(name) {
  return (String(name || "").match(/[\p{L}\p{N}]/u)?.[0] || "").toUpperCase();
}
