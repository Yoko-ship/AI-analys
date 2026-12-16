// The candle chart running behind the page. A fixed drawing, independent of
// market feeds: it decorates and must never be read as a quote.
const CLOSES = [45, 41, 44, 49, 46, 54, 63, 60, 66, 61, 57, 62, 59, 64, 58, 52, 55, 49, 44, 50,
  46, 51, 47, 42, 38, 43, 39, 45, 50, 47, 53, 58, 54, 60, 66, 62, 68, 73, 69, 75, 79, 74, 80, 85];
const WICKS = [7, 12, 5, 9, 15, 6, 10, 18, 8, 13, 6];
const STEP = 100 / (CLOSES.length - 1);

export function AuthScene() {
  return (
    <div className="auth-scene" aria-hidden="true">
      <div className="auth-candles">
        {CLOSES.map((close, i) => {
          const open = i ? CLOSES[i - 1] : close + 4;
          return <span key={i} className={close >= open ? "is-up" : "is-down"} style={{
            left: `${i * STEP}%`, top: `${100 - Math.max(open, close)}%`, height: `${Math.abs(close - open)}%`,
            "--wick": `${-WICKS[i % WICKS.length]}px`,
          }} />;
        })}
      </div>
    </div>
  );
}
