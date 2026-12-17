<img src="assets/LuxFolio icon.png" alt="" width="96">

# LuxFolio Viewer

**Interactive Publications & Flipbooks**

Read any PDF as a magazine or a book, with pages that really turn. It is one HTML file that works offline, with nothing to install, and your PDFs never leave your computer.

![LuxFolio Viewer with a sample magazine open](assets/screenshot.png)

## Use it

1. Download [`dist/LuxFolio Viewer.html`](dist/LuxFolio%20Viewer.html).
2. Open it in Chrome or Edge.
3. Drop a PDF on it.

## What it does

- Magazine style with soft covers, or Book style with stiff ones
- Glossy or matte paper, with a shaded spine
- Table of contents, page thumbnails and search
- Zoom up to 400% that stays sharp
- Auto-play and page-turn sound
- Pictures that slide into place, and pictures you can swap for a video or slideshow
- Recent magazines and favourites, reopened at the page you left
- Saves a shareable copy: one HTML file with the PDF built in

| Key | Does |
| --- | --- |
| ← → | Turn pages |
| Home / End | Front and back cover |
| C, T, S | Contents, thumbnails, search |
| Z | Zoom |
| V | Add to or remove from favourites |
| P | Auto-play |
| M, G | Magazine or book, glossy or matte |
| F | Full screen |
| O | Open another PDF |

## Privacy

Nothing is sent anywhere. Recent magazines, favourites, reading positions, animations, videos and preferences are kept in your own browser, and **Settings > Clear history and favourites** removes them. Searches are never saved.

A shareable copy contains the PDF, its animations and any videos or slideshow pictures you added. It contains no history, no favourites and no original file names. Details stored inside those files, such as an author name in the PDF or a location in a photo, are still there.

## Change it

Edit the files in `src`, then run `python build.py`, or double-click `build.bat` on Windows. That rebuilds the single file in `dist`.

| Where | What |
| --- | --- |
| `src/app.html` | The page: opening screen, toolbar, Settings |
| `src/style.css` | Colours and layout |
| `src/app.js` | How it all works |
| `vendor/` | PDF.js and StPageFlip, unmodified |
| `dist/` | The finished viewer. Don't edit this by hand |
| `VERSION` | The number shown at the bottom of Settings |

PDF.js 3.11.174 is affected by CVE-2024-4367. The viewer uses the published workaround, `isEvalSupported: false`, so **keep that setting** in `src/app.js` unless PDF.js is upgraded to 4.2.67 or later.

## Licence

No licence has been chosen yet for LuxFolio Viewer itself. The libraries it uses are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
