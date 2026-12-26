import { backend } from '../lib/backend';
import { DETAILS, isPublished } from './details';

/** The real website shows the legal pages only once they are in force. The preview shows the draft. */
export const legalVisible = (): boolean => isPublished(DETAILS) || backend.mode === 'demo';
