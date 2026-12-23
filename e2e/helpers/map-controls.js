import {expect} from '@playwright/test';

export async function openMapFilters(page) {
  // Right after a load nothing is mounted yet. Counting then found no panel and
  // left it shut. The filters mount with it, in the table view without one.
  await page.locator('.market-filterbar').first().waitFor({state: 'attached'});
  const panel = page.locator('.heatmap-sidebar-panel');
  if (!await panel.count()) return;
  if (await panel.getAttribute('open') === null) await panel.locator(':scope > summary').click();
  await expect(panel).toHaveAttribute('open', '');
}

export async function chooseMapArea(page, value) {
  const option = page.locator(`.heatmap-size-options button[data-area="${value}"]`);
  await option.waitFor({state: 'attached'});
  await openMapFilters(page);
  await option.click();
}

export async function chooseMapTicker(page, ticker) {
  await page.locator('.heatmap-ticker-input input').fill(ticker);
  await page.locator(`.heatmap-ticker-list button[data-ticker="${ticker}"]`).click();
}
