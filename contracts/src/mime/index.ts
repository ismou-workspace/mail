/* Server-side: a draft into RFC 5322 bytes, for every provider sending mail (the mail app, Gmail). */

export {
  type ComposedAttachment,
  type ComposedMessage,
  type ComposeMessageOptions,
  composeMessage,
  textOfHtml,
} from './compose.ts';
