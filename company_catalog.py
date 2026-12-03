# UZSE security cards and OpenInfo filings agree on these issuer identities.
VERIFIED_SECURITY_ISSUERS = {
    ("BIOK", "UZ7025870005"): ("396", "Biokimyo"),
    ("ABKZ", "UZ7047650005"): ("78", "Andijon biokimyo zavodi"),
    # UZSE OTC register (otcmarkets/isu_elsis). OpenInfo 614 files under TGZK.
    ("OTNGK", "UZ7010190005"): ("614", "Toshneftegazqurilish"),
}

COMPANY_CATALOG = {
    # Finance & Insurance
    '"Hamkorbank" ATB': "HMKB",
    '"Hamkorbank" ATB (привилегированные)': "HMKBP",
    '"Ipak Yuli" ATIB': "IPKY",
    '"Ipoteka-bank" ATIB': "IPTB",
    '"Ipoteka-bank" ATIB (привилегированные)': "IPTBP",
    '"Agrobank" ATB': "AGBA",
    '"Agrobank" ATB (привилегированные)': "AGBAP",
    '"O\'zsanoatqurilishbank" ATB': "SQBN",
    '"O\'zsanoatqurilishbank" ATB (привилегированные)': "SQBNP",
    '"Trastbank" CHAKB': "TRSB",
    '"Trastbank" CHAKB (привилегированные)': "TRSBP",
    '"Turonbank" ATB': "TNBN",
    '"Turonbank" ATB (привилегированные)': "TNBNP",
    '"Aloqabank" ATB': "ALKB",
    '"Aloqabank" ATB (привилегированные)': "ALKBP",
    '"Garant Bank" AJ': "GRBK",
    '"Davr-bank" Xususiy aksiyadorlik tijorat banki': "DRBK",
    '"Orient finans bank" Xususiy aksiyadorlik tijorat banki': "ORFI",
    '"Orient finans bank" Xususiy aksiyadorlik tijorat banki (привилегированные)': "ORFIP",
    '"Invest Finance Bank" Aksiyadorlik jamiyati': "INFB",
    '"Mikrokreditbank" ATB': "MCBA",
    '"Mikrokreditbank" ATB (привилегированные)': "MCBAP",
    '"Universal Bank" CHAKB': "UNVB",
    '"Kafolat sug\'urta kompaniyasi" AJ': "KFSK",
    '"Biznesni rivojlantirish banki" ATB': "BRBN",
    '"Biznesni rivojlantirish banki" ATB (привилегированные)': "BRBNP",
    '"Tenge Bank" ATB': "TNGB",
    '"O\'zRTXB" AJ': "URTS",
    '"Kapital sug\'urta" AJ': "KASU",
    '"Kapital sug\'urta" AJ (привилегированные)': "KASUP",
    '"ALSKOM sug\'urta" AJ': "ALSM",
    '"ALSKOM sug\'urta" AJ (привилегированные)': "ALSMP",
    '"Temiryo\'l-sug\'urta" AJ': "TMYS",
    # Manufacturing
    '"O\'zmetkombinat" AJ': "UZMK",
    '"O\'zmetkombinat" AJ (привилегированные)': "UZMKP",
    'Акционерное общество «Кварц»': "KVTS",  # openinfo indexes it under the Cyrillic name, not "Kvarts"
    '"Qizilqumsement" AJ': "QZSM",
    '"Bekobodsement" AJ': "BECM",
    '"Bekobodsement" AJ (привилегированные)': "BECMP",
    '"UzAuto Motors" AJ': "UZMT",
    '"DORI-DARMON" AJ': "DORI",
    '"ORGRES" AJ': "ORGS",
    '"Biokimyo" AJ': "BIOK",
    '"Andijon biokimyo zavodi" AJ': "ABKZ",
    '"O\'zbekkimyomash zavodi" AJ': "UZHM",
    # Mining & Extraction
    '"Olmaliq KMK" AJ (привилегированные)': "AGMKP",
    '"Buxoroneftgazparmalash" AJ': "BNGP",
    '"Buxoroneftgazparmalash" AJ (привилегированные)': "BNGPP",
    '"O\'zbekiston neftgaz" AJ (привилегированные)': "UZNGP",
    '"O\'zbekgeofizika" AJ (привилегированные)': "UZGFP",
    '"Neft va gaz quduqlarini sinash" AJ': "NGQS",
    '"O\'zbekko\'mir" AJ': "UZIR",
    '"O\'zbekko\'mir" AJ (привилегированные)': "UZIRP",
    '"Portlatishsanoat" AJ': "PLST",
    '"Sarbon-Neftegaz" AJ': "SANE",
    # Transport
    '"O\'ztransgaz" AJ (привилегированные)': "UTGAP",
    '"Qashqadaryo texnologik transport" AJ': "QATT",
    '"O\'zbekiston pochtasi" AJ': "UPOS",
    # Telecom
    '"O\'zbektelekom" AJ': "UZTL",
    '"O\'zbektelekom" AJ (привилегированные)': "UZTLP",
    # Professional Services
    '"Boshtransloyiha" AJ': "BTRL",
    # Trade
    '"Chilonzor buyum savdo kompleksi" AJ': "CBSK",
    # Insurance (added)
    '"O\'zagrosug\'urta" AJ': "UZAS",
    '"O\'zagrosug\'urta" AJ (привилегированные)': "UZASP",
    '"Kafolat sug\'urta kompaniyasi" AJ (привилегированные)': "KFSKP",
    # Manufacturing (added)
    '"Quvasoycement" AJ': "KSCM",
    '"Quvasoycement" AJ (привилегированные)': "KSCMP",
    # Mining / oil & gas (added)
    '"Yuggazstroy" AJ': "YGSY",
    # Transport (added)
    '"O\'ztemiryolkonteyner" AJ': "UTYK",
    '"O\'zvagonta\'mir" AJ': "UVGT",
    # Construction / engineering (added)
    '"Maxsuselektrtarmoqqurilish" AJ': "METQ",
    '"O\'zqishloqelektrqurilish" AJ': "UQEQ",
    '"Tashgiprogor" AJ': "TGPG",
    '"Toshneftegazqurilish" aksiyadorlik jamiyati': "OTNGK",
    # Other
    '"JSM" AJ': "JASM",
    '"TDM" AJ (привилегированные)': "TKDMP",
    # Additional UZSE issuers (names resolved via openinfo autofill)
    '"Minora qurish ekspeditsiyasi" aksiyadorlik jamiyati': "MIQE",
    '"O\'zagrolizing" aksiyadorlik jamiyati': "UZAL",
    '"93-maxsus trest" aksiyadorlik jamiyati': "MXUS",
    '"Ohangaron don" aksiyadorlik jamiyati': "OHDN",
    '"O\'ztransgaz" aksiyadorlik jamiyati': "UTGA",
    '"Yo\'lreftrans" aksiyadorlik jamiyati': "YRFS",
    '"UzMED-lizing" aksiyadorlik jamiyati lizing kompaniyasi': "UZML",
    'O\'zbekiston Respublikasi Milliy Investitsiya jamg\'armasi aksiyadorlik jamiyati': "UZNF",
    '"Farg\'onaazot" aksiyadorlik jamiyati': "FRAZP",  # openinfo org 460; only the preferred (FRAZP) is UZSE-listed
    '"O\'zbekinvest" eksport-import sug\'urta kompaniyasi': "UZINP",  # openinfo org 835; only the preferred (UZINP) is UZSE-listed
    '“O’z-Tong Hong Kompani” O’zbekiston-Koreya QK AJ': "UTHK",  # openinfo org 80 (pinned in ORG_OVERRIDES; the screener TIN join misses it)
    '«Octobank» aksiyadorlik jamiyati': "OCBK",  # openinfo org 27 (ex Ravnaq-bank); un-delisted 2026-08-20 — uzse serves a live quote page again
    # openinfo org 538 (pinned in ORG_OVERRIDES). Not listed: no ISIN, no price —
    # a catalogue-only issuer like TNGB. The key is openinfo's name byte for byte
    # (curly quotes, a Cyrillic «Р» in «Рlus», a double space): the /reports/main/
    # search runs on it.
    '“Daromad Рlus” investisiya fondi  aksiyadorlik jamiyati': "ODMP",
}

# Sector classification for each ticker.
# Keys match COMPANY_CATALOG values (tickers).
COMPANY_SECTORS: dict[str, str] = {
    # Finance & Insurance
    "HMKB": "finance", "HMKBP": "finance",
    "IPKY": "finance",
    "IPTB": "finance", "IPTBP": "finance",
    "AGBA": "finance", "AGBAP": "finance",
    "SQBN": "finance", "SQBNP": "finance",
    "TRSB": "finance", "TRSBP": "finance",
    "TNBN": "finance", "TNBNP": "finance",
    "ALKB": "finance", "ALKBP": "finance",
    "GRBK": "finance",
    "DRBK": "finance",
    "ORFI": "finance", "ORFIP": "finance",
    "INFB": "finance",
    "MCBA": "finance", "MCBAP": "finance",
    "UNVB": "finance",
    "BRBN": "finance", "BRBNP": "finance",
    "TNGB": "finance",
    "URTS": "finance",
    "KASU": "finance", "KASUP": "finance",
    "ALSM": "finance", "ALSMP": "finance",
    "TMYS": "finance",
    # Manufacturing
    "UZMK": "manufacturing", "UZMKP": "manufacturing",
    "KVTS": "manufacturing",
    "QZSM": "manufacturing",
    "BECM": "manufacturing", "BECMP": "manufacturing",
    "UZMT": "manufacturing",
    "DORI": "manufacturing",
    "ORGS": "manufacturing",
    "BIOK": "manufacturing",
    "UZHM": "manufacturing",
    # Mining & Extraction
    "AGMKP": "mining",
    "BNGP": "mining", "BNGPP": "mining",
    "UZNGP": "mining",
    "UZGFP": "mining",
    "NGQS": "mining",
    "UZIR": "mining", "UZIRP": "mining",
    "PLST": "mining",
    "SANE": "mining",
    # Transport
    "UTGAP": "transport",
    "QATT": "transport",
    "UPOS": "transport", "UPOSP": "transport",
    # Telecom & IT
    "UZTL": "telecom", "UZTLP": "telecom",
    # Professional Services
    "BTRL": "professional",
    # Trade
    "CBSK": "trade",
    # Added companies
    "KFSK": "finance", "KFSKP": "finance",
    "UZAS": "finance", "UZASP": "finance",
    # Insurance / leasing (financial sector)
    "UZINP": "finance",  # O'zbekinvest — national export-import insurer
    "UZAL": "finance",   # O'zagrolizing — leasing
    "UZML": "finance",   # UzMED-lizing — medical-equipment leasing
    "KSCM": "manufacturing", "KSCMP": "manufacturing",
    "YGSY": "mining",
    "UTYK": "transport",
    "UVGT": "transport",
    "METQ": "other",
    "UQEQ": "other",
    "TGPG": "professional",
    "OTNGK": "construction",
    # Other
    "JASM": "other",
    "TKDMP": "other",
    # Chemicals (manufacturing)
    "FRAZP": "manufacturing",  # Farg'onaazot — nitrogen fertilizers / chemicals
    "UTHK": "manufacturing",  # O'z-Tong Hong Kompani — UZ-Korea textile JV
    "OCBK": "finance",  # Octobank — commercial bank (ex Ravnaq-bank)
    "UZNF": "funds",  # O'zbekiston Respublikasi Milliy Investitsiya jamg'armasi
    "ODMP": "funds",  # «Daromad Plus» investitsiya fondi AJ
}
