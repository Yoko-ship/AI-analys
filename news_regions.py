"""Which of Uzbekistan's 14 regions a story is about, read from its own words.

The news page filters by region (customer, 2026-12-15). Since 2026-12-16 the classifier
names the region of each new story and an editor can correct it (news_store reads those
first). The rules here cover the stories it has not read, and ``regions_named`` checks
its answer against the words of the story.

What decides:

1. The headline. Only when it names no place, the first sentence of our summary —
   later sentences are where a national figure lists its leading regions. The
   publisher's snippet is never read: it opens with the dateline city.
2. A company is not a place. Quoted names, names beside a legal form and runs of
   capitals are taken out first; the few enterprises whose name does tell where they
   work are listed in ``_ENTERPRISES``. A river is not the town on its bank, and a
   place named to leave it out («за пределами Ташкента») is not one either.
3. A story naming more than ``_MAX_REGIONS`` regions is about the country. The Fergana
   Valley alone is three regions, so it names none of them. So is a summary that sets a
   national figure beside a region's: «в Узбекистане — на 18%, а в Ташкенте — на 27,5%»,
   and a headline that only says which region leads in a national figure.
4. The country's one nuclear plant is being built in the Jizzakh region. A story about it
   belongs there even when its text names no region.

Known gap: «Ташкент» used for the government («Ташкент и Москва договорились») counts
as the city.
"""
from __future__ import annotations

import re
from typing import Any

REGIONS = ("an", "nm", "fe", "kk", "xo", "na", "su", "sa", "tr", "si", "ji", "bu", "qa", "tc")
_MAX_REGIONS = 3
_VALLEY_REGIONS = 3

# The apostrophes Uzbek is typed with, and the letters of its newer alphabet.
_SPELLING = str.maketrans({
    **dict.fromkeys("ʻʼ’‘`´", "'"), "ё": "е", "Ё": "Е", "ş": "sh", "Ş": "Sh", "ç": "ch", "Ç": "Ch",
    "ö": "o'", "Ö": "O'", "ğ": "g'", "Ğ": "G'", " ": " ", "­": None})

_LIST = r"(?:\s*,\s*|\s+(?:и|va|ва|and)\s+)"
_VALLEY = r"ферганск\w+ долин\w*|farg'ona vod\w+|фар[гғ]она водий\w*|ferg?h?ana valley"
_TASHKENT_REGION = (
    r"tashkentsk\w+ (?:oblast|ra[iy]on)\w*|"
    rf"ташкентск\w+(?:{_LIST}\w+ск\w+)*\s+(?:област\w*|обл\b|район\w*)|ташобласт\w*|"
    r"(?:под|близ|возле|недалеко от|окрестностях) ташкент(?:ом|а)\b|"
    rf"toshkent(?:{_LIST}\w+)*\s+(?:viloyatlar\w*)|toshkent\s+(?:viloyat|tuman)\w*|"
    rf"тошкент(?:{_LIST}\w+)*\s+(?:вилоятлар\w*)|тошкент\s+(?:вилоят|туман)\w*|"
    rf"(?:near|outside)\s+tashkent\b|tashkent(?:{_LIST}\w+)*\s+(?:regions|provinces)|tashkent\s+(?:region|province|oblast|district)\b")

# Any letter case. «\w*» follows a stem only where nothing else begins with it.
_PLACES = {
    "an": r"андижан\w*|andijon\w*|andijan\w*|андижон\w*|"
          r"(?<!банк )(?<!bank )(?:асак(?:а|е|у|и|инск\w+)|asaka(?:da|dan|ga|dagi)?)(?!\s+(?:банк|bank))|шахрихан\w*|shahrixon\w*",
    "nm": r"наманган\w*|namangan\w*|чартак\w*|chortoq\w*|касансай\w*|kosonsoy\w*|туракурган\w*|to'raqo'rg'on\w*",
    "fe": r"ферган(?:а|ы|е|у|ой|ск\w+)|farg'ona\w*|фар[гғ]она\w*|ferg?h?ana|"
          r"коканд\w*|qo'qon\w*|kokand|маргилан\w*|marg'ilon\w*|кувасай\w*|quvasoy\w*|риштан\w*|rishton\w*|дангарин\w*",
    "kk": r"каракалпак\w*|qoraqalpo\w*(?:'\w+)?|[қк]ора[қк]алпо\w*|karakalpak\w*|нукус\w*|nukus\w*|муйнак\w*|mo'ynoq\w*|"
          r"кунград\w*|qo'ng'irot\w*|тахиаташ\w*",
    "xo": r"хорезм(?:а|е|у|ом|ск\w+)?|xorazm(?!iy)\w*|хоразм(?!ий)\w*|khorezm|ургенч\w*|urganch\w*|urgench|"
          r"хив(?:а|ы|е|у|ой|инск\w+)|xiva(?:da|dan|ga|dagi|ning)?|khiva",
    "na": r"навоийск\w+|навои|navoiy?(?:da|dan|ga|dagi|ning)?|навоий(?:да|дан|га|даги|нинг)?|учкудук\w*|uchquduq\w*",
    "su": r"сурхандарь\w+|surxondaryo\w*|surkhandar\w+|сурхондаре\w*|термез\w*|termiz\w*|термиз\w*|termez|шерабад\w*|sherobod\w*|"
          r"денау(?:ск\w+)?|denau|denov(?:da|dagi|dan|ga)|denov\s+(?:tuman|shah)\w*|денов(?:да|даги|дан|га)|денов\s+(?:туман|ша[ҳх])\w*",
    "sa": r"самарканд\w*|samarqand\w*|самар[қк]анд\w*|samarkand(?:a|e|u|om|sk\w+)?|каттакурган\w*|kattaqo'rg'on\w*|ургут(?:а|е|ск\w+)?|urgut(?:da)?",
    "tr": r"чирчи[кқ]\w*|chirchiq\w*|ангрен\w*|angren\w*|алмалык\w*|olmaliq\w*|бекабад\w*|bekobod\w*|ахангаран\w*|ohangaron\w*|"
          r"янгиюл\w+|yangiyo'l\w*|нурафшон\w*|nurafshon\w*|зангиат\w+|zangiota\w*|бостанлык\w*|bo'stonliq\w*|чарвак\w*|chorvoq\w*|"
          r"паркент\w*|parkent\w*|газалкент\w*|g'azalkent\w*|кибрай\w*|qibray\w*|чиназ\w*",
    "si": r"сырдарьинск\w+|sirdaryo viloyat\w*|сирдаре вилоят\w*|syrdarya region|гулистан\w*|guliston\w*|янгиер\w*|yangiyer\w*",
    "ji": r"джизак\w*|jizzax\w*|жиззах\w*|jizzakh|заамин\w*|зомин\w*|zomin\w*",
    "bu": r"бухар(?:а|ы|е|у|ой|ск\w+)|buxoro\w*|бухоро\w*|bukhara|гиждуван\w*|g'ijduvon\w*|вабкент\w*",
    "qa": r"кашкадарь\w+|qashqadaryo\w*|[қк]аш[қк]адаре\w*|kashkadar\w+|шахрисабз\w*|shahrisabz\w*|"
          r"талимарджан\w*|talimarjon\w*|дехканабад\w*|dehqonobod\w*|мубарек(?:а|е|у|ом|ск\w+)?|mubarek|муборак(?:да|даги|дан)|муборак\s+(?:туман|ша[ҳх]|газ)\w*|"
          r"muborak(?:da|dagi|dan)|muborak\s+(?:tuman|shah|gaz)\w*|шуртан\w*",
    "tc": r"ташкент(?:а|е|у|ом|ск\w+|ц\w+)?|toshkent\w*|тошкент\w*|tashkent(?:a|e|u|om|sk\w+)?",
}
# Names that are ordinary words in lower case: «gazli» (gas-fired), «qarshi» (against),
# «guzar» (the square of a mahalla).
_CAPITALISED = {
    "qa": r"Карши(?:нск\w+)?|Qarshi(?:da|dan|ga|dagi|ning)?|Қарши(?:да|дан|га|даги|нинг)?|"
          r"Гузар(?:а|е|у|ом|ск\w+)?|G'uzor(?:da|dan|ga|dagi|ning)?|Ғузор(?:да|дан|га|даги|нинг)?|Guzar",
    "bu": r"Газли(?:йск\w+)?|Gazli(?:da|dan|ga|dagi|ning)?",
}
# The river has the region's name in Russian short form and in Uzbek.
_SYRDARYA = r"сырдарь(?:я|и|е|ю|ей)|sirdaryo(?:da|dan|ga|dagi|ning)?|сирдаре(?:да|дан|га|даги|нинг)?|syr\s?darya"
# The river, its valley and a town in the Navoi region share one name.
_ZARAFSHAN = r"зарафшан(?:а|е|у|ом|ск\w+)?|zarafshon(?:da|dan|ga|dagi|ning)?|зарафшон(?:да|дан|га|даги|нинг)?|zarafshan"
_WATER = r"\bрек[аиеу]?\b|рекой|вод[аыеу]\b|водохранил|бассейн|русл|амударь|аральск|daryosi|\bsuv|amudaryo|\briver|basin|\bwater|дареси|\bсув"

# Headlines only: the enterprises whose name stands for the town they work in.
_ENTERPRISES = {
    "na": r"нгмк|nmmc|ngmk|nkmk|навоий?\s?азот|navoiy?\s?azot|навоийуран|navoiy?uran|кызылкумцемент|qizilqumsement",
    "tr": r"агмк|ammc|agmk|okmk|алмалыкск\w+ (?:гмк|горно-металлург\w+)|maxam-chirchiq|максам-чирчик|бекабадцемент|bekobodsement",
    "fe": r"фергана\s?азот|farg'ona\s?azot|fergana\s?azot|кувасайцемент|quvasoysement",
}
_RIVERS = r"(?:чирчи[кқ]|ангрен|ахангаран|сурхандарь|кашкадарь)\w*|chirchiq|angren|ohangaron|surxondaryo|qashqadaryo"
# Not the place: a person, an exchange, a street, a river, a company written as two words.
_NOT_PLACES = (
    rf"(?:рек(?:а|и|е|у|ой|ам|ами|ах)?|р\.)\s+(?:{_RIVERS})|(?:{_RIVERS})\s+(?:daryosi\w*|дареси\w*|river)|"
    r"(?:навоий?|navoiy?|фергана|farg'ona|fergana)\s+(?:азот|azot)\w*|"
    r"(?:алишер\w*|alisher)\s+(?:навои|navoiy?|навоий)\w*|(?:имени|им\.|улиц\w+|проспект\w*|ул\.)\s+навои\b|"
    r"navoiy? (?:nomidagi|ko'chasi|teatri|theatre|theater|street)|навоий номидаги|"
    r"(?:рфб|фондов\w+ бирж\w+)\s+(?:ташкент|тошкент|toshkent)\w*|ташкентск\w+ (?:республиканск\w+ )?фондов\w+ бирж\w+|"
    r"(?:зарафшан|зеравшан)\w* (?:долин|хребт|хребет|оазис)\w*|долин\w* (?:зарафшан|зеравшан)\w*|"
    r"zarafshon (?:vodiy|vohas)\w*|зарафшон (?:водий|воҳас)\w*|zarafshan (?:valley|range)|"
    r"(?:рамазан|байрам|хайит|ид)\w* мубарек|"
    r"ташкентск\w+ (?:международн\w+ )?инвестиционн\w+ форум\w*|(?:toshkent|tashkent) (?:xalqaro |international )?(?:investitsiya\w*|investment) forum\w*|"
    r"тошкент (?:хал[қк]аро )?инвестиция\w* форум\w*|"
    r"toshkent (?:respublika )?fond birja\w*|тошкент (?:республика )?фонд биржа\w*|tashkent (?:republican )?stock exchange")

# «Помимо» is not here: it adds a place to the others.
_LEFT_OUT = re.compile(
    r"\b(?i:за пределами|за исключением|не считая|кроме|excluding|except(?: for| in)?)\s+(?:(?i:г\.|города?)\s*)?"
    r"[A-ZА-ЯЎҚҒҲ][\w'-]*(?:\s+(?:и|and)\s+[A-ZА-ЯЎҚҒҲ][\w'-]*)*(?:\s+(?i:област|район|region)\w*)?|"
    r"\b[A-ZА-ЯЎҚҒҲ][\w']*(?:dan tashqari|дан ташқари)\b")
_COUNTRY = re.compile(
    r"\bв (?:целом по )?узбекистане\b|\bпо (?:всей )?(?:стране|республике|узбекистану)\b|\bo'zbekistonda\b|\bўзбекистонда\b|"
    r"\b(?:mamlakat|respublika)(?:da| bo'yicha)\b|\b(?:мамлакат|республика)(?:да| бўйича)\b|\bin uzbekistan\b|\bnationwide\b", re.I)
_FIGURE = re.compile(
    r"\d\s*(%|процент|foiz|фоиз|percent|трлн|trln|trillion|млрд|mlrd|billion|млн|mln|million|тыс|ming|минг|thousand)", re.I)
_CLAUSE = re.compile(r"[,;]\s+")
_QUOTED = re.compile(r"«[^«»]*»|“[^“”]*”|„[^„“”]*[“”]|\"[^\"]*\"")
_NEW_TASHKENT = re.compile(r"\W*(?:нов\w+ ташкент\w*|yangi toshkent\w*|янги тошкент\w*|new tashkent)\W*", re.I)
_QUOTED_SPEECH_WORDS = 5
_NAME = r"[A-ZА-ЯЎҚҒҲ][\w'-]*"
_FORM_FIRST = re.compile(
    rf"\b(?:ООО|ОАО|ЗАО|АО|АК|АКБ|АТБ|СП|ИП|ЧП|ГУП|JSC|LLC|OOO|AO)\s+{_NAME}(?:\s+{_NAME}){{0,2}}")
_FORM_LAST = re.compile(
    rf"(?:\b(?!\w+(?:da|dan|ga|dagi|ning|да|дан|га|даги|нинг)\b){_NAME}\s+){{1,3}}(?:MChJ|AJ|QK|XK|ATB|JSC|LLC|Ltd|МЧЖ|АЖ)\b")
_CAPITALS = re.compile(r"\b[A-ZА-ЯЎҚҒҲ]{3,}(?:\s+[A-ZА-ЯЎҚҒҲ]{3,})+\b")
# «г. Самарканд» does not end a sentence.
_SENTENCE_END = re.compile(r"(?<!\bг)(?<!\bим)(?<!\bул)(?<!\bобл)(?<!\bsh)(?<!\bSt)[.!?…]+\s+(?=[\"«“A-ZА-ЯЎҚҒҲ0-9])|;\s")
_RANKING = re.compile(
    r"больше всего|лидир|лидер|наибольш|наименьш|меньше всего|eng ko'p|eng katta|yetakchi|етакчи|энг к[ўу]п|highest|\bled by|\bmost\b", re.I)
# In a headline, only the words that rank: «лидеры стран» and «крупнейший завод» do not.
_LEADS = re.compile(
    r"\bлидир(?:ует|уют|овал\w*|ующ\w*)|\bлидер\w* по\b|больше всего|меньше всего|\bна первом месте|"
    r"\b(?:yetakchi|етакчи)\b|\beng ko'p|\bэнг к[ўу]п|\b(?:leads?|led|tops?|topped|ranks? first) (?:in|by|the)\b", re.I)
_STATISTIC = re.compile(
    r"\d\s*%|рост|вырос|увелич|снизи|объ[её]м|производ|показател|числ[оу]|количеств|дол[яеи]\b|душу|экспорт|импорт|услуг|зарплат|доход|"
    r"o's(?:ish|di)|hajm|ishlab chiqar|bo'yicha|ўс(?:иш|ди)|ҳажм|ишлаб чи[қк]ар|бўйича|growth|output|production|exports?|number of|share of", re.I)

_NUCLEAR = re.compile(
    r"\bаэс\b|атомн\w+ (?:электр\w*станци|станци)\w*|atom elektr\s?stan[st]\w*|атом электр\s?станция\w*|\baes\b|nuclear(?: power)?[- ](?:power )?(?:plant|station)", re.I)
_OUR_PLANT = re.compile(r"узбекистан|узбекск|узатом|атомсаноат|o'zbekiston|o'zatom|ўзбекистон|ўзатом|uzbek|uzatom|atomsanoat", re.I)
_ABROAD = r"казахстан|турц|росси|беларус|белорус|иран|кита|индии|бангладеш|венгри|египт|кыргыз|франци|япони"
_FOREIGN_PLANT = re.compile(
    rf"(?:аэс|станци\w*) (?:в |на территории )?(?:{_ABROAD})|(?:казахстанск|турецк|российск|белорусск|иранск|китайск|венгерск|французск|японск)\w+ (?:аэс|атомн)|"
    r"аккую|akkuyu|\bпакш|\bpaks\b|руппур|rooppur|дабаа|dabaa|балхаш|улькен|"
    r"(?:kazakhstan|turkey|turkiye|russia|belarus|iran|china|hungary|egypt|kyrgyzstan)(?:'s)? (?:\w+ )?nuclear|nuclear(?: power)? (?:plants?|stations?) in (?!uzbek|jizzax|jizzakh)(?-i:[A-Z])", re.I)


def _words(pattern: str, flags: int = re.I, ending: str = "") -> re.Pattern[str]:
    return re.compile(rf"(?<![\w'])(?:{pattern}){ending}(?![\w'])", flags)


# «Fergana's», and a Russian case ending in Latin letters: «Urgench'a».
_ENDING = r"(?:'(?:s|a|e|u|om))?"


_VALLEY_RE = _words(_VALLEY)
_TASHKENT_REGION_RE = _words(_TASHKENT_REGION)
_CAPITAL_RE = re.compile(r"(?:ташкент|тошкент|toshkent|tashkent)\w*", re.I)
_NOT_PLACES_RE = _words(_NOT_PLACES)
_SYRDARYA_RE = _words(_SYRDARYA)
_ZARAFSHAN_RE = _words(_ZARAFSHAN)
_WATER_RE = re.compile(_WATER, re.I)
_PLACE_RES = {code: _words(pattern, ending=_ENDING) for code, pattern in _PLACES.items()}
_CAPITALISED_RES = {code: _words(pattern, 0, _ENDING) for code, pattern in _CAPITALISED.items()}
_ENTERPRISE_RES = {code: _words(pattern, ending="(?:'?s)?") for code, pattern in _ENTERPRISES.items()}


def _unquote(match: re.Match[str]) -> str:
    """Drop a quoted name; keep a quoted statement and the one quoted place."""
    inner = match.group(0)[1:-1]
    if len(inner.split()) > _QUOTED_SPEECH_WORDS or _NEW_TASHKENT.fullmatch(inner):
        return f" {inner} "
    return " · "


def _places(text: str) -> tuple[set[str], int]:
    """The regions ``text`` names, and how many regions it speaks of in all."""
    text = _QUOTED.sub(_unquote, text)
    text = _FORM_LAST.sub(" · ", _FORM_FIRST.sub(" · ", text))
    if sum(c.islower() for c in text) > sum(c.isupper() for c in text):
        text = _CAPITALS.sub(" · ", text)
    water = bool(_WATER_RE.search(text))
    text = _NOT_PLACES_RE.sub(" · ", _LEFT_OUT.sub(" · ", text))
    text, valleys = _VALLEY_RE.subn(" · ", text)
    found = _named(text, water=water)
    return found, len(found) + (_VALLEY_REGIONS if valleys else 0)


def _named(text: str, *, water: bool) -> set[str]:
    """The regions whose own names, or whose towns, stand in ``text``."""
    found: set[str] = set()
    if _TASHKENT_REGION_RE.search(text):
        found.add("tr")
        # Only the capital's name goes: «Ташкентской и Самаркандской областях» names two.
        text = _TASHKENT_REGION_RE.sub(lambda m: _CAPITAL_RE.sub(" ", m.group(0)), text)
    found |= {code for code, rx in _PLACE_RES.items() if rx.search(text)}
    found |= {code for code, rx in _CAPITALISED_RES.items() if rx.search(text)}
    if not water:
        found |= {code for code, rx in (("si", _SYRDARYA_RE), ("na", _ZARAFSHAN_RE)) if rx.search(text)}
    return found


def _enterprises(text: str) -> set[str]:
    return {code for code, rx in _ENTERPRISE_RES.items() if rx.search(text)}


def _our_nuclear_plant(text: str) -> bool:
    """Whether ``text`` speaks of the plant Uzbekistan builds, not of one abroad."""
    return bool(_NUCLEAR.search(text) and _OUR_PLANT.search(text)) and not _FOREIGN_PLANT.search(text)


def _compares_with_country(sentence: str) -> bool:
    """Whether each region's figure stands beside the country's in the same unit."""
    country: set[str] = set()
    regional: list[set[str]] = []
    for clause in _CLAUSE.split(sentence):
        units = {unit.lower() for unit in _FIGURE.findall(clause)}
        if _places(clause)[0]:
            regional.append(units)
        elif _COUNTRY.search(clause):
            country |= units
    return bool(regional) and all(units & country for units in regional)


def known_codes(value: Any) -> list[str] | None:
    """Region codes somebody else decided, in :data:`REGIONS` order.

    ``[]`` is an answer, «the whole country». ``None`` is the absence of one, and so is a
    list in which nothing is a region we know.
    """
    if isinstance(value, str):
        value = [value]
    if not isinstance(value, (list, tuple)):
        return None
    named = {str(code).strip().lower() for code in value}
    found = [code for code in REGIONS if code in named]
    return found if found or not value else None


def regions_for(item: dict[str, Any]) -> list[str]:
    """The regions a news item is about, in :data:`REGIONS` order; usually one or none."""
    title = str(item.get("title") or "").translate(_SPELLING)
    if _LEADS.search(title) and _STATISTIC.search(title):
        return []
    found, mentioned = _places(title)
    enterprises = _enterprises(title)
    found |= enterprises
    if not mentioned and not enterprises:
        summary = next((str(item[key]) for key in ("summary_ru", "summary_en", "summary_uz") if item.get(key)), "")
        first = _SENTENCE_END.split(summary.translate(_SPELLING).strip(), maxsplit=1)[0]
        if not _RANKING.search(first) and not _compares_with_country(first):
            found, mentioned = _places(first)
        if not mentioned and _our_nuclear_plant(f"{title}. {first}"):
            found = {"ji"}
    if max(mentioned, len(found)) > _MAX_REGIONS:
        return []
    return [code for code in REGIONS if code in found]


def regions_named(item: dict[str, Any]) -> set[str]:
    """Every region the story's text gives any ground for, wherever it stands in it.

    Wider than :func:`regions_for` on purpose: it does not say what a story is about, only
    whether the classifier's answer can be recognised in the words the story uses.
    """
    text = " . ".join(str(item.get(key) or "") for key in ("title", "summary_ru", "summary_en", "summary_uz", "snippet"))
    text = text.translate(_SPELLING)
    return (_named(text, water=False) | _enterprises(text)
            | ({"ji"} if _NUCLEAR.search(text) and _OUR_PLANT.search(text) else set()))
