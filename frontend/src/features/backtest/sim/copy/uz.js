const sides = { buy: "sotib olish", sell: "sotish" };
/** `slow`: it takes more than a day. */
const fills = (slow) => (slow ? "keyingi kundan bajarila boshlaydi" : "keyingi kun ochilishida bajariladi");
const compared = (above, level) => `RSI ${level} dan ${above ? "yuqori" : "past"} bo‘lganda`;

export const uz = {
  hiddenName: "Tasodifiy qog‘oz", hiddenNote: "oxirida bilib olasiz", day: (n) => `${n}-kun`, before: "boshlanishdan oldin",
  ticket: {
    title: "Buyurtma", side: "Tomon", buy: "Sotib olish", sell: "Sotish", type: "Turi",
    types: { market: "Bozor", limit: "Limit", stop: "Stop", rsi: "RSI" },
    price: { limit: { buy: "Bundan qimmat emas", sell: "Bundan arzon emas" }, stop: { buy: "Agar shunga ko‘tarilsa", sell: "Agar shunga tushsa" } },
    toNow: (change) => `joriy narxga nisbatan ${change}`,
    waits: { limit: { buy: "pasayishni kutadi", sell: "o‘sishni kutadi" }, stop: { buy: "yorib o‘tishda kirish", sell: "tushishdan himoya" } },
    met: "narx bu darajaga yetib bo‘lgan: narx qaytmasa, buyurtma keyingi kun ochilishida bajariladi",
    // With how long it takes beside them: they do not say when.
    slow: { met: "narx bu darajaga yetib bo‘lgan", rsiRule: "Har kuni yopilishda tekshiriladi.", rsiMet: "Shart allaqachon bajarilgan." },
    capped: (n) => `Pul ${n} donaga yetadi`,
    rsiWhen: "RSI(14)", above: "yuqori", below: "past", rsiNow: "Hozir RSI", rsiUnknown: "RSI hali hisoblanmaydi: kunlar kam.",
    rsiRule: "Har kuni yopilishda tekshiriladi, keyingi kuni bajariladi.", rsiMet: "Shart allaqachon bajarilgan: buyurtma keyingi kun ochilishida bajariladi.",
    rsiThin: "Qog‘oz kam savdo qilinadi, RSI aldashi mumkin",
    amount: "Miqdor", units: { pct: "%", shares: "dona", sum: "so‘m" }, unit: "Miqdor nimada", quick: "Ulush",
    bracket: "Stop va teyk", stop: "Stop-loss", take: "Teyk-profit",
    bracketHint: (stop, take) => (stop && take ? "Bajarilgach, olingan miqdorga ikkita buyurtma qo‘yiladi: biri ishlasa, ikkinchisi olinadi." : stop || take ? `Bajarilgach, olingan miqdorga ${stop ? "stop-loss" : "teyk-profit"} qo‘yiladi.` : "Ikkisidan kamida bittasini kiriting."),
    say: {
      spend: (sum, n, price) => `${sum} yechiladi, taxminan ${n} dona, narxi ${price}.`, spendExact: (sum, n, price) => `${n} dona uchun ${sum} yechiladi, narxi ${price}.`,
      receive: (sum, n, price) => `${n} dona uchun ${sum} olasiz, narxi ${price}.`, profit: (sum, pct) => `Foyda ${sum} (${pct}).`, loss: (sum, pct) => `Zarar ${sum} (${pct}).`,
      next: "Keyingi kuni bajariladi.", days: (text) => `Taxminan ${text}da bajariladi.`, year: "Bajarilishi bir yildan uzoq davom etadi.", fee: (sum) => `Komissiya ${sum}.`,
    },
    size: { pct: { buy: (pct) => `pulning ${pct}% iga`, sell: (pct) => (pct === "100" ? "butun pozitsiyani" : `pozitsiyaning ${pct}% ini`) }, sum: (sum) => `${sum} so‘mga`, shares: (n) => `${n} dona` },
    send: (side, what) => `${what[0].toUpperCase()}${what.slice(1)} ${side === "buy" ? "sotib olish" : "sotish"}`,
    wrong: "Belgilangan maydonni tuzating", tooMuch: "100% dan oshmasin",
    kind: { limit: "limit", stop: "stop", rsi: (above, level) => `RSI ${above ? ">" : "<"} ${level}` },
    keys: "Enter — yuborish",
  },
  sent: {
    market: (side, what, slow) => `Buyurtma qabul qilindi: ${what} ${sides[side]} — ${fills(slow)}`,
    priced: (type, price) => `«${type}» buyurtmasi ${price} so‘mga qo‘yildi — narxni kutadi`,
    met: (type, slow) => `«${type}» buyurtmasi qabul qilindi: narx darajaga yetgan, ${fills(slow)}`,
    rsi: (side, above, level) => `Buyurtma qabul qilindi: ${compared(above, level)} ${sides[side]}`,
    buying: "Xarid hali davom etmoqda — uni «Buyurtmalar»da bekor qilish mumkin.",
    quick: (pct, slow) => `${pct === 100 ? "Butun pozitsiyani" : `Pozitsiyaning ${pct}% ini`} sotish — ${slow ? "keyingi kundan, bir necha kun davomida" : "keyingi kun ochilishida"}`,
    cancelled: "Buyurtma bekor qilindi", cancelledPair: "Stop va teyk bekor qilindi",
  },
  happened: {
    triggered: (now, side, above, level) => `RSI ${now}: «${compared(above, level)} ${sides[side]}» buyurtmasi ishladi.`,
    partial: (side, n, of, pct) => `${of} donadan ${n} tasi ${side === "buy" ? "olindi" : "sotildi"}: bir kunda hajmning ${pct}% idan ko‘p olib bo‘lmaydi.`, more: "Qolgani keyingi kunlarda bajariladi.",
    rejected: (side) => `Buyurtma bajarilmadi: ${side === "buy" ? "pul yetarli emas" : "qog‘oz yo‘q"}.`,
    short: "Pul tugadi: xarid buyurtmasining qoldig‘i olindi.", ended: (take) => `${take ? "Teyk-profit" : "Stop-loss"} ishladi: xaridning qoldig‘i olindi.`,
    goal: (sum) => `Maqsadga erishildi: ${sum}`,
  },
  position: {
    title: "Pozitsiya", none: "Pozitsiya yo‘q", empty: "Hozircha qog‘oz yo‘q. Xariddan keyin bu yerda soni, o‘rtacha narxi va foyda chiqadi.",
    shares: "Qog‘ozlar", average: "O‘rtacha narx", value: "Qiymati", profit: "Hozirgi foyda", quick: "Sotish:", all: "Hammasi", sellPart: (pct) => (pct === 100 ? "Butun pozitsiyani sotish" : `Pozitsiyaning ${pct}% ini sotish`),
    account: "hisob",
  },
  setup: {
    title: "Shartlar", lot: "Tasodifiy qog‘oz", lotNote: "Uni sayt tanlaydi, oxirida bilib olasiz",
    refused: { short: ({ has, need }) => (has ? `Savdo kunlari: ${has}, kerak: ${need}` : `Savdo kunlari yo‘q, kerak: ${need}`), thin: ({ has, need, of }) => `Oxirgi ${of} kundan ${has} tasida savdo bo‘lgan, kerak: ${need}` },
    pause: "Hisobot va dividendlarda pauza", start: "Boshlash", starts: { "3y": "3 yil", "2y": "2 yil", "1y": "1 yil", random: "Tasodifiy" },
    goal: "Maqsad: ishlab topish", restart: "Qaytadan boshlash", restarted: "Yangi simulyatsiya boshlandi", apply: "Qo‘llash", renew: "Shu shartlar bilan qaytadan boshlash",
    names: { capital: "Kapital", fee: "Komissiya", minFee: "Eng kam komissiya", tax: "Soliq", share: "Mening ulushim", slippage: "Narx sirpanishi", goal: "Maqsad" },
    keys: "Tugmalar: probel — pauza, → — keyingi kun, B / S — olish / sotish, Enter — buyurtmani yuborish.",
    virtual: "Pul virtual, brokerlarga hech narsa yuborilmaydi.",
  },
  question: {
    now: (played, day, pct) => `${played || "Tasodifiy qog‘oz"}: ${day}-kun, hisob ${pct}`,
    again: (pick) => (pick ? `${pick} bilan qaytadan boshlaysizmi?` : "Tasodifiy qog‘oz bilan qaytadan boshlaysizmi?"), begin: (pick) => (pick ? `${pick} bilan boshlash` : "Tasodifiysi bilan boshlash"), stay: "Qolish", goOn: "Davom ettirish",
    arrived: (played, pick) => `Sizda ${played ? `${played} bo‘yicha` : "tasodifiy qog‘oz bilan"} o‘yin ketmoqda. Uni davom ettirasizmi yoki ${pick} bilan boshlaysizmi?`,
  },
  notes: {
    halted: "Bu qog‘oz bo‘yicha savdolar to‘xtatilgan", lastYears: (n) => `Savdolar to‘xtatilgan, savdolarning oxirgi ${n} yilini olamiz`,
    history: (date) => `Tarix ${date} dan boshlanadi`, historyMore: "Undan oldin savdo bo‘lmagan, shuning uchun o‘yin tanlangan muddatdan keyinroq boshlandi.",
  },
  goal: { earned: "Ishlab topildi", target: (sum) => `maqsad ${sum}`, change: "Maqsadni o‘zgartirish", label: (earned, pct) => `Ishlab topildi: ${earned}, maqsadning ${pct}. Maqsadni o‘zgartirish` },
  controls: {
    label: "Vaqt", play: "Boshlash", pause: "Pauza", next: "Keyingi kun", speed: (n) => `Tezlik ${n}×`,
    waiting: "Keyingi kun kutilmoqda…",
  },
  chart: {
    buyLine: { limit: "Limit xarid", stop: "Stop xarid" }, sellLine: { limit: "Limit sotuv", stop: "Stop sotuv" }, averagePrice: "O‘rtacha narx", bought: "oldim", start: "start", sma: "SMA 50",
    label: "Simulyatsiya grafigi: bugungacha bo‘lgan kunlar", take: "teyk-profit", stopLoss: "stop-loss",
    rsi: "RSI(14)", events: "Grafikdagi hisobotlar va dividendlar",
  },
  now: { account: "hisobda", left: (n) => `${n} kun qoldi` },
  tabs: { label: "Hisob, buyurtmalar va bitimlar", account: "Hisob", orders: "Buyurtmalar", trades: "Bitimlar", divider: "Pastki qism balandligi", course: "O‘yin boshidan hisob" },
  plaques: {
    holdBetter: (v) => `siz ${v} f. p. yaxshisiz`, holdWorse: (v) => `siz ${v} f. p. yomonsiz`, holdSame: "sizniki bilan bir xil", drawdown: "Maks. tushish", drawdownNote: "hisobning eng yuqorisidan", goal: "Maqsad",
    label: "Hisob", capital: "Kapital", cash: "Bo‘sh pul", invested: (sum) => `qog‘ozlarda ${sum}`, ordered: (sum) => `buyurtmalarda ${sum}`, waiting: (sum) => `${sum} keyinroq tushadi`, fixed: "Qayd etilgan", fixedNote: (dividends, fees) => `dividend ${dividends} · komissiya ${fees}`,
    hold: "Sotib olib ushlash",
  },
  orders: {
    title: "Faol buyurtmalar", none: "Faol buyurtma yo‘q. Buyurtma shu yerda chiqadi va grafikda chiziq bo‘lib ko‘rinadi.", head: ["Buyurtma", "Shart", "Bajarildi", "Holati"], filled: (n, of) => `${of} donadan ${n} tasi`, states: { open: "keyingi kun ochilishini kutmoqda", price: "shartni kutmoqda", room: (pct) => `kuniga hajmning ${pct}% idan ko‘p emas` }, byPrice: { limit: "limit", stop: "stop" }, action: "Bekor qilish", buy: "Xarid", sell: "Sotuv", withBracket: "+ stop va teyk",
    atOpen: "ochilishda", rsi: (above, level) => `RSI ${level} dan ${above ? "yuqori" : "past"}`, now: (value) => `hozir ${value}`, ofMoney: "pulning", ofPosition: "pozitsiyaning",
  },
  history: {
    title: "Bitimlar tarixi", none: "Hozircha bitim yo‘q. Qog‘oz sotib oling va keyingi kunni oching.", show: "Grafikda ko‘rsatish", head: ["Sana", "Bitim", "Soni", "Narx", "Natija"], buy: "Xarid", sell: "Sotuv", part: "Qisman sotuv", dividend: "Dividendlar",
    reasons: { market: "bozor", limit: "limit", stop: "stop", take: "teyk-profit", rsi: "RSI bo‘yicha", end: "tarix oxiri" }, stopLoss: "stop-loss", took: (n) => `${n} kunda`, since: (change) => `shundan beri narx ${change}`,
  },
  card: {
    report: "NSBU hisoboti chiqdi", dividend: "Dividendlar", paid: "Dividendlar tushdi", decided: "Qaror qabul qilindi", held: (n) => `Sizda ${n} dona bor. Ushlash yoki sotishni hal qiling`, none: "Pozitsiya yo‘q",
    credited: (sum, n) => `${n} dona uchun +${sum} so‘m tushdi`, coming: (sum, n) => `${n} dona uchun +${sum} so‘m to‘lov kuni tushadi`, missed: (now) => `${now ? "Reyestr sanasida qog‘oz" : "Qog‘oz"} pozitsiyada bo‘lmagan — dividend olinmadi`, go: "Davom etish",
  },
  end: {
    title: "Simulyatsiya tugadi", was: "Bu qog‘oz:", mine: "Sizning natijangiz", hold: "Sotib olib ushlash", strategy: "SMA 20/50 strategiyasi", counting: "hisoblanmoqda…", unknown: "hisoblab bo‘lmadi", again: "Qayta urinish",
    better: "Siz «sotib olib ushlash»dan o‘zdingiz.", worse: "«Sotib olib ushlash» ko‘proq berdi.", equal: "«Sotib olib ushlash» bilan bir xil.",
    sales: (n, won) => `Sotuvlar: ${n}, foydada — ${won}`, dividends: (sum) => `Dividendlar: ${sum}`, fees: (sum) => `Komissiya: ${sum}`,
    note: "Uchala natija ham dividendlar bilan. Strategiyada komissiya, narx sirpanishi va hajm chegarasi siznikidek.",
  },
  trouble: {
    start: "Simulyatsiyani boshlab bo‘lmadi", next: "Keyingi kun yuklanmadi",
    offline: "Server bilan aloqa yo‘q. Internetni tekshirib, qayta urining — shu kundan davom etasiz.", offlineStart: "Server bilan aloqa yo‘q. Internetni tekshirib, qayta urining.",
    failed: "Server javob bermadi. Birozdan keyin urining — hech narsa yo‘qolmadi.", many: "Ketma-ket so‘rovlar juda ko‘p. Bir daqiqa kutib, qayta urining.",
    restart: ["Bu simulyatsiyani davom ettirib bo‘lmaydi", "U 30 kundan oldin ochilgan yoki shundan beri sayt yangilangan. Quyidagi bitimlar va hisob — oxirgi kun holatiga."],
    restated: ["Bu qog‘oz narxlari qayta hisoblangan", "Simulyatsiya boshlangandan keyin split bo‘ldi, eski narxlar yangilariga mos emas. Qaytadan boshlang."],
    short: ["Qog‘oz tarixi kam", "Simulyatsiya uchun savdo kunlari yetmaydi. Boshqa yoki tasodifiy qog‘ozni tanlang."],
    thin: ["Qog‘oz deyarli savdo qilinmaydi", "Buyurtmalar deyarli bajarilmas edi. Boshqa yoki tasodifiy qog‘ozni tanlang."],
    unknown: ["Birja ro‘yxatida bunday qog‘oz yo‘q", "Ro‘yxatdan yoki tasodifiy qog‘ozni tanlang."],
    nothing: ["Hozir mos tasodifiy qog‘oz yo‘q", "Boshqa boshlanishni yoki ro‘yxatdan qog‘oz tanlang."],
    choose: "Boshqa qog‘oz tanlash", lot: "Tasodifiysini olish", settings: "Sozlamalar yuklanmadi. Aloqani tekshiring.",
  },
  tour: {
    ticket: ["Buyurtma", "«Sotib olish» yoki «Sotish»ni tanlang. Pastdagi qator yuborishdan oldin qancha yechilishini yoki olishingizni aytadi."],
    type: ["Buyurtma turi", "«Bozor» — keyingi kun ochilishida. «Limit» va «Stop» sizning narxingizni, «RSI» — haddan tashqari xarid yoki sotuvni kutadi."],
    amount: ["Miqdor", "Foizda, donada yoki so‘mda. 25, 50 yoki 75% sotish — qisman: qolgani pozitsiyada qoladi."],
    chart: ["Grafik", "Har kuni yangi sham, kelajak narxlari ko‘rinmaydi. Punktir — o‘rtacha narx va buyurtmalaringiz, doirachalar — hisobot va dividendlar."],
    time: ["Vaqt", "«Boshlash» kunlarni ketma-ket ochadi, «Keyingi kun» — bittadan. Hisobot va dividendlarda pauza bo‘ladi."],
    account: ["Hisob", "Kapital, bo‘sh pul, tushish va maqsad. Yonida birinchi kuni shunchaki olib qo‘yish qancha bergani. Buyurtma va bitimlar yon varaqlarda."],
  },
};
