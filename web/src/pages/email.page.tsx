import { useParams } from 'react-router';
import { EmailReader } from '../features/reader/email-reader';

/** One email of any provider, in the reader beside the list. */
export function EmailPage() {
  const { providerId = '', ownerId = '', emailId = '' } = useParams();
  // Remounted per email, so what one showed (its pictures allowed) never leaks to the next.
  return (
    <EmailReader
      key={JSON.stringify([providerId, ownerId, emailId])}
      emailRef={{ providerId, ownerId, emailId }}
    />
  );
}
