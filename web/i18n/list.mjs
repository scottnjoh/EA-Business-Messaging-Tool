/** Which files hold texts of the app and the website. The owner's console stays in English. */
import fs from 'node:fs';
import path from 'node:path';
const SRC = path.resolve(import.meta.dirname, '../src');
export const hasTexts = (file) => /\/src\/.*\.tsx?$/.test(file) && !/\/src\/(console|test|types|i18n|legal)\/|\/lib\/(console\w*|demo\w*|qr|types|i18n)\.ts$/.test(file);
export const textFiles = () => fs.readdirSync(SRC, { recursive: true }).map((f) => path.join(SRC, f)).filter(hasTexts).sort();
