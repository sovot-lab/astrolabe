/** The typed number, or null when the field is blank or not a number. */
export function readNumber(raw: string): number | null {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** Commits a number field on change. Blank input restores the previous text and writes nothing. */
export function bindNumberField(input: HTMLInputElement, commit: (n: number) => number | void): void {
  let accepted = input.value;
  input.onchange = () => {
    const n = readNumber(input.value);
    if (n === null) {
      input.value = accepted;
      return;
    }
    const written = commit(n);
    if (typeof written === 'number') input.value = String(written);
    accepted = input.value;
  };
}
