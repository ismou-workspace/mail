import { createMessagesHook } from '@ismou-workspace/translations/react';
import { en } from './en';
import { fr } from './fr';

/** The mail web client's texts, merged over the shared ones, in the language spoken here. */
export const useMessages = createMessagesHook({ en, fr });
