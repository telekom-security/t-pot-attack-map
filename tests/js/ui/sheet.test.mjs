// node --test — the phone bottom sheet: its three heights and where a drag snaps to.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SHEET_TABS, sheetHeights, snapHeight } from '../../../static/ui/sheet.mjs';

test('the sheet peeks at 96 px, opens to half the screen and fills it below the header', () => {
  assert.deepEqual(sheetHeights(844, 112), { peek: 96, half: 422, full: 732 });
  assert.deepEqual(sheetHeights(667, 112), { peek: 96, half: 334, full: 555 });
  assert.deepEqual(SHEET_TABS, ['live', 'countries', 'sources', 'more']);
});

test('the heights never cross on a short screen and never go below the peek', () => {
  const { peek, half, full } = sheetHeights(150, 112);
  assert.ok(peek <= half && half <= full, `${peek} ${half} ${full}`);
  assert.equal(peek, 96);
  assert.deepEqual(sheetHeights(NaN, NaN), sheetHeights(0, 0));
});

test('a drag snaps to the nearest height, a tie to the larger one', () => {
  const hs = { peek: 96, half: 422, full: 732 };
  assert.equal(snapHeight(0, hs), 'peek');
  assert.equal(snapHeight(200, hs), 'peek');
  assert.equal(snapHeight(259, hs), 'half');   // exactly between 96 and 422
  assert.equal(snapHeight(500, hs), 'half');
  assert.equal(snapHeight(577, hs), 'full');   // exactly between 422 and 732
  assert.equal(snapHeight(2000, hs), 'full');
  assert.equal(snapHeight(NaN, hs), 'peek');
});
