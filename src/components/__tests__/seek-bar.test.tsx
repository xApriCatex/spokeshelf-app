// The progress bar measured against where it should land (APP-CHECKLIST 43aq): tapped at several fractions of its
// width, each lands on exactly that fraction of the song; dragged forward and back, returning to a spot shows exactly
// what it showed there before; past either end it stops at 0:00 or the song's end.
import { fireEvent, render, screen } from '@testing-library/react-native';

import { SeekBar } from '../seek-bar';

const WIDTH = 300;
const DURATION = 200; // 3:20
// As on a real phone: pageX is from the screen's edge (the bar starts 16 points in); locationX is from whatever view is
// under the finger, so once a drag leaves the bar it is measured from some other view (here 12 points into it).
const LEFT = 16;
const at = (x: number) => ({ nativeEvent: { pageX: LEFT + x, locationX: x >= 0 && x <= WIDTH ? x : 12 } });

async function setup() {
  const onSeek = jest.fn();
  await render(<SeekBar time={0} duration={DURATION} onSeek={onSeek} />);
  const bar = screen.getByLabelText('Position in chapter');
  await fireEvent(bar, 'layout', { nativeEvent: { layout: { width: WIDTH, height: 32, x: 0, y: 0 } } });
  const shown = () => screen.getByLabelText('Position in chapter').props.accessibilityValue.text as string;
  return { onSeek, bar, shown };
}

test('a tap at a tenth, a quarter, half and nine tenths lands on exactly that part of the song', async () => {
  const { onSeek, bar } = await setup();
  for (const f of [0.1, 0.25, 0.5, 0.9]) {
    await fireEvent(bar, 'responderGrant', at(f * WIDTH));
    await fireEvent(bar, 'responderRelease', at(f * WIDTH));
  }
  expect(onSeek.mock.calls.map(c => c[0])).toEqual([20, 50, 100, 180]);
});

test('dragged forward and back, each spot shows what it showed before, and the release seeks to it', async () => {
  const { onSeek, bar, shown } = await setup();
  await fireEvent(bar, 'responderGrant', at(75));
  const quarter = shown();
  expect(quarter).toBe('0:50 of 3:20');
  await fireEvent(bar, 'responderMove', at(150));
  const half = shown();
  expect(half).toBe('1:40 of 3:20');
  await fireEvent(bar, 'responderMove', at(270));
  expect(shown()).toBe('3:00 of 3:20');
  await fireEvent(bar, 'responderMove', at(150)); // back
  expect(shown()).toBe(half);
  await fireEvent(bar, 'responderMove', at(75));
  expect(shown()).toBe(quarter);
  await fireEvent(bar, 'responderMove', at(270)); // and forward again
  expect(shown()).toBe('3:00 of 3:20');
  await fireEvent(bar, 'responderRelease', at(75));
  expect(onSeek).toHaveBeenCalledTimes(1);
  expect(onSeek).toHaveBeenLastCalledWith(50);
  expect(shown()).toBe('0:00 of 3:20'); // after the release it follows the player again
});

test('dragged past either end it stops at the start or the end, never beyond', async () => {
  // a drag that leaves the bar used to land wherever locationX said under the finger (Replay robot run 11)
  const { onSeek, bar, shown } = await setup();
  await fireEvent(bar, 'responderGrant', at(30));
  await fireEvent(bar, 'responderMove', at(-40));
  expect(shown()).toBe('0:00 of 3:20');
  await fireEvent(bar, 'responderMove', at(WIDTH + 90));
  expect(shown()).toBe('3:20 of 3:20');
  await fireEvent(bar, 'responderRelease', at(WIDTH + 90));
  expect(onSeek).toHaveBeenLastCalledWith(DURATION);
});

test('the page is told the bar is held from the first touch until the finger lifts or the drag is taken away', async () => {
  // a scrolling page took a sideways drag over and left the bar where the finger landed (Replay robot run 12)
  const onHold = jest.fn();
  await render(<SeekBar time={0} duration={DURATION} onSeek={jest.fn()} onHold={onHold} />);
  const bar = screen.getByLabelText('Position in chapter');
  await fireEvent(bar, 'layout', { nativeEvent: { layout: { width: WIDTH, height: 32, x: 0, y: 0 } } });
  await fireEvent(bar, 'responderGrant', at(30));
  expect(onHold.mock.calls).toEqual([[true]]);
  await fireEvent(bar, 'responderMove', at(200));
  await fireEvent(bar, 'responderRelease', at(200));
  expect(onHold.mock.calls).toEqual([[true], [false]]);
  await fireEvent(bar, 'responderGrant', at(30));
  await fireEvent(bar, 'responderTerminate', at(30));
  expect(onHold.mock.calls).toEqual([[true], [false], [true], [false]]);
});
