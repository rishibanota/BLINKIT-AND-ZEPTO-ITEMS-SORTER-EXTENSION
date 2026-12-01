# Blinkit & Zepto Items Sorter

Chrome extension that shows the true price per gram, ml, or piece on Blinkit and Zepto home, search, and category pages.

Browse or search on Blinkit or Zepto. A panel opens on the right with each product's per-unit rate, pack size, bold selling price, struck-through MRP, and discount percentage. Best value sorts first.

## Install

1. Download this repo.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode**.
4. Click **Load unpacked**.
5. Select the `extension` folder.

## Features

- Works on home, search, and category pages via API interception plus card-scoped DOM parsing.
- Ignores discount badges (`₹XX OFF`, `SAVE ₹XX`, `% OFF`), ETA labels, ratings, and nutrition tags so selling prices and pack sizes stay accurate.
- Live product filter search box and unit-type filter chips (`g/kg`, `ml/L`, `pcs`) when mixed units appear.
- Sort by **Best value first**, **Lowest price**, **Biggest discount**, or **Page order**.
- Displays bold selling price alongside struck-through MRP and `% off`.

## Files

- `extension/`: the folder Chrome loads
- `extension/tests/test.html`: open in Chrome to run the parser and DOM-scraping checks

## Checks

Open `extension/tests/test.html` in Chrome. It shows `GREEN` when all 22 checks pass.
