const sides = { buy: "buy", sell: "sell" };
/** `slow`: it takes more than a day. */
const fills = (slow) => (slow ? "starts to fill the next day" : "fills at the next day’s open");
const compared = (above) => (above ? "above" : "below");

export const en = {
  hiddenName: "Random security", hiddenNote: "you will learn it at the end", day: (n) => `Day ${n}`, before: "before the start",
  ticket: {
    title: "Order", side: "Side", buy: "Buy", sell: "Sell", type: "Type",
    types: { market: "Market", limit: "Limit", stop: "Stop", rsi: "RSI" },
    price: { limit: { buy: "At no more than", sell: "At no less than" }, stop: { buy: "If it rises to", sell: "If it falls to" } },
    toNow: (change) => `${change} from the current price`,
    waits: { limit: { buy: "waits for a fall", sell: "waits for a rise" }, stop: { buy: "enters on a breakout", sell: "protects from a fall" } },
    met: "the price is already past this level: the order fills at the next day’s open unless the price comes back",
    // With how long it takes beside them: they do not say when.
    slow: { met: "the price is already past this level", rsiRule: "Checked at every close.", rsiMet: "The condition is already met." },
    capped: (n) => `The money buys ${n} sh`,
    rsiWhen: "RSI(14)", above: "above", below: "below", rsiNow: "RSI is now", rsiUnknown: "RSI cannot be counted yet: too few days.",
    rsiRule: "Checked at every close, filled the next day.", rsiMet: "The condition is already met: the order fills at the next day’s open.",
    rsiThin: "This security is rarely traded, RSI may mislead",
    amount: "Amount", units: { pct: "%", shares: "sh", sum: "UZS" }, unit: "Unit of the amount", quick: "Share",
    bracket: "Stop and take", stop: "Stop-loss", take: "Take-profit",
    bracketHint: (stop, take) => (stop && take ? "Once filled, two orders are placed for what was bought: when one works, the other is withdrawn." : stop || take ? `Once filled, a ${stop ? "stop-loss" : "take-profit"} is placed for what was bought.` : "Enter at least one of the two."),
    say: {
      spend: (sum, n, price) => `${sum} will be spent, about ${n} sh at ${price}.`, spendExact: (sum, n, price) => `${sum} will be spent on ${n} sh at ${price}.`,
      receive: (sum, n, price) => `You will get ${sum} for ${n} sh at ${price}.`, profit: (sum, pct) => `Profit ${sum} (${pct}).`, loss: (sum, pct) => `Loss ${sum} (${pct}).`,
      next: "It fills the next day.", days: (text) => `It fills in about ${text}.`, year: "It would take over a year to fill.", fee: (sum) => `Fee ${sum}.`,
    },
    size: { pct: { buy: (pct) => `with ${pct}% of the money`, sell: (pct) => (pct === "100" ? "the whole position" : `${pct}% of the position`) }, sum: (sum) => `for ${sum} UZS`, shares: (n) => `${n} sh` },
    send: (side, what) => `${side === "buy" ? "Buy" : "Sell"} ${what}`,
    wrong: "Correct the marked field", tooMuch: "No more than 100%",
    kind: { limit: "limit", stop: "stop", rsi: (above, level) => `RSI ${above ? ">" : "<"} ${level}` },
    keys: "Enter sends it",
  },
  sent: {
    market: (side, what, slow) => `Order accepted: ${sides[side]} ${what} — ${fills(slow)}`,
    priced: (type, price) => `${type} order placed at ${price} UZS — waiting for the price`,
    met: (type, slow) => `${type} order accepted: the level is already reached, it ${fills(slow)}`,
    rsi: (side, above, level) => `Order accepted: ${sides[side]} when RSI is ${compared(above)} ${level}`,
    buying: "A purchase is still going on — withdraw it in “Orders”.",
    quick: (pct, slow) => `Sell ${pct === 100 ? "the whole position" : `${pct}% of the position`} — ${slow ? "from the next day, over several days" : "at the next day’s open"}`,
    cancelled: "Order cancelled", cancelledPair: "Stop and take cancelled",
  },
  happened: {
    triggered: (now, side, above, level) => `RSI ${now}: the order “${sides[side]} when RSI is ${compared(above)} ${level}” has worked.`,
    partial: (side, n, of, pct) => `${side === "buy" ? "Bought" : "Sold"} ${n} of ${of} sh: no more than ${pct}% of a day’s volume can be taken.`, more: "The rest fills over the next days.",
    rejected: (side) => `The order was not filled: ${side === "buy" ? "not enough money" : "no shares"}.`,
    short: "The money has run out: the rest of the purchase is withdrawn.", ended: (take) => `The ${take ? "take-profit" : "stop-loss"} worked: the rest of the purchase is withdrawn.`,
    goal: (sum) => `Goal reached: ${sum}`,
  },
  position: {
    title: "Position", none: "No position", empty: "No shares yet. After a purchase the quantity, average price and profit will be here.",
    shares: "Shares", average: "Average price", value: "Value", profit: "Profit now", quick: "Sell:", all: "All", sellPart: (pct) => (pct === 100 ? "Sell the whole position" : `Sell ${pct}% of the position`),
    account: "account",
  },
  setup: {
    title: "Conditions", lot: "A random security", lotNote: "The site picks it, you learn it at the end",
    refused: { short: ({ has, need }) => (has ? `Days with trades: ${has}, ${need} needed` : `No days with trades, ${need} needed`), thin: ({ has, need, of }) => `Traded on ${has} of the last ${of} days, ${need} needed` },
    pause: "Pause on reports and dividends", start: "Start from", starts: { "3y": "3 years", "2y": "2 years", "1y": "1 year", random: "Random" },
    goal: "Goal: to earn", restart: "Start over", restarted: "A new simulation has started", apply: "Apply", renew: "Start over with these conditions",
    names: { capital: "Capital", fee: "Fee", minFee: "Least fee", tax: "Tax", share: "My share", slippage: "Slippage", goal: "Goal" },
    keys: "Keys: space pauses, → is the next day, B / S buy / sell, Enter sends the order.",
    virtual: "The money is virtual, nothing is sent to brokers.",
  },
  question: {
    now: (played, day, pct) => `${played || "Random security"}: day ${day}, account ${pct}`,
    again: (pick) => (pick ? `Start over with ${pick}?` : "Start over with a random security?"), begin: (pick) => (pick ? `Start with ${pick}` : "Start with a random one"), stay: "Stay", goOn: "Continue",
    arrived: (played, pick) => `You have a game going on ${played ? `with ${played}` : "with a random security"}. Continue it or start with ${pick}?`,
  },
  notes: {
    halted: "Trading in this security has stopped", lastYears: (n) => `Trading has stopped, so this is its last ${n > 1 ? `${n} years` : "year"} of trading`,
    history: (date) => `The history begins on ${date}`, historyMore: "There were no trades before it, so the game starts later than you asked.",
  },
  goal: { earned: "Earned", target: (sum) => `goal ${sum}`, change: "Change the goal", label: (earned, pct) => `Earned ${earned}, ${pct} of the goal. Change the goal` },
  controls: {
    label: "Time", play: "Play", pause: "Pause", next: "Next day", speed: (n) => `Speed ${n}×`,
    waiting: "Waiting for the next day…",
  },
  chart: {
    buyLine: { limit: "Limit buy", stop: "Stop buy" }, sellLine: { limit: "Limit sell", stop: "Stop sell" }, averagePrice: "Average price", bought: "bought", start: "start", sma: "SMA 50",
    label: "Simulation chart: the days up to today", take: "take-profit", stopLoss: "stop-loss",
    rsi: "RSI(14)", events: "Reports and dividends on the chart",
  },
  now: { account: "on the account", left: (n) => `${n} days left` },
  tabs: { label: "Account, orders and trades", account: "Account", orders: "Orders", trades: "Trades", divider: "Height of the lower part", course: "The account since the start" },
  plaques: {
    holdBetter: (v) => `you are ${v} pp better`, holdWorse: (v) => `you are ${v} pp worse`, holdSame: "the same as you", drawdown: "Max drawdown", drawdownNote: "from the account’s high", goal: "Goal",
    label: "Account", capital: "Capital", cash: "Free money", invested: (sum) => `in shares ${sum}`, ordered: (sum) => `in orders ${sum}`, waiting: (sum) => `${sum} arrives later`, fixed: "Locked in", fixedNote: (dividends, fees) => `dividends ${dividends} · fees ${fees}`,
    hold: "Buy and hold",
  },
  orders: {
    title: "Active orders", none: "No active orders. An order appears here and is seen as a line on the chart.", head: ["Order", "Condition", "Filled", "State"], filled: (n, of) => `${n} of ${of} sh`, states: { open: "waits for the next day’s open", price: "waits for its condition", room: (pct) => `no more than ${pct}% of the volume a day` }, byPrice: { limit: "limit", stop: "stop" }, action: "Cancel", buy: "Purchase", sell: "Sale", withBracket: "+ stop and take",
    atOpen: "at the open", rsi: (above, level) => `RSI ${compared(above)} ${level}`, now: (value) => `now ${value}`, ofMoney: "of the money", ofPosition: "of the position",
  },
  history: {
    title: "Trade history", none: "No trades yet. Buy the security and open the next day.", show: "Show on the chart", head: ["Date", "Trade", "Quantity", "Price", "Result"], buy: "Purchase", sell: "Sale", part: "Partial sale", dividend: "Dividends",
    reasons: { market: "market", limit: "limit", stop: "stop", take: "take-profit", rsi: "by RSI", end: "end of history" }, stopLoss: "stop-loss", took: (n) => `over ${n} d`, since: (change) => `price since then ${change}`,
  },
  card: {
    report: "An NSBU report is out", dividend: "Dividends", paid: "Dividends credited", decided: "Decided", held: (n) => `You have ${n} sh. Decide whether to hold or sell`, none: "No position",
    credited: (sum, n) => `+${sum} UZS credited for ${n} sh`, coming: (sum, n) => `+${sum} UZS for ${n} sh arrives on the payment day`, missed: (now) => `The share was not in the position${now ? " on the record date" : ""} — no dividends received`, go: "Continue",
  },
  end: {
    title: "The simulation is over", was: "It was", mine: "Your result", hold: "Buy and hold", strategy: "SMA 20/50 strategy", counting: "counting…", unknown: "could not be counted", again: "Try again",
    better: "You beat “buy and hold”.", worse: "“Buy and hold” gave more.", equal: "The same as “buy and hold”.",
    sales: (n, won) => `Sales: ${n}, in profit: ${won}`, dividends: (sum) => `Dividends: ${sum}`, fees: (sum) => `Fees: ${sum}`,
    note: "All three results include dividends. The strategy has the same fee, slippage and volume limit as you.",
  },
  trouble: {
    start: "The simulation did not start", next: "The next day did not load",
    offline: "No connection to the server. Check the internet and try again: you will go on from this day.", offlineStart: "No connection to the server. Check the internet and try again.",
    failed: "The server did not answer. Try a little later: nothing is lost.", many: "Too many requests in a row. Wait a minute and try again.",
    restart: ["This simulation cannot go on", "It was opened over 30 days ago, or the site has been updated since. The trades and the account below are as of its last day."],
    restated: ["The prices of this security were restated", "There was a split after the simulation began, and the old prices do not match the new ones. Start over."],
    short: ["This security has little history", "There are not enough trading days for a simulation. Choose another security or a random one."],
    thin: ["This security is hardly traded", "Orders would hardly ever fill. Choose another security or a random one."],
    unknown: ["There is no such security on the exchange’s list", "Choose one from the list or a random one."],
    nothing: ["No random security suits right now", "Choose another start or a security from the list."],
    choose: "Choose another security", lot: "Take a random one", settings: "The settings did not load. Check the connection.",
  },
  tour: {
    ticket: ["Order", "Choose “Buy” or “Sell”. The line below says what will be spent or received before you send it."],
    type: ["Order type", "“Market” fills at the next day’s open. “Limit” and “Stop” wait for your price, “RSI” for an overbought or oversold share."],
    amount: ["Amount", "In per cent, shares or UZS. Selling 25, 50 or 75% is a partial sale: the rest stays in the position."],
    chart: ["Chart", "Each day is a new candle, future prices are not shown. The dashed lines are the average price and your orders, the circles are reports and dividends."],
    time: ["Time", "“Play” runs the days one after another, “Next day” gives one. It pauses on reports and dividends."],
    account: ["Account", "Capital, free money, drawdown and the goal, and what simply buying on the first day would have given. Orders and trades are on the tabs beside."],
  },
};
