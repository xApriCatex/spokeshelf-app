export function confirm(title: string, message: string, _ok: string): Promise<boolean> {
  return Promise.resolve(window.confirm(`${title}\n\n${message}`));
}

export function notify(title: string, message: string) {
  window.alert(`${title}\n\n${message}`);
}

export type MenuItem = { label: string; run: () => void; danger?: boolean };

/** Browser preview: a numbered list in a prompt stands in for the action sheet. */
export function menu(title: string, items: MenuItem[]) {
  const pick = window.prompt(`${title}\n\n${items.map((m, i) => `${i + 1}. ${m.label}`).join('\n')}\n\nType a number:`);
  const i = Number(pick) - 1;
  if (Number.isInteger(i) && items[i]) items[i].run();
}

export function ask(title: string, message: string, _ok: string, value = ''): Promise<string | null> {
  return Promise.resolve(window.prompt(`${title}\n\n${message}`, value));
}
