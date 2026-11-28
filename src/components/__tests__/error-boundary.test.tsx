// The checklist rule sweep of 2026-11-25 (APP-CHECKLIST 43dc): a screen that throws while drawing shows a plain
// "couldn't show this screen" with Try again, instead of a blank app, and the root layout hands it to Expo Router.
import { readFileSync } from 'fs';
import { join } from 'path';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { ErrorBoundary } from '../error-boundary';

test('the screen says what it knows and Try again draws it afresh', async () => {
  const retry = jest.fn(async () => undefined);
  await render(<ErrorBoundary error={new Error('undefined is not an object')} retry={retry} />);
  expect(screen.getByText(/couldn't show this screen/)).toBeTruthy();
  expect(screen.queryByText(/undefined is not an object/)).toBeNull(); // no programmer's message on screen
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(retry).toHaveBeenCalledTimes(1);
}, 20_000); // the first render of a suite can pass 5 s on a busy PC (a flaky failure on 2026-11-28)

test('the root layout exports it, so Expo Router uses it for every screen', () => {
  const layout = readFileSync(join(__dirname, '../../app/_layout.tsx'), 'utf8');
  expect(layout).toMatch(/export \{ ErrorBoundary \} from '@\/components\/error-boundary'/);
});
