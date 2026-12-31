import type { Plugin } from 'vite';
export function translate(code: string, file: string, known: Record<string, string>): { code: string; map: unknown } | null;
export default function french(): Plugin;
