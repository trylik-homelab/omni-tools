import { expect, test } from '@playwright/test';
import { Buffer } from 'buffer';
import { Jimp } from 'jimp';

test('image editor annotates with text and exports the edited image', async ({
  page
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  // Larger than the editor's canvas: the library shrinks smaller images on export.
  const source = await new Jimp({
    width: 2000,
    height: 1000,
    color: 0xff0000ff
  }).getBuffer('image/png');

  await page.goto('/image-generic/editor');
  await page.locator('input[type="file"]').setInputFiles({
    name: 'sample.png',
    mimeType: 'image/png',
    buffer: source
  });

  const canvas = page.locator('.FIE_canvas-container canvas').first();
  await expect(canvas).toBeVisible();
  await page.locator('.FIE_tab', { hasText: 'Annotate' }).click();
  await page.locator('.FIE_text-tool-button').click();
  // Opening the text options resizes the canvas a moment later: measure it only
  // once two readings in a row agree.
  await expect(page.locator('.FIE_text-tool-options').first()).toBeVisible();
  // The mouse only reaches what is inside the viewport.
  await canvas.evaluate((element) =>
    element.scrollIntoView({ block: 'center', behavior: 'instant' })
  );
  let previous = '';
  await expect
    .poll(
      async () => {
        const current = JSON.stringify(await canvas.boundingBox());
        const isSteady = current === previous;
        previous = current;
        return isSteady;
      },
      { intervals: [300] }
    )
    .toBe(true);
  const box = (await canvas.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x - 50, y - 30);
  await page.mouse.down();
  await page.mouse.move(x + 80, y + 40, { steps: 8 });
  await page.mouse.up();
  // Undo becomes available once the annotation exists.
  await expect(page.locator('.FIE_topbar-undo-button')).toBeEnabled();

  await page.locator('.FIE_topbar-save-button').click();
  const downloadPromise = page.waitForEvent('download');
  await page.locator('.SfxModal-Container button', { hasText: 'Save' }).click();
  const chunks = [];
  const download = await downloadPromise;
  for await (const chunk of await download.createReadStream()) {
    chunks.push(chunk);
  }

  const exported = Buffer.concat(chunks);
  await test
    .info()
    .attach('export', { body: exported, contentType: 'image/png' });
  const image = await Jimp.read(exported);
  expect([image.width, image.height]).toEqual([2000, 1000]);
  // The photo is untouched in the corner and the text annotation (blue, set in
  // the tool's config) is drawn somewhere on it.
  expect(image.getPixelColor(0, 0)).toBe(0xff0000ff);
  let bluePixels = 0;
  for (let x = 0; x < image.width; x++) {
    for (let y = 0; y < image.height; y++) {
      const pixel = image.getPixelColor(x, y);
      const red = (pixel >>> 24) & 0xff;
      const blue = (pixel >>> 8) & 0xff;
      if (blue > 200 && red < 55) bluePixels++;
    }
  }
  expect(bluePixels).toBeGreaterThan(20);
  expect(errors).toEqual([]);
});
