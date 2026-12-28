import { Viewer, type ViewerItem } from '@ismou-workspace/ui';
import { fetchResponse } from '@ismou-workspace/web-kit';
import { DownloadSimpleIcon } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useMessages } from '../../translations';
import { attachmentUrl, type EmailEntity } from '../emails/use-emails';
import { useFailure } from '../shell/use-failure';
import { download, filesOf, viewableType } from './attachment-files';

/** The files of an email, one at a time, without leaving where one is. */
export function AttachmentViewer({
  email,
  first,
  onClose,
}: {
  email: EmailEntity;
  /** The id of the attachment shown first. */
  first: string;
  onClose: () => void;
}) {
  const t = useMessages();
  const files = filesOf(email);
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      files.findIndex((file) => file.id === first),
    ),
  );
  const shown = files[index];
  const fail = useFailure();
  // The server answers every file as bytes to save: what is shown is read here and typed.
  const { data, error } = useQuery({
    queryKey: ['mail-attachment', attachmentUrl(email, shown?.id ?? '')],
    queryFn: async () => {
      const response = await fetchResponse(attachmentUrl(email, shown?.id ?? ''));
      return new Blob([await response.arrayBuffer()], {
        type: viewableType(shown?.contentType ?? ''),
      });
    },
    enabled: shown !== undefined,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
  });
  useEffect(() => {
    if (error) fail(error);
  }, [error, fail]);
  const items: ViewerItem[] = files.map((file) => {
    const url = attachmentUrl(email, file.id);
    return {
      id: file.id,
      name: file.name,
      contentType: viewableType(file.contentType),
      // Nothing shows until the file is here.
      source: (file === shown && data) || '',
      actions: [
        {
          id: 'download',
          label: t.files.download,
          icon: DownloadSimpleIcon,
          onSelect: () => download(url, file.name),
        },
      ],
    };
  });
  return <Viewer items={items} index={index} onIndexChange={setIndex} onClose={onClose} />;
}
