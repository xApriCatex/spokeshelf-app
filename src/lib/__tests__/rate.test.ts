import { crossesMilestone } from '../rate';

test('the rating prompt is asked only as books finished cross 1 and 5', () => {
  expect(crossesMilestone(0, 1)).toBe(true);
  expect(crossesMilestone(1, 2)).toBe(false);
  expect(crossesMilestone(4, 5)).toBe(true);
  expect(crossesMilestone(5, 6)).toBe(false);
  expect(crossesMilestone(0, 0)).toBe(false);
});
