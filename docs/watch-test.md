# Watch and Zepp Simulator test

Run this manual check on a real watch or in the Zepp Simulator before a release.
The Node checks use mocks. They cannot prove how the watch runtime draws text, handles system Back, or fires page lifecycle events.

## Prepare

1. Run `npm ci`.
2. Run `bash scripts/build.sh`. Use the script, not `zeus dev`, so the icon stays a PNG.
3. Install the new `.zab` from `dist/` on the watch through the Zepp app, or install its `device.zip` in the simulator.
4. If possible, test a round watch and a square watch. Test a 360-wide watch too if you have one.

Record the watch model, screen shape, language, app version and result for each step.

## Checks

### 1. Main page and visible Options button

1. Open the app.
2. Check the screen shows a saying, the **FORTUNE COOKIE** title, an **OPTIONS** button and the **NEW FORTUNE** button.
3. Tap **OPTIONS**.

Expected: the Options menu opens. The Options button does not overlap the title.

### 2. Favorites return and Back behavior

1. Tap **OPTIONS**, then **Manage favorites**.
2. Tap a saved saying.
3. Check the main page shows that saying with **SAVED**.
4. Open **OPTIONS**, then **Manage favorites**.
5. Press the **Back** button on the favorites page.
6. Repeat step 4, then use system Back or the watch back gesture.

Expected: after steps 2 and 5, the main page is shown. The Options menu is not under the favorites page. System Back also returns to the main page, not to Options.

### 3. Options menu counts

1. Save two sayings as favorites.
2. Open **OPTIONS** and check **Favorites (2)** and **Manage favorites (2)**.
3. Open **Manage favorites**, tap **EDIT**, and remove one saying.
4. Press **Back**, then open **OPTIONS** again.

Expected: both rows show **(1)**. Open **Share saying** and return with Back; the counts still show **(1)**.

### 4. Undo a removed favorite

1. Open **Manage favorites**, tap **EDIT**, and tap one saying.
2. Check the header shows **REMOVED. TAP TO UNDO.**
3. Tap that header button.
4. Check the saying returns to the list.
5. Remove it again and press **Back**, then open **OPTIONS**.

Expected: the restored saying returns in its old place. After the second removal, the menu count is lower.

### 5. Sort favorites

1. Open **OPTIONS** and tap **Sort favorites: Recent**.
2. Check it changes to **Sort favorites: A-Z**.
3. Open **Manage favorites**, then go back and switch the sort back.

Expected: Recent shows the newest favorited saying first. A-Z sorts the list by text. The menu stays open when the sort row is tapped.

### 6. Large text on all screens

1. Open **OPTIONS** and turn **Large text** on.
2. Check the Options menu, main saying, favorites list, share screen and daily widget.
3. Turn Large text off again.

Expected: text is larger on every screen. Buttons and rows do not overlap or clip. The Share hint wraps instead of clipping. The widget updates when it resumes or on the next day.

### 7. Share a short and a long saying

1. Open a short saying, then open **OPTIONS** and **Share saying**.
2. Scan the QR code with a phone camera.
3. Open a saying near 200 bytes, then open **Share saying** again.
4. Open a long saying (near 300 bytes), then open **Share saying** again.

Expected: the short saying scans correctly. The 200-byte and 300-byte sayings show the message that they are too long for a QR code, not a blank screen, a dense code or a crash.

### 8. Languages

1. Set the watch language to Simplified Chinese and open the app.
2. Set it to Spanish, French or German and check the menus and screens again.
3. Check the widget hint and share fallback text in each language.

Expected: Chinese uses the Chinese saying packs. Spanish, French and German translate the app controls, and sayings stay in English. Long labels fit their buttons on 360-wide screens.

### 9. Daily widget

1. Add the Fortune Cookie widget and check its daily saying.
2. Tap the widget.
3. Turn Large text on, then return to the widget.

Expected: tapping opens the app. Large text makes the widget saying larger without leaving its text box.

### 10. Screen shapes

1. Repeat checks 1 to 7 on a small round watch and on a square watch if available.
2. Check the top Options button and the three favorites controls.

Expected: all controls stay inside the screen and can be read.
