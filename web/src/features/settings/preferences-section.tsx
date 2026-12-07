import { MAIL_UNDO_SEND_SECONDS, type MailPreferences } from '@ismou-workspace/mail-contracts/api';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  ErrorAlert,
  FormField,
  Inline,
  SelectButton,
  SelectOptions,
  SelectValue,
  SettingsSection,
  Stack,
  SwitchField,
  Textarea,
  toast,
} from '@ismou-workspace/ui';
import { useId, useState } from 'react';
import { useMessages } from '../../translations';
import { usePreferences, useSavePreferences } from './use-preferences';

const lines = (text: string) =>
  text
    .split(/[\s,;]+/)
    .map((line) => line.trim().toLowerCase())
    .filter(Boolean);

/** The senders lists: edited as text, one address (or `@domain`) per line, saved together. */
function SenderLists({ preferences }: { preferences: MailPreferences }) {
  const t = useMessages().settings.preferences;
  const id = useId();
  const save = useSavePreferences();
  const [images, setImages] = useState(preferences.imageSenders.join('\n'));
  const [blocked, setBlocked] = useState(preferences.blockedSenders.join('\n'));
  const unchanged =
    lines(images).join() === preferences.imageSenders.join() &&
    lines(blocked).join() === preferences.blockedSenders.join();

  return (
    <Stack gap="md">
      <FormField label={t.imageSenders} htmlFor={`${id}-images`} hint={t.sendersHint}>
        <Textarea
          id={`${id}-images`}
          rows={3}
          spellCheck={false}
          value={images}
          onChange={(event) => setImages(event.target.value)}
        />
      </FormField>
      <FormField label={t.blockedSenders} htmlFor={`${id}-blocked`} hint={t.blockedHint}>
        <Textarea
          id={`${id}-blocked`}
          rows={3}
          spellCheck={false}
          value={blocked}
          onChange={(event) => setBlocked(event.target.value)}
        />
      </FormField>
      <ErrorAlert title={t.saveFailed} error={save.error} />
      <Inline justify="end">
        <Button
          loading={save.isPending}
          disabled={unchanged}
          onClick={() =>
            save.mutate(
              { imageSenders: lines(images), blockedSenders: lines(blocked) },
              { onSuccess: () => toast.success(t.saved) },
            )
          }
        >
          {t.save}
        </Button>
      </Inline>
    </Stack>
  );
}

/** How the account reads and sends: the delay to take a message back, remote pictures, senders. */
export function PreferencesSection() {
  const t = useMessages().settings.preferences;
  const id = useId();
  const { preferences, data } = usePreferences();
  const save = useSavePreferences();
  const options = MAIL_UNDO_SEND_SECONDS.map((seconds) => ({
    value: String(seconds),
    label: seconds === 0 ? t.undoOff : t.undoSeconds(seconds),
  }));
  const current = options.find((option) => option.value === String(preferences.undoSendSeconds));

  return (
    <SettingsSection title={t.title} description={t.description}>
      <Stack gap="md">
        <FormField label={t.undo} htmlFor={`${id}-undo`} hint={t.undoHint}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <SelectButton id={`${id}-undo`} className="self-start">
                {current && <SelectValue option={current} />}
              </SelectButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <SelectOptions
                value={String(preferences.undoSendSeconds)}
                options={options}
                onValueChange={(value) =>
                  save.mutate({
                    undoSendSeconds: Number(value) as MailPreferences['undoSendSeconds'],
                  })
                }
              />
            </DropdownMenuContent>
          </DropdownMenu>
        </FormField>
        <SwitchField
          id={`${id}-remote`}
          label={t.remote}
          description={t.remoteHint}
          checked={preferences.remoteImages === 'always'}
          onCheckedChange={(checked) => save.mutate({ remoteImages: checked ? 'always' : 'ask' })}
        />
        {/* Remounted once they load, so the fields start from what the server says. */}
        {data && (
          <SenderLists
            key={data.imageSenders.join() + data.blockedSenders.join()}
            preferences={data}
          />
        )}
      </Stack>
    </SettingsSection>
  );
}
