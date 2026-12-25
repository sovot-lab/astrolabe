/** Call before a drawer rebuild. The returned function restores the scroll when the view is the same. */
export function keepDrawerScroll(panel: HTMLElement, view: string): (body: HTMLElement) => void {
  const old = panel.querySelector<HTMLElement>('.drawer-body');
  const top = old && panel.dataset.scrollView === view ? old.scrollTop : 0;
  panel.dataset.scrollView = view;
  return (body) => {
    body.scrollTop = top;
  };
}
