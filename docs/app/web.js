// Only the web version loads this. It keeps a copy of LuxFolio in the browser, so it opens with no internet.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(e => console.error(e));
