/** Copies text and says `done` only after the clipboard accepted it. */
export async function copyText(host: { showToast(msg: string): void }, text: string, done: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    host.showToast(done);
  } catch {
    host.showToast('Could not copy to the clipboard');
  }
}
