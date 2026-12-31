<img src="assets/LuxFolio icon.png" alt="" width="96">

# LuxFolio Viewer

**Interactive Publications & Flipbooks**

Read any PDF as a magazine or a book, with pages that really turn. It works offline, as a single HTML file or as an app installed from a web address, and your PDFs never leave your computer.

![LuxFolio Viewer with a sample magazine open](assets/screenshot.png)

## Use it

The easiest way is [the LuxFolio website](https://scottmasterton.github.io/LuxFolio-Viewer/): open it there, and install it as an app if you like. Or use the single file:

1. Download [`dist/LuxFolio Viewer.html`](dist/LuxFolio%20Viewer.html).
2. Move it out of Downloads, into a folder of its own, and open it from there in Chrome or Edge.
3. Drop a PDF on it.

For what the app adds, see [The web version](#the-web-version).

## What it does

- Magazine style with soft covers, or Book style as a hardback with a choice of cover colours and backgrounds, remembered for each PDF
- Click a photo to fill the screen with it
- Two pages side by side, or one at a time when a tablet is turned upright, remembered for each PDF
- A ✕ to close the PDF, and the LuxFolio logo to go back to the opening screen
- Glossy or matte paper, with a shaded spine
- Table of contents, page thumbnails and search
- Zoom up to 400% that stays sharp, with a pinch on a touch screen
- Auto-play and page-turn sound
- Pictures that slide into place, and pictures you can swap for a video, a slideshow or a 360° panorama
- Recent magazines and favourites, reopened at the page you left
- Star ratings from one to five, with the Library filtered or sorted by rating
- Lists and notes shared between computers through one file in OneDrive, with automatic backups
- A library of everything in up to three PDF folders, by subfolder, with search by name or for words inside the PDFs
- Shows which folder each PDF is in, and finds duplicates
- PDFs saved as two-page spreads can be shown as single pages
- Page bookmarks and notes with a picture of each page, for this PDF or all of them, kept in the browser or in a file you can back up
- Light and dark themes
- An opening screen whose buttons, tabs and search stay in reach while the covers scroll, with an arrow back to the top
- A built-in guide, shown over whatever you are reading. Settings can point the Guide button at another PDF
- Private reading, which remembers nothing about the PDFs you open
- Saves a shareable copy: one HTML file with the PDF built in, for PDFs up to 350 MB including anything added to them

| Key | Does |
| --- | --- |
| ← → | Turn pages |
| Home / End | Front and back cover |
| C, T, S | Contents, thumbnails, search |
| Z, + − | Zoom, and zoom by steps |
| D | One page, two pages or automatic |
| V | Add to or remove from favourites |
| 1–5, 0 | Give a rating of one to five stars, or clear it |
| B, N | Bookmark this page, list bookmarks and notes |
| P | Auto-play |
| E, R | Edit the animations, play them again |
| M, G | Magazine or book, glossy or matte |
| F | Full screen |
| L | Light or dark |
| H | Show the guide, and go back |
| O | Open another PDF |

## Privacy

Nothing is sent anywhere. Recent magazines, favourites, ratings, bookmarks and notes, reading positions, animations, videos and preferences are kept in your own browser, and **Settings > Clear saved details** removes them. Searches are never saved.

A shareable copy contains the PDF, its animations and any videos or slideshow pictures you added. It contains no history, no favourites, no ratings, no notes and no location on your computer. It does carry the title shown at the top of LuxFolio, which is the PDF's file name if the PDF has no title of its own. Where and when panoramas and slideshow pictures were taken is left out of the copy. Details stored inside the PDF itself, such as an author name, and inside added videos, such as the location some cameras and drones record, are still there.

### Keeping your lists and notes safe

In **Settings > Folders**:

- **Keep my lists and notes safe**: choose the folder that has `LuxFolio Viewer.html` in it, or any folder you like for the web version. Put it in OneDrive to share your lists and notes between computers. LuxFolio writes `LuxFolio notes.txt` there, holding your favourites, recents, ratings, bookmarks, notes and animations. Your PDF folders and hidden folders are kept by each computer for itself. Videos and slideshow pictures you add are copied to a `LuxFolio media` folder beside it; your originals are not touched. If the browser is cleared, they come back when LuxFolio is next opened; choose the folder again to carry on saving to the file.
- **Your PDF folders**: choose the main folder you keep PDFs in, and add up to two more if you like, such as OneDrive or Google Drive folders on the PC. LuxFolio only reads them. PDFs are found again wherever they are moved inside them, and the Library tab shows them all. Click the arrow beside a folder to collapse or expand it. **Inside PDFs** searches their words: LuxFolio first reads each PDF once and keeps its text in this browser, never in the notes file or a shareable copy. Right-click a folder to hide it; hidden folders are listed in Settings.

LuxFolio reads `LuxFolio notes.txt` by running it, which is how a page opened from your own disk can read a file beside it without asking every time. So keep `LuxFolio Viewer.html` in a folder of your own, not in Downloads or a folder other people can put files in. In Downloads itself, LuxFolio does not read the file that way. The file lists names, covers and notes in a form anyone using the computer can read, and `.gitignore` keeps it and the `LuxFolio media` folder out of this project. **Clear saved details** removes what you clear from the file and the media folder as well.

## The browser asks for permission

Chrome and Edge ask to use your folders again each time the whole browser has been closed. They cannot remember the answer for a page opened from your own disk, even if you choose **Allow on every visit**. Closing only LuxFolio, and leaving the browser open, avoids it.

The web version does not have this problem: choose **Allow on every visit** when it asks, and it stops asking. Tried in Edge on Windows.

## The web version

`docs` holds the website, and in `docs/app` the same viewer for a web address. It can be installed as an app from Chrome or Edge, and opens without internet after the first visit. It only ever downloads LuxFolio itself: PDFs, notes and lists stay on the computer, as with the single file. The website that hosts it can see that a page was visited, as any website can.

A browser keeps separate details for each address, so the web version starts empty. Choose the same LuxFolio folder and PDF folders in **Settings** and your lists and notes come back.

To put it online with GitHub Pages, open the project's **Settings > Pages**, choose **Deploy from a branch**, then `main` and `/docs`.

## Change it

Edit the files in `src`, then run `python build.py`, or double-click `build.bat` on Windows. That rebuilds the single file in `dist`. Then run `node tests/run.mjs`, which tries the finished file in Chrome or Edge with a temporary profile. It needs Node 22 or newer.

| Where | What |
| --- | --- |
| `src/app.html` | The page: opening screen, toolbar, Settings |
| `src/style.css` | Colours and layout |
| `src/app.js` | How it all works |
| `src/guide.html`, `src/guide.pdf` | The built-in guide. After changing the HTML, print it to `guide.pdf` from Chrome or Edge with background graphics on |
| `vendor/` | PDF.js, its picture decoders and StPageFlip, as published. The build turns PDF.js into ordinary scripts, since a page opened from disk cannot start module workers, and changes two small functions in its worker (see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)) |
| `src/web/` | What the web version adds: installing it, and opening without internet |
| `src/web/site/` | The website: its page, pictures and lettering |
| `dist/`, `docs/` | The finished viewer, and the website with the web version. Don't edit these by hand |
| `tests/` | Tests of the finished viewer |
| `VERSION` | The number shown at the bottom of Settings |

LuxFolio uses PDF.js 6.5.438. Keep `disableWorkerRendering: true` in `src/app.js`: LuxFolio finds the pictures on a page by watching it being drawn, which only works when pages are drawn on the page itself.

## Licence

LuxFolio Viewer is free, under the [MIT licence](LICENSE): use it, copy it, change it and pass it on, as long as the copyright notice stays with it. It comes with no warranty. The libraries it uses have their own licences, listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
