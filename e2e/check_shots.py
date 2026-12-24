"""Second line against blank screens: checks the robot run's screenshots (App Pipeline/PLAYBOOK-qa.md).

    python3 check_shots.py <folder with the .png screenshots>

Spokeshelf's screens are mostly text (a book with no cover gets a drawn placeholder), so what is measured is ink: the share of pixels that differ clearly from the
screen's own background colour. A screen that drew nothing (white, black or the splash colour) has almost none;
every real Spokeshelf screen has text. Prints every value; fails when an expected screenshot is missing
or a screen is below the floor.
Also: on screens with no book loaded, the strip just above the tab bar must be plain background. iOS 26 drew an empty
glass mini-player pill there (fixed in src/app/(tabs)/_layout.tsx); those shots measured 0.80, a clean strip 0.00.
"""
import sys
from collections import Counter
from pathlib import Path

from PIL import Image

# A blank or splash-only screen is below 0.005; the sparsest real screen (one book row, no cover) measured 0.020.
FLOOR = 0.01
NO_BOOK_LOADED = ['01-empty-library', '02-library-with-book', '10-after-delete']
STRIP_MAX = 0.05
EXPECTED = ['01-empty-library', '02-library-with-book', '03-book', '04-playing', '05-sleep-timer-set',
            '06-stopped-by-timer', '07-place-after-restart', '08-settings', '09-pro-locked', '10-after-delete',
            '11-rating-when-paused', '12-story-playing', '13-library-with-story', '14-files-window',
            '15-imported-book', '16-imported-book-playing']


def ink(path):
    im = Image.open(path).convert('RGB')
    im.thumbnail((300, 650))
    px = list(im.getdata())
    bg = Counter(px).most_common(1)[0][0]
    far = sum(1 for p in px if abs(p[0] - bg[0]) + abs(p[1] - bg[1]) + abs(p[2] - bg[2]) > 60)
    return far / len(px)


def strip_above_tabs(path):
    """Share of the strip just above the tab bar that is not the screen's background colour."""
    im = Image.open(path).convert('RGB')
    w, h = im.size
    bg = Counter(im.resize((100, 200)).getdata()).most_common(1)[0][0]
    px = list(im.crop((int(w * .1), int(h * .862), int(w * .9), int(h * .897))).resize((200, 40)).getdata())
    return sum(1 for p in px if sum(abs(a - b) for a, b in zip(p, bg)) > 12) / len(px)


def main():
    folder = Path(sys.argv[1])
    found = {p.stem: p for p in folder.rglob('*.png') if 'driver-died' not in str(p)}  # a robot-driver retry's first try is not this run's screen
    bad = []
    for name in EXPECTED:
        if name not in found:
            print(f'{name:26} MISSING')
            bad.append(f'{name}: no screenshot')
            continue
        share = ink(found[name])
        verdict = 'ok' if share >= FLOOR else f'BELOW {FLOOR:.2f}'
        print(f'{name:26} {share:.3f} {verdict}')
        if share < FLOOR:
            bad.append(f'{name}: ink {share:.3f}, needs {FLOOR:.2f} (blank screen?)')
        if name in NO_BOOK_LOADED:
            strip = strip_above_tabs(found[name])
            print(f'{"":26} strip above the tabs {strip:.3f} {"ok" if strip <= STRIP_MAX else "EMPTY MINI-PLAYER PILL"}')
            if strip > STRIP_MAX:
                bad.append(f'{name}: an empty mini-player pill above the tabs ({strip:.3f})')
    if bad:
        print('FAILED: ' + '; '.join(bad))
        sys.exit(1)
    print('Every expected screen was drawn.')


if __name__ == '__main__':
    main()
