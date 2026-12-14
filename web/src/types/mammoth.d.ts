/** The browser build of mammoth (Word .docx to HTML); only the call the file viewer uses. */
declare module 'mammoth/mammoth.browser.js' {
  export function convertToHtml(input: { arrayBuffer: ArrayBuffer }): Promise<{ value: string }>;
}
