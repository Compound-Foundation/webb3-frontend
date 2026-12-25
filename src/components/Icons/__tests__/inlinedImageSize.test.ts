import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

const ICONS_DIRECTORY = join(__dirname, '..');

// Every page downloads the icons in its startup bundle, so an inlined image must stay small. Three
// times the largest rendered width and height is enough for a 3x screen.
const MAX_DATA_URI_BYTES = 8 * 1024;

const inlinedImages = readdirSync(ICONS_DIRECTORY)
  .filter((fileName) => fileName.endsWith('.tsx'))
  .flatMap((fileName) => {
    const source = readFileSync(join(ICONS_DIRECTORY, fileName), 'utf8');
    const dataUris = source.match(/data:[^"'`)\s]+/g) ?? [];
    return dataUris.map((dataUri, index) => ({ name: `${fileName} image ${index}`, bytes: dataUri.length }));
  });

describe('images inlined in icon components', () => {
  test('the scan finds the wallet logos', () => {
    expect(inlinedImages.length).toBeGreaterThanOrEqual(7);
  });

  test(`no image is larger than ${MAX_DATA_URI_BYTES} bytes`, () => {
    expect(inlinedImages.filter(({ bytes }) => bytes > MAX_DATA_URI_BYTES)).toEqual([]);
  });
});
