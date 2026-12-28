/* Server-side: a draft into RFC 5322 bytes, for every provider sending mail (the mail app, Gmail). */

export {
  type ComposedAttachment,
  type ComposedEmail,
  type ComposeEmailOptions,
  composeEmail,
  textOfHtml,
} from './compose.ts';
export { htmlOfText } from './plain-text.ts';
