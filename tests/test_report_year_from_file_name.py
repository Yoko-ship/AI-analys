"""An IFRS report the listing gives no year reads it from its file name (error 72).

Five of SQB's IFRS reports were listed as «Годовой · · МСФО»: openinfo states
no year for them, but the uploaded files do. An annual covers a year before
the one it was published in, which settles «…_2021_audited_ENG2022…».
"""
from catalogue.periods import year_from_file_name


def test_the_year_in_the_file_name_is_read():
    assert year_from_file_name('https://openinfo.uz/media/msfo/SQB_IFRS_2023_Rus.pdf', '2024-09-10T09:31:23', 'annual') == 2023
    assert year_from_file_name('https://openinfo.uz/media/msfo/2019_Audit_report_IFRS_RUS_with_sign.pdf', '2021-04-29', 'annual') == 2019
    assert year_from_file_name('https://openinfo.uz/media/msfo/%D0%B0%D1%83%D0%B4%D0%B8%D1%82_2018.pdf', '2020-06-29', 'annual') == 2018


def test_an_annual_is_never_for_the_year_it_was_published_in():
    assert year_from_file_name('https://openinfo.uz/media/msfo/SQB_FS_2021_audited_ENG2022_1.pdf', '2022-05-19', 'annual') == 2021


def test_no_year_or_two_candidates_leave_it_unknown():
    assert year_from_file_name('https://openinfo.uz/media/msfo/e873c921-48bf-4fa3-8865-1f24d35f0d37.pdf', '2025-09-15', 'annual') is None
    assert year_from_file_name('https://openinfo.uz/media/msfo/report_2019_2020.pdf', '2021-06-10', 'annual') is None
    assert year_from_file_name(None, '2021-06-10', 'annual') is None
