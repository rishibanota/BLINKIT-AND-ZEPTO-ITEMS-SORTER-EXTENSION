# Blinkit & Zepto Items Sorter

Chrome extension that shows price per gram on Blinkit and Zepto search pages.

Search for an item. A panel opens on the right with each product's price per gram, per ml, or per piece. Best value sorts first.

## Install

1. Download this repo.
2. Open `chrome://extensions` in Chrome.
3. Turn on Developer mode.
4. Click **Load unpacked**.
5. Select the `extension` folder.

## Use

Open a search page on Blinkit or Zepto. The panel appears on the right.

Use **Sort** to switch between best value and page order. Click **Refresh** if the page was open before you installed the extension.

The panel reads only the products already loaded in your browser tab. It needs no login, cookies, or extra requests.

## Files

- `extension/` — the folder Chrome loads
- `extension/tests/test.html` — open in Chrome to run the parser checks

## Checks

Open `extension/tests/test.html` in Chrome. It shows `GREEN` when all checks pass.
