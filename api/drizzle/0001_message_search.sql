-- The words of the messages the app keeps, for search: maintained by the message repository.
CREATE VIRTUAL TABLE `message_search` USING fts5(
  `message_id` UNINDEXED,
  `mailbox_id` UNINDEXED,
  `subject`,
  `sender`,
  `recipients`,
  `body`,
  tokenize = 'unicode61 remove_diacritics 2'
);
