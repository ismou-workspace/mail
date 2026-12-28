import { cleanup, configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Rendering the whole app in jsdom takes about a second under load: the default 1 s of
// `findBy*` and `waitFor` made tests fail by chance, whatever their order.
configure({ asyncUtilTimeout: 5000 });

// What jsdom has no layout or top layer for.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.IntersectionObserver ??= class {
  root = null;
  rootMargin = '';
  scrollMargin = '';
  thresholds = [];
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
};
HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
  this.open = false;
};
Element.prototype.scrollIntoView ??= () => {};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
