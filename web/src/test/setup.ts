import '@testing-library/jest-dom/vitest';

// jsdom has no layout, so scrolling is a no-op.
Element.prototype.scrollIntoView ??= function scrollIntoView() {};

// jsdom has no object URLs; the demo uses them to open files.
URL.createObjectURL ??= () => 'blob:parley-test';
URL.revokeObjectURL ??= () => {};

// The app's larger parts are downloaded when they are opened (App.tsx). Tests fetch them
// first, so that they time the app and not the compiler.
await Promise.all([import('../screens/InWorkspace'), import('../screens/Company'), import('../screens/Platform'), import('../screens/calls/GuestPage'), import('../screens/site/Legal')]);
