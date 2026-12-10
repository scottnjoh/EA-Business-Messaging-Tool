import '@testing-library/jest-dom/vitest';

// jsdom has no layout, so scrolling is a no-op.
Element.prototype.scrollIntoView ??= function scrollIntoView() {};
