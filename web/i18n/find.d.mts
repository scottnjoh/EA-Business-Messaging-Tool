export interface FoundText { kind: 'string' | 'template' | 'jsx' | 'attr' | 'plural' | 'mark'; key: string; start: number; end: number; holes: [number, number][]; sure: boolean }
export function findTexts(code: string, file: string): FoundText[];
