// The privacy policy and the account deletion page, in the site's three languages.
// Every statement describes what the code does. When what is collected, kept or
// deleted changes, this text and the answers in the app stores change with it
// (uzstock-mobile docs/store/).
//   kept data        identity/schema.py
//   visits           web_analytics.py, frontend/src/lib/track.js
//   deletion         identity/profile.py, delete_account
//   backups          scripts/backup_postgres.sh (14 daily copies)

const privacy = {
  ru: {
    title: "Политика конфиденциальности",
    lead: "Здесь описано, какие данные собирают сайт uzstock.uz и приложение UZStock, зачем они нужны и как их удалить. Котировки, компании и новости можно смотреть без аккаунта.",
    sections: [
      { id: "account", title: "Данные аккаунта", text: "Мы храним их, пока существует ваш аккаунт:", items: [
        "email, имя и фото профиля, если вы его добавили. При входе через Google мы получаем от Google email, имя и фото;",
        "пароль — только в виде хеша, по которому его нельзя прочитать;",
        "то, что вы сохраняете сами: избранное, заметки, сделки портфеля, сравнения, стратегии, рисунки на графиках, условия уведомлений и историю анализов;",
        "сообщения, которые вы отправили через «Обратную связь»;",
        "список входов: время, IP-адрес и тип устройства. По нему вы можете увидеть и завершить чужой сеанс.",
      ] },
      { id: "visits", title: "Статистика посещений", text: "Мы сами считаем посещения, чтобы понимать, какие разделы нужны. Записываются:", items: [
        "открытые страницы, время на них и действия: поиск, открытие графика или отчёта. Текст поискового запроса не сохраняется;",
        "случайный номер браузера или приложения и номер посещения. Если вы вошли в аккаунт — также номер аккаунта;",
        "язык, тип устройства, браузер, система и размер экрана;",
        "страна, регион и город, определённые по IP-адресу. Сам IP-адрес в статистике не хранится, только его необратимый код.",
      ] },
      { id: "use", title: "Зачем нужны данные", text: "Чтобы вы могли войти, пользоваться сохранённым и получать уведомления, чтобы защищать аккаунты от взлома и улучшать сервис. Мы не продаём данные и не показываем рекламу на их основе. Сторонних счётчиков и рекламных модулей на сайте и в приложении нет." },
      { id: "share", title: "Кто ещё получает данные", text: "Мы передаём данные только тогда, когда без этого сервис не работает:", items: [
        "почтовому сервису — ваш email, чтобы отправить код или письмо;",
        "Google — если вы сами выбрали вход через Google;",
        "государственным органам — если этого требует закон.",
      ] },
      { id: "pictures", title: "Картинки в новостях", text: "Некоторые картинки загружаются с сайтов изданий. Такой сайт видит ваш IP-адрес, как при обычном посещении." },
      { id: "storage", title: "Что хранится на устройстве", text: "Ключ входа, язык, тема, настройки экрана и случайный номер для статистики. Они исчезнут, если очистить данные сайта или удалить приложение. Данные передаются по защищённому соединению." },
      { id: "retention", title: "Сколько хранятся данные", text: "Данные аккаунта — до его удаления. После удаления они остаются в резервных копиях ещё до 14 дней. Статистика посещений хранится без установленного срока; после удаления аккаунта она больше не связана с ним." },
      { id: "rights", title: "Ваши права", text: "В разделе «Профиль → Данные» можно скачать свои данные, очистить историю анализов и удалить аккаунт. Чтобы исправить данные или задать вопрос, напишите нам." },
      { id: "children", title: "Дети", text: "Сервис рассчитан на взрослых. Мы не собираем данные детей намеренно." },
      { id: "changes", title: "Изменения", text: "Если политика изменится, новый текст и дата появятся на этой странице." },
    ],
    contact: "Кто отвечает за данные", updated: "Обновлено", other: "Удаление аккаунта",
  },
  uz: {
    title: "Maxfiylik siyosati",
    lead: "Bu yerda uzstock.uz sayti va UZStock ilovasi qanday ma’lumotlarni yig‘ishi, ular nima uchun kerakligi va ularni qanday o‘chirish mumkinligi yozilgan. Kotirovkalar, kompaniyalar va yangiliklarni hisobsiz ko‘rish mumkin.",
    sections: [
      { id: "account", title: "Hisob ma’lumotlari", text: "Ularni hisobingiz mavjud bo‘lgan davrda saqlaymiz:", items: [
        "email, ism va qo‘shgan bo‘lsangiz, profil surati. Google orqali kirganingizda Google bizga email, ism va suratni beradi;",
        "parol — faqat uni o‘qib bo‘lmaydigan xesh ko‘rinishida;",
        "o‘zingiz saqlagan narsalar: tanlanganlar, eslatmalar, portfel bitimlari, solishtirishlar, strategiyalar, grafikdagi chizmalar, bildirishnoma shartlari va tahlillar tarixi;",
        "«Fikr-mulohaza» orqali yuborgan xabarlaringiz;",
        "kirishlar ro‘yxati: vaqt, IP-manzil va qurilma turi. U orqali begona seansni ko‘rib, yakunlashingiz mumkin.",
      ] },
      { id: "visits", title: "Tashriflar statistikasi", text: "Qaysi bo‘limlar kerakligini bilish uchun tashriflarni o‘zimiz hisoblaymiz. Quyidagilar yoziladi:", items: [
        "ochilgan sahifalar, ularda o‘tkazilgan vaqt va amallar: qidiruv, grafik yoki hisobotni ochish. Qidiruv matni saqlanmaydi;",
        "brauzer yoki ilovaning tasodifiy raqami va tashrif raqami. Hisobga kirgan bo‘lsangiz — hisob raqami ham;",
        "til, qurilma turi, brauzer, tizim va ekran o‘lchami;",
        "IP-manzil bo‘yicha aniqlangan mamlakat, viloyat va shahar. IP-manzilning o‘zi statistikada saqlanmaydi, faqat uning qaytarib bo‘lmaydigan kodi saqlanadi.",
      ] },
      { id: "use", title: "Ma’lumotlar nima uchun kerak", text: "Hisobga kirishingiz, saqlaganlaringizdan foydalanishingiz va bildirishnoma olishingiz, hisoblarni buzishdan himoya qilish va xizmatni yaxshilash uchun. Biz ma’lumotlarni sotmaymiz va ular asosida reklama ko‘rsatmaymiz. Sayt va ilovada begona hisoblagichlar va reklama modullari yo‘q." },
      { id: "share", title: "Ma’lumotlarni yana kim oladi", text: "Ma’lumotlarni faqat usiz xizmat ishlamaydigan hollarda beramiz:", items: [
        "pochta xizmatiga — kod yoki xat yuborish uchun emailingizni;",
        "Google’ga — agar Google orqali kirishni o‘zingiz tanlasangiz;",
        "davlat organlariga — agar qonun talab qilsa.",
      ] },
      { id: "pictures", title: "Yangiliklardagi rasmlar", text: "Ba’zi rasmlar nashrlarning saytlaridan yuklanadi. Bunday sayt oddiy tashrifdagi kabi IP-manzilingizni ko‘radi." },
      { id: "storage", title: "Qurilmada nima saqlanadi", text: "Kirish kaliti, til, mavzu, ekran sozlamalari va statistika uchun tasodifiy raqam. Sayt ma’lumotlarini tozalasangiz yoki ilovani o‘chirsangiz, ular yo‘qoladi. Ma’lumotlar himoyalangan ulanish orqali uzatiladi." },
      { id: "retention", title: "Ma’lumotlar qancha saqlanadi", text: "Hisob ma’lumotlari — hisob o‘chirilguncha. O‘chirilgandan keyin ular zaxira nusxalarda yana 14 kungacha qoladi. Tashriflar statistikasi belgilangan muddatsiz saqlanadi; hisob o‘chirilgach, u hisob bilan bog‘lanmaydi." },
      { id: "rights", title: "Huquqlaringiz", text: "«Profil → Ma’lumotlar» bo‘limida ma’lumotlaringizni yuklab olish, tahlillar tarixini tozalash va hisobni o‘chirish mumkin. Ma’lumotlarni tuzatish yoki savol berish uchun bizga yozing." },
      { id: "children", title: "Bolalar", text: "Xizmat kattalar uchun mo‘ljallangan. Biz bolalar ma’lumotlarini ataylab yig‘maymiz." },
      { id: "changes", title: "O‘zgarishlar", text: "Siyosat o‘zgarsa, yangi matn va sana shu sahifada paydo bo‘ladi." },
    ],
    contact: "Ma’lumotlar uchun kim javob beradi", updated: "Yangilangan", other: "Hisobni o‘chirish",
  },
  en: {
    title: "Privacy policy",
    lead: "This page says what data the uzstock.uz website and the UZStock app collect, what it is for and how to delete it. You can read prices, companies and news without an account.",
    sections: [
      { id: "account", title: "Account data", text: "We keep it for as long as your account exists:", items: [
        "your email, name and profile photo, if you added one. When you sign in with Google, Google gives us your email, name and photo;",
        "your password, only as a hash it cannot be read back from;",
        "what you save yourself: favourites, notes, portfolio trades, comparisons, strategies, chart drawings, alert conditions and analysis history;",
        "messages you sent through Feedback;",
        "your sign-ins: time, IP address and type of device. They let you spot and end a session that is not yours.",
      ] },
      { id: "visits", title: "Visit statistics", text: "We count visits ourselves to learn which sections people need. We record:", items: [
        "pages opened, time spent on them and actions such as a search or opening a chart or report. The text of a search is not kept;",
        "a random number for the browser or app and a number for the visit. If you are signed in, also your account number;",
        "language, type of device, browser, system and screen size;",
        "country, region and city worked out from the IP address. The statistics do not keep the IP address itself, only a code that cannot be turned back into it.",
      ] },
      { id: "use", title: "What the data is for", text: "To let you sign in, use what you saved and receive alerts, to protect accounts and to improve the service. We do not sell data or show ads based on it. The website and the app contain no third-party trackers or advertising modules." },
      { id: "share", title: "Who else receives data", text: "We pass data on only when the service cannot work without it:", items: [
        "to the email service: your email address, to send you a code or a letter;",
        "to Google: if you choose to sign in with Google;",
        "to public authorities: if the law requires it.",
      ] },
      { id: "pictures", title: "Pictures in the news", text: "Some pictures load from the publishers' own websites. Such a website sees your IP address, as on an ordinary visit." },
      { id: "storage", title: "What is kept on your device", text: "Your sign-in key, language, theme, screen settings and the random number for statistics. They are gone once you clear the site's data or remove the app. Data travels over an encrypted connection." },
      { id: "retention", title: "How long data is kept", text: "Account data is kept until the account is deleted. After that it stays in backups for up to 14 more days. Visit statistics have no fixed time limit; once an account is deleted, they are no longer linked to it." },
      { id: "rights", title: "Your rights", text: "In Profile → Data & privacy you can download your data, clear your analysis history and delete your account. To correct your data or ask a question, write to us." },
      { id: "children", title: "Children", text: "The service is meant for adults. We do not knowingly collect children's data." },
      { id: "changes", title: "Changes", text: "If this policy changes, the new text and its date will appear on this page." },
    ],
    contact: "Who is responsible for the data", updated: "Updated", other: "Deleting your account",
  },
};

const accountDeletion = {
  ru: {
    title: "Удаление аккаунта",
    lead: "Аккаунт UZStock один для сайта и приложения. Удалить его можно самостоятельно, и он удаляется сразу.",
    sections: [
      { id: "steps", title: "Как удалить", ordered: true, items: [
        "Войдите в аккаунт на сайте uzstock.uz или в приложении.",
        "Откройте «Профиль», затем «Данные».",
        "Введите свой email и пароль или код двухфакторной защиты. Если вы регистрировались через Google, на сайте вместо пароля можно ещё раз войти через Google.",
        "Нажмите «Удалить аккаунт навсегда».",
      ] },
      { id: "locked", title: "Если войти не получается", text: "Восстановите пароль на странице входа. Если и это не помогло, напишите нам с почты, на которую зарегистрирован аккаунт." },
      { id: "removed", title: "Что удаляется", text: "Email, имя, фото, пароль, избранное, заметки, портфель, сравнения, стратегии, рисунки, условия уведомлений, история анализов, сообщения в обратной связи и список входов. Вернуть их нельзя." },
      { id: "stays", title: "Что остаётся", items: [
        "резервные копии — до 14 дней;",
        "статистика посещений и оценки сайта — без связи с аккаунтом;",
        "записи о действиях администраторов с аккаунтом, если они были, — для безопасности.",
      ] },
    ],
    open: "Открыть профиль", contact: "Связаться с нами", updated: "Обновлено", other: "Политика конфиденциальности",
  },
  uz: {
    title: "Hisobni o‘chirish",
    lead: "UZStock hisobi sayt va ilova uchun bitta. Uni o‘zingiz o‘chirishingiz mumkin, u darhol o‘chiriladi.",
    sections: [
      { id: "steps", title: "Qanday o‘chiriladi", ordered: true, items: [
        "uzstock.uz saytida yoki ilovada hisobingizga kiring.",
        "«Profil», so‘ng «Ma’lumotlar» bo‘limini oching.",
        "Emailingizni va parolni yoki ikki bosqichli himoya kodini kiriting. Google orqali ro‘yxatdan o‘tgan bo‘lsangiz, saytda parol o‘rniga Google orqali qayta kirish mumkin.",
        "«Hisobni butunlay o‘chirish» tugmasini bosing.",
      ] },
      { id: "locked", title: "Agar kira olmasangiz", text: "Kirish sahifasida parolni tiklang. Bu ham yordam bermasa, hisob ro‘yxatdan o‘tgan pochtadan bizga yozing." },
      { id: "removed", title: "Nima o‘chiriladi", text: "Email, ism, surat, parol, tanlanganlar, eslatmalar, portfel, solishtirishlar, strategiyalar, chizmalar, bildirishnoma shartlari, tahlillar tarixi, fikr-mulohaza xabarlari va kirishlar ro‘yxati. Ularni qaytarib bo‘lmaydi." },
      { id: "stays", title: "Nima qoladi", items: [
        "zaxira nusxalar — 14 kungacha;",
        "tashriflar statistikasi va saytga berilgan baholar — hisob bilan bog‘lanmagan holda;",
        "administratorlarning hisob bilan bajargan amallari yozuvlari, agar bo‘lgan bo‘lsa, — xavfsizlik uchun.",
      ] },
    ],
    open: "Profilni ochish", contact: "Biz bilan bog‘lanish", updated: "Yangilangan", other: "Maxfiylik siyosati",
  },
  en: {
    title: "Deleting your account",
    lead: "One UZStock account works on the website and in the app. You can delete it yourself, and it is deleted at once.",
    sections: [
      { id: "steps", title: "How to delete it", ordered: true, items: [
        "Sign in at uzstock.uz or in the app.",
        "Open Profile, then Data & privacy.",
        "Enter your email and your password or two-factor code. If you signed up with Google, on the website you can sign in with Google again instead of giving a password.",
        "Press Delete account permanently.",
      ] },
      { id: "locked", title: "If you cannot sign in", text: "Reset your password on the sign-in page. If that does not help, write to us from the email address the account is registered to." },
      { id: "removed", title: "What is deleted", text: "Your email, name, photo, password, favourites, notes, portfolio, comparisons, strategies, drawings, alert conditions, analysis history, feedback messages and sign-in list. They cannot be restored." },
      { id: "stays", title: "What stays", items: [
        "backups, for up to 14 days;",
        "visit statistics and site ratings, no longer linked to the account;",
        "records of what administrators did with the account, if anything, for security.",
      ] },
    ],
    open: "Open profile", contact: "Contact us", updated: "Updated", other: "Privacy policy",
  },
};

export const LEGAL = { privacy, accountDeletion };
