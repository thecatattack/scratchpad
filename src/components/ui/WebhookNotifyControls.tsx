import React from 'react';
import { Bell } from 'lucide-react';
import { WebhookPingRole } from '../../types';
import { buildWebhookPingOptions } from '../../utils/discordWebhook';
import { CustomSelect } from './CustomSelect';

interface WebhookNotifyControlsProps {
  sendWebhook: boolean;
  onSendWebhookChange: (next: boolean) => void;
  pingSelection: string;
  onPingSelectionChange: (next: string) => void;
  roles: WebhookPingRole[];
  surface?: 'field' | 'card';
  disabled?: boolean;
  compact?: boolean;
}

export const WebhookNotifyControls: React.FC<WebhookNotifyControlsProps> = ({
  sendWebhook,
  onSendWebhookChange,
  pingSelection,
  onPingSelectionChange,
  roles,
  surface = 'field',
  disabled = false,
  compact = false,
}) => {
  const options = buildWebhookPingOptions(roles);

  return (
    <div
      className={`rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] ${
        compact ? 'p-3 space-y-2.5' : 'p-3.5 space-y-3'
      }`}
    >
      <label className="flex items-start gap-2.5 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={sendWebhook}
          disabled={disabled}
          onChange={(e) => onSendWebhookChange(e.target.checked)}
          className="mt-0.5 rounded border-zinc-400 text-red-600 focus:ring-red-500 disabled:opacity-50"
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
            <Bell className="w-3.5 h-3.5 text-red-500 shrink-0" />
            <span>Send Discord Webhook Notification</span>
          </span>
          <span className="block text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
            {sendWebhook
              ? 'Posts this purchase request to Discord when saved.'
              : 'Request will be saved in Spending Manager without posting to Discord.'}
          </span>
        </span>
      </label>

      {sendWebhook ? (
        <div className="space-y-1.5 pt-1 border-t border-zinc-200/80 dark:border-zinc-800">
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            Discord Role Ping
          </label>
          <CustomSelect
            ariaLabel="Discord role ping"
            value={pingSelection}
            onChange={onPingSelectionChange}
            disabled={disabled}
            size="sm"
            surface={surface}
            className="w-full"
            options={options}
          />
          {roles.length === 0 ? (
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              Only &ldquo;No ping&rdquo; is configured. Add Discord roles in the Admin Console to ping specific roles.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
