import { describe, expect, it } from 'vitest';
import { composeOfSearch, parseMailto } from '../src/features/compose/mailto';

describe('mailto', () => {
  it('reads who, the subject and the text, and ignores the rest', () => {
    expect(
      parseMailto(
        'mailto:ada@example.org,bob@example.org?cc=c%40example.org&subject=A%20+%20B&body=One%0D%0ATwo&attach=/etc/passwd',
      ),
    ).toEqual({
      to: 'ada@example.org,bob@example.org',
      cc: 'c@example.org',
      bcc: '',
      subject: 'A + B',
      text: 'One\nTwo',
    });
    expect(parseMailto('https://example.org')).toBeNull();
  });

  it('fills the message from shared words, or who from a shared address', () => {
    const of = (query: string) => composeOfSearch(new URLSearchParams(query));
    expect(of('text=ada@example.org')).toEqual({ to: 'ada@example.org' });
    expect(of('text=see%20you')).toEqual({ to: '', text: 'see you' });
    expect(of('url=mailto:ada@example.org').to).toBe('ada@example.org');
  });
});
