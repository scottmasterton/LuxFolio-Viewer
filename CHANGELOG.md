# Changelog

## 1.23.0 – 31 December 2026

- LuxFolio can now also be put on a web address, installed from there as an app, and opened with no internet. PDFs still stay on the computer. The single file works as before
- The web version stops asking for permission to use your folders once you choose **Allow on every visit**, which a file opened from disk cannot do
- On a touch screen, pinch with two fingers to zoom towards that spot, and move the page as you do. Pinch right in to go back to the whole page
- Settings is much shorter: Recent list, Folders, Guide and Privacy are folded away until you click them, one open at a time. Folders opens by itself when it needs you
- **L** switches between light and dark on the opening screen too, not only while reading
- A note written after others were deleted on a computer whose clock is ahead is no longer mistaken for one of the deleted ones
- **Where is this PDF?** finds a PDF added to your folders since LuxFolio last looked through them
- Choosing Cancel when asked whether a PDF is a newer version opens it at its start, not at the page you wanted in the old one
- The guide has a new page about the app, the single file and private reading
- `python build.py` makes the web version in `docs`, which GitHub Pages can serve

## 1.22.1 – 31 December 2026

- **Choose PDF** now comes straight after the logo, with Magazine and Book to its right, and **Private reading** is at the right-hand end of the row
- Hold the mouse over **Private reading** to see what it does
- The opening screen no longer has a strip along the top with a second, smaller logo. The light and dark button is now beside **Private reading**
- On a wide screen, the tabs and search sit in the same row as the logo, so covers start higher up
- The logo, buttons, tabs and search now stay at the top of the opening screen, above the dotted line, and only the covers scroll. Once you are well down the list, an arrow at the bottom right goes back to the top

## 1.22.0 – 31 December 2026

Where every PDF is, a review of notes, and a faster LuxFolio.

- Hold the mouse over a cover to see which folder its PDF is in. The new folder button on each cover, and **Where is this PDF?** in Settings, list every copy with its size and date. Tell LuxFolio once where a PDF folder is in Windows, and it gives the full location to paste into File Explorer
- **Duplicates** in the Library lists PDFs you have more than once, and versions with the same name but different sizes, and can check that copies are identical. LuxFolio never deletes anything
- Notes: words written here are no longer lost when another computer's clock is ahead; a bookmark removed while the file is being saved stays removed; joining the notes of two versions of a PDF keeps the words of both; words typed into a note that was deleted elsewhere are kept
- Notes: a PDF that has been saved again offers to bring its notes across, and **All notes** says when there are notes in PDFs that are not on this computer
- A different PDF that happens to have the same name no longer takes over the notes, rating and page of a missing one without asking
- Faster: covers in the lists load as they come into view, pages far from the one you are reading give back their memory, several folders are looked through at once, and the Guide loads later. The LuxFolio file holds smaller covers and is written less often, so OneDrive has much less to send
- Two computers no longer rewrite the LuxFolio file in turn because they drew the same cover slightly differently
- A PDF that cannot be read, and a browser with no room left for animations, now say so
- A folder that cannot be read for a moment no longer makes its PDFs look deleted
- LuxFolio Viewer is now under the MIT licence

## 1.21.4 – 30 December 2026

Fixes from a pre-release audit.

- With LuxFolio open in two windows, a note, rating or page layout saved in one no longer wipes those saved in the other, and an open note that was not changed no longer puts old words back
- If the LuxFolio file goes back to an older copy, notes missing from it are put back. The file now records which notes were deleted, by a number and not by name. Update every computer that shares the file: an older LuxFolio drops that record, so a note deleted there can come back
- A PDF too big for a shareable copy (over 350 MB with its videos and pictures) is refused, instead of saving a copy with nothing in it
- Folder names and hidden folders are no longer written to the LuxFolio file, and are taken out of the file and its backups
- A notes file in the Downloads folder is no longer run when LuxFolio is opened from there
- Added tests: `node tests/run.mjs`

## 1.21.3 – 30 December 2026

Tidy-ups from a third code review.

- Clearing only "Viewer preferences" no longer needs the LuxFolio file, or deletes its backups, unless a default animation is set (the only preference still kept in the file)
- Hiding a folder or renaming a Library folder no longer saves to the shared file, as both now belong to each computer
- Photos shown full screen use the same full-screen handling as the rest of LuxFolio
- The clear window mentions ratings; THIRD-PARTY-NOTICES describes the two small changes made to PDF.js's worker

## 1.21.2 – 30 December 2026

Fixes from a second code review.

- Clearing "Animations, videos and slideshows" no longer wipes every star rating, here and, through the shared file, on every computer
- Two computers with different Library folders no longer rewrite the shared file back and forth: a PDF's place in the folders comes from the computer that used it last. Hidden folders are now kept by each computer, like the folders themselves
- A computer that knows nothing yet about its own PDFs (a new computer, or a cleared browser) shows all recents and favourites from the file until its PDF folder is chosen
- Upright phone and camera photos in shareable slideshows stay upright when their location and other details are removed
- A PDF saved again under a new size or name keeps its star rating
- "All notes (n)" counts only the notes this computer shows, and a note added to a PDF opened outside the Library always stays listed on that computer
- When OneDrive's second copy of the file is newer, its ratings win; the message names the right file; backups are only deleted once the file has been cleared
- Colour management for print PDFs: CMYK and colour-profiled pictures, as Affinity exports, are now shown with proper colour conversion (PDF.js's qcms module and its CMYK profile, built in)
- Loading a JSON file that is not LuxFolio settings is refused, instead of quietly resetting that PDF's animations
- Quicker: coming back to LuxFolio only reads the file if it has changed; several star clicks are saved together; typing the folder description no longer redraws the folder lists
- The Exit full screen button's lettering is shown as intended
- README tidied

## 1.21.1 – 30 December 2026

- The number on the Favourites tab now counts only the favourites this computer shows (all of them when "Also show those from my other computers" is ticked). Clear saved details still shows the full count, because it clears them all

## 1.21.0 – 30 December 2026

- Recent and Favourites on each computer only show the PDFs that computer has: those in its Library, or opened on it. A PDF in the Library on two computers shows on both, with its place, heart and stars. The rest are still kept in the LuxFolio file, just not shown
- New tick box in Settings, "Also show those from my other computers", to see everything
- "All notes" follows the same rule
- LuxFolio now remembers the last 200 recent PDFs instead of 60, so three computers sharing one list don't push each other's off it
- Clear history also forgets which PDFs were opened on this computer

## 1.20.0 – 30 December 2026

- Coming back to LuxFolio reads the LuxFolio file again, so notes, hearts and stars added on another computer appear in a PDF that is already open
- If OneDrive or Google Drive makes a second copy of the file (such as "LuxFolio notes-DESKTOP.txt") because two computers saved at once, LuxFolio adds its changes and moves it into the backups folder
- Backups: before saving, the file as it was is kept in a "LuxFolio backups" folder beside it, at most one copy every six hours, keeping the newest 14. Clearing saved details, or turning off remembering history, deletes them
- The guide has a new page, "More than one computer", and covers full screen; its tips match the current buttons

## 1.19.3 – 30 December 2026

- Settings can describe where your LuxFolio file is kept, in your own words, such as "OneDrive › Luxfolio". The browser only ever tells LuxFolio a folder's name, never where it is, so this is typed once on each computer
- Settings shows when this computer last saved to the file, and when the file was last changed on another computer, so you can see a note has arrived before switching computers
- "Change folder…" is now "Choose a different folder…"

## 1.19.2 – 30 December 2026

- Each computer now keeps its own list of Library folders. Before, the list travelled in LuxFolio notes.txt and the newest one replaced the others, so a computer with one folder could wipe out the names of three folders on another. PDFs listed from another computer are still found by searching this computer's folders
- Moving to a folder that already holds a different LuxFolio notes file no longer risks dropping ratings

## 1.19.1 – 29 December 2026

- Full screen is clearer: the full-screen button changes to an "exit" picture while it is on, and an "Exit full screen" button sits near the top of the screen, away from the bottom edge where a touch screen can miss a tap
- The two-page spread buttons only show when the open PDF has spreads, and the Size slider only where it can be used, leaving more room on the bar, especially with the screen upright

## 1.19.0 – 28 December 2026

- Star ratings, one to five, like Lightroom. Rate a PDF from the stars beside its name while reading, or under its cover in the Library and Recent. Keys 1 to 5 rate it and 0 clears it
- The Library can show only PDFs with a chosen rating, in All PDFs or any folder: that many stars or more, exactly, or fewer, or only unrated ones. Its count reads, for example, "9 of 13 PDFs"
- The Library can be sorted by rating
- Favourites are now a red heart, so they are not confused with ratings
- During private reading the stars show and can be changed, but nothing is kept
- Ratings are kept in LuxFolio notes.txt with your other lists, so they follow you to another computer, and Settings > Clear saved details can remove them all. Shareable copies carry no ratings

## 1.18.0 – 28 December 2026

- PDF.js, which reads and draws the PDFs, goes from version 3.11 (2023) to 6.5 (November 2026): three years of fixes to how PDFs are read and drawn
- See-through fades, such as a picture fading into a colour, are drawn correctly; some came out pink before
- JPEG 2000 and JBIG2 pictures, common in scanned documents, are drawn by decoders built into the file
- The pictures LuxFolio finds on each page are the same as before, so animations, videos, slideshows and panoramas you have set up stay where they were
- The viewer file is about 0.8 MB larger

## 1.17.1 – 28 December 2026

Fixes, from a review of the code:

- A PDF title with hidden line breaks could have run as code when LuxFolio next read its notes file
- Links inside PDFs only open web pages and email, never programs or files on the computer
- A settings file is checked before it is used
- Shareable copies leave out where and when panoramas and slideshow pictures were taken, whether they are JPG, PNG or WebP, and say if any could not be added
- A PDF that will not open, or needs a password, leaves the one you are reading as it was
- Full-screen photos stop looking for the next photo once closed
- A PDF that hangs while being read for searching is given up after 40 seconds, not 40 seconds a page
- Closing a PDF stops everything still being done for it
- Pages lying flat in one-page view, and pages turned past quickly, are drawn with less work
- Smaller fixes: a tiny window, the Library's Esc key, slideshow arrow labels, line endings in saved notes, and searching for unusual letters

## 1.17.0 – 28 December 2026

- A ✕ at the top right closes the PDF and goes back to the opening screen; the light and dark switch sits just to its left
- The LuxFolio logo at the top left goes back to the opening screen too
- One page at a time or two side by side: automatic shows one page when the screen is upright, such as a tablet turned on its side. Each PDF remembers its choice
- A book shown one page at a time has plain pages, without the hardback boards

## 1.16.0 – 25 December 2026

- Replace a picture with a 360° panorama: drag to look around on the page, or fill the screen with it
- Choose which way a panorama faces to begin with, and whether it turns slowly until it is touched
- Panoramas are kept like added videos, and go into shareable copies without the location stored in the photo

## 1.15.0 – 20 December 2026

- Click a photo to fill the screen with it, and use the arrow keys to go through the rest; a picture across two pages is shown whole
- Each PDF remembers its own look: magazine or book, cover colour and background. The opening screen sets how new PDFs open
- Choose how many PDFs the Recent list shows, or have it fill the screen; the last 60 are remembered
- Settings can switch photo clicks off, so that a click always turns the page

## 1.14.0 – 20 December 2026

- Book now looks like a hardback: cover boards around the pages, a hinge down the cover, and a cover that swings open with its board
- The cover colour is matched to the PDF's own cover, or choose linen, forest, burgundy, black or any colour
- Choose what lies behind the book: plain, a soft blur of the cover, or pale grey
- A closed book sits in the middle of the screen
- Shareable copies keep the hardback look; Magazine is unchanged

## 1.13.0 – 19 December 2026

- The Library looks for new and deleted PDFs when you come back to LuxFolio, and has a button to look again
- Edit animations has Done and Cancel changes buttons, and Esc closes it
- Use these for every PDF sets the starting animations for PDFs you have not edited
- Animations are kept in the LuxFolio file, and added videos and slideshow pictures in a "LuxFolio media" folder beside it, so they come back if the browser is cleared
- A PDF saved again under the same name can take on the animations from the earlier version
- The Edit animations button in Settings no longer turns unreadable while in use

## 1.12.0 – 19 December 2026

- Names and Inside PDFs are now part of the search box, on Recent, Favourites and Library
- "Clear…" beside the search box is now "Clear history…", set apart from it
- The buttons for reading go dim in the bottom bar while the lists are showing

## 1.11.0 – 19 December 2026

- The three ways to show two-page spreads are now icons in the bottom bar, beside Settings
- The cover size slider has moved to the bottom bar
- Notes return to their own side of a spread after looking at it whole and splitting it again

## 1.10.0 – 19 December 2026

- Search inside every PDF in the Library, with the matching lines shown; click one to open the PDF at that page with the words marked
- The PDFs are read once, only after you ask, and what is kept can be cleared with the Library covers

## 1.9.0 – 18 December 2026

- PDFs saved as two-page spreads can be split into single pages that turn properly, including ones with a wraparound cover
- Spreads are split by themselves when a PDF plainly has them; Settings changes it for any PDF with wide pages
- Bookmarks, notes and the page reached move to the new page numbers

## 1.8.0 – 18 December 2026

- Folders in the Library list can be collapsed and expanded, one at a time or all together

## 1.7.1 – 18 December 2026

- More space between the heading and the covers

## 1.7.0 – 18 December 2026

- Up to three PDF folders, such as one on the PC, one in OneDrive and one in Google Drive, each with a name of your choice; the same PDF in two of them is shown once
- A folder that can't be reached, such as an unplugged drive, no longer loses its covers
- Recent, Favourites and Library share one heading, and the library search box is on all three

## 1.6.0 – 18 December 2026

- Library: a third tab showing every PDF in your PDF folder, sorted into your own subfolders, with search by name, stars, and a New tag on recent additions
- Folders can be hidden from the Library, and shown again from Settings
- The opening screen always starts on Recent

## 1.5.0 – 18 December 2026

- Light theme in a neutral grey, switched with the sun or moon at the top right (L)
- Guide button at the bottom right: opens an eight-page guide, or a PDF you choose, over whatever you are reading. H opens it too, and H goes back

## 1.4.0 – 18 December 2026

- A small picture of the page beside each bookmark and note
- All notes: a second tab in the notes sidebar, listing the notes from every PDF. Clicking one opens that PDF at the page

## 1.3.0 – 18 December 2026

- Favourites and recents, with their covers and pages, are kept in `LuxFolio notes.txt` along with bookmarks and notes, so clearing the browser does not lose them
- Choose your PDF folder in Settings, and PDFs are found again wherever they are moved inside it
- Clearing history or favourites removes them from the file too

## 1.2.0 – 17 December 2026

- Private reading: a switch on the opening screen. PDFs opened while it is on are not remembered
- Bookmark a page and add a note (B), with a list of them in the sidebar (N)
- Bookmarks and notes can be kept in a file, `LuxFolio notes.txt`, so clearing the browser does not lose them
- Clear bookmarks and notes separately from everything else

## 1.1.0 – 17 December 2026

- Favourites: star a magazine on its cover or while reading (V). They sit in their own tab beside Recent, with no limit
- Clear favourites separately from viewing history
- If a file has been moved or renamed, the viewer asks you to find it and keeps your star and page
- Windows icon for desktop shortcuts

## 1.0.0 – 16 December 2026

First version under the LuxFolio name.

- Magazine style (soft covers) and Book style (stiff covers)
- Table of contents from the PDF's bookmarks, page thumbnails and search
- Zoom up to 400%, redrawn from the PDF so it stays sharp
- Auto-play and page-turn sound
- Recent magazines, and opening a PDF at the page you left
- Clear history, and shareable copies that carry no history or file names
- Picture animations, videos and slideshows
- New logo, and one tidy toolbar with a Settings menu
