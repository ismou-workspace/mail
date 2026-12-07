import { useParams } from 'react-router';
import { MessageReader } from '../features/reader/message-reader';

/** One message of any provider, in the reader beside the list. */
export function MessagePage() {
  const { providerId = '', ownerId = '', messageId = '' } = useParams();
  // Remounted per message, so what one showed (its pictures allowed) never leaks to the next.
  return (
    <MessageReader
      key={JSON.stringify([providerId, ownerId, messageId])}
      messageRef={{ providerId, ownerId, messageId }}
    />
  );
}
