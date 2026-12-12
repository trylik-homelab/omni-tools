import { expect, test } from '@playwright/test';
import { Buffer } from 'buffer';
import path from 'path';
import { Jimp } from 'jimp';

test.describe('Create transparent PNG', () => {
  test.beforeEach(async ({ page }) => {
    // The fork defaults to Polish; these assertions use English labels.
    await page.addInitScript(() => localStorage.setItem('lang', 'en'));
    await page.goto('/image-generic/create-transparent');
  });

  test('replaces the chosen color with the background color', async ({
    page
  }) => {
    const imagePath = path.join(__dirname, 'test.png');
    const original = await Jimp.read(imagePath);
    const corner = original.getPixelColor(0, 0);
    const cornerHex = `#${(corner >>> 8).toString(16).padStart(6, '0')}`;

    await page.getByTestId('color-input').fill(cornerHex);
    await page.locator('input[type="file"]').setInputFiles(imagePath);

    const downloadPromise = page.waitForEvent('download');
    await page.getByText('Download').click();
    const chunks = [];
    for await (const chunk of await (
      await downloadPromise
    ).createReadStream()) {
      chunks.push(chunk);
    }

    const image = await Jimp.read(Buffer.concat(chunks));
    expect(image.width).toBe(original.width);
    expect(image.height).toBe(original.height);
    // Today the tool paints matches with an opaque background color (white by
    // default); it does not make them transparent, despite its name.
    expect(image.getPixelColor(0, 0)).toBe(0xffffffff);
  });
});
