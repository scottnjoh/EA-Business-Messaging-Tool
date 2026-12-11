import '@testing-library/jest-dom/vitest';

// jsdom has no layout, so scrolling is a no-op.
Element.prototype.scrollIntoView ??= function scrollIntoView() {};

// jsdom has no object URLs; the demo uses them to open files.
URL.createObjectURL ??= () => 'blob:parley-test';
URL.revokeObjectURL ??= () => {};
