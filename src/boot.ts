// First script of the page. index.html has already put the operation from the URL on <html data-op> (so the right
// screen paints at once). This loads that operation's code, or leaves the chooser up. Nothing of an operation that was
// not chosen is downloaded.
const { op } = document.documentElement.dataset;

const failed = (): void => {
  const stage = document.getElementById('load-stage');
  if (stage) stage.textContent = 'Could not load. Please reload the page.';
};

if (op === 'lobectomy') import('./main').catch(failed);
else if (op === 'bullectomy') import('./bullectomy').catch(failed);
else {
  // Keep other parameters (e.g. ?quality=low) when an operation is picked.
  for (const a of document.querySelectorAll<HTMLAnchorElement>('#chooser a[data-op]')) {
    const params = new URLSearchParams(location.search);
    params.set('op', a.dataset.op ?? '');
    a.search = params.toString();
  }
}

export {};
