# Artwork

The night photo and the stamp come from the supplied `UZStock_glavnaya_odin_fayl.html`.
The day photo is shown in the light theme instead of the night one.

| Asset | Subject | Size | Author and licence |
| --- | --- | --- | --- |
| `../market/registan-night.webp`, `registan-night-1440.webp`, `registan-night-3840.webp` | Registan at night, cropped and darkened | 2560 × 1615, 1440 × 908, 3840 × 2423 | Benjamin Goetzinger, Wikimedia Commons, CC BY-SA 4.0 |
| `registan-day.webp`, `registan-day-1440.webp`, `registan-day-3840.webp` | Registan by day, cropped to the night photo's frame, sky continued upwards | 2560 × 1615, 1440 × 908, 3840 × 2423 | Bernard Gagnon, Wikimedia Commons (`File:Registan_01.jpg`, a Quality image), CC0 |
| `khwarizmi-stamp.webp` | Stamp of 1983, al-Khwarizmi | 696 × 966 | USSR Post, Wikimedia Commons, public domain |

The 3840 night photo is the 2560 one with the fine detail of the original
(5177 × 3266 on Commons) added back, so its colours are the same. A retina
laptop or a wide monitor draws the photo close to 4000 pixels wide; a smaller
largest file makes it look soft.

The day files are not framed quite like the night ones. For the middle building (portal,
arcades, small domes) to stand at the same spot in both, the day photo is drawn at 98%
of the night one's size, 2.01% of the width to the right and 5.76% of the width up;
`landing.css` does that. The two photos were taken from different spots, so the side
buildings and the large dome match only roughly. A new photo needs these shares measured
again.

The night photo may be used only while the page names its author, links the licence
and says it was changed. The home page's footer does whenever that photo is on
screen; do not remove that line. The day photo needs no credit under CC0, but the
footer names it the same way.

`Manrope.ttf` is not used by this page. The Dockerfile copies it for the social
cards (`marketing/media_renderer.py`) and the video worker reads it here.
