import dotenv from 'dotenv';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createClient } from '@supabase/supabase-js';

dotenv.config({ path: '.env.local' });
dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SUPABASE_URL =
  process.env.SUPABASE_URL?.trim() ||
  process.env.VITE_SUPABASE_URL?.trim() ||
  'https://owltmomxktqfnnbvodqr.supabase.co';
const SUPABASE_PUBLISHABLE_KEY =
  process.env.SUPABASE_PUBLISHABLE_KEY?.trim() ||
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ||
  'sb_publishable_uWX2nOMbEQLMgcx8ZGMrWw_gQjMZ4Rd';

const supabaseAuthClient =
  SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY
    ? createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      })
    : null;

interface PurchaseRequestItemInput {
  partName: string;
  partNumber: string;
  revision: string;
  partType: 'Custom' | 'COTS';
  status: string;
  subassemblyLabel: string;
  source: 'Purchased' | 'Outsourced' | 'Inventory';
  costsMoney: boolean;
  vendorOrManufacturer: string;
  quantity: number;
  sparesRequested: number;
  unitPrice: number | null;
  priority: 'Low Priority' | 'Regular Priority' | 'High Priority' | 'Critical Priority';
  vendorLink: string;
  pictureUrl: string;
  notes: string;
}

type RequestKind = 'purchase' | 'outsourced' | 'spares' | 'split' | 'bulk';

interface AuthenticatedRequest extends Request {
  verifiedUser?: {
    uid: string;
    email: string;
    name: string;
  };
}

function escapeDiscordText(value: string, maxLen: number): string {
  const cleaned = value
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, maxLen)
    .replace(/<@/g, '<@\u200B')
    .replace(/@/g, '@\u200B');
  return cleaned;
}

function sanitizeHttpUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 1500);
  if (!trimmed) return '';
  const candidate =
    trimmed.startsWith('http://') || trimmed.startsWith('https://')
      ? trimmed
      : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return '';
    }
    return parsed.toString().slice(0, 1500);
  } catch {
    return '';
  }
}

function validateDiscordRoleId(raw: string | undefined): string | null {
  const trimmed = (raw || '').trim();
  const unwrapped = trimmed.replace(/^<@&(\d{15,25})>$/, '$1');
  if (!/^\d{15,25}$/.test(unwrapped)) return null;
  return unwrapped;
}

function validateDiscordWebhookUrl(raw: string | undefined): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const allowedHost =
      parsed.hostname === 'discord.com' || parsed.hostname === 'discordapp.com';
    if (
      parsed.protocol !== 'https:' ||
      !allowedHost ||
      !parsed.pathname.startsWith('/api/webhooks/')
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function clampNonNegativeInt(val: unknown, max: number): number {
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.min(max, Math.max(0, Math.floor(num)));
}

function clampOptionalPrice(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(Math.min(1000000, num) * 100) / 100;
}

const VALID_SOURCES = new Set(['Purchased', 'Outsourced', 'Inventory']);
const VALID_PART_TYPES = new Set(['Custom', 'COTS']);
const VALID_STATUSES = new Set([
  'Not Started',
  'Requested',
  'Needs Drawing',
  'Needs CAM',
  'Ready for Machine',
  'In-Progress',
  'Shipping',
  'Denied',
  'Obtained',
]);
const VALID_PRIORITIES = new Set([
  'Low Priority',
  'Regular Priority',
  'High Priority',
  'Critical Priority',
]);
const VALID_KINDS = new Set(['purchase', 'outsourced', 'spares', 'split', 'bulk']);

function sanitizeItem(raw: unknown): PurchaseRequestItemInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const partName =
    typeof obj.partName === 'string' ? escapeDiscordText(obj.partName, 120) : '';
  if (!partName) return null;

  const partNumber =
    typeof obj.partNumber === 'string'
      ? escapeDiscordText(obj.partNumber, 60)
      : '';
  const revision =
    typeof obj.revision === 'string' ? escapeDiscordText(obj.revision, 20) : '';
  const source =
    typeof obj.source === 'string' && VALID_SOURCES.has(obj.source)
      ? (obj.source as PurchaseRequestItemInput['source'])
      : 'Purchased';
  const partType: 'Custom' | 'COTS' =
    typeof obj.partType === 'string' && VALID_PART_TYPES.has(obj.partType)
      ? (obj.partType as 'Custom' | 'COTS')
      : source === 'Outsourced'
      ? 'Custom'
      : 'COTS';
  const status =
    typeof obj.status === 'string' && VALID_STATUSES.has(obj.status)
      ? obj.status
      : 'Requested';
  const subassemblyLabel =
    typeof obj.subassemblyLabel === 'string'
      ? escapeDiscordText(obj.subassemblyLabel, 160)
      : '';
  const vendorOrManufacturer =
    typeof obj.vendorOrManufacturer === 'string'
      ? escapeDiscordText(obj.vendorOrManufacturer, 100)
      : '';
  const quantity = clampNonNegativeInt(obj.quantity, 100000);
  const sparesRequested = clampNonNegativeInt(obj.sparesRequested, 10000);
  const unitPrice = clampOptionalPrice(obj.unitPrice);
  const priority =
    typeof obj.priority === 'string' && VALID_PRIORITIES.has(obj.priority)
      ? (obj.priority as PurchaseRequestItemInput['priority'])
      : 'Regular Priority';
  const vendorLink = sanitizeHttpUrl(obj.vendorLink);
  const pictureUrl = sanitizeHttpUrl(obj.pictureUrl);
  const costsMoney = obj.costsMoney === false ? false : true;
  const notes =
    typeof obj.notes === 'string' ? escapeDiscordText(obj.notes, 800) : '';

  return {
    partName,
    partNumber,
    revision,
    partType,
    status,
    subassemblyLabel,
    source,
    costsMoney,
    vendorOrManufacturer,
    quantity,
    sparesRequested,
    unitPrice: costsMoney ? unitPrice : null,
    priority,
    vendorLink: costsMoney ? vendorLink : '',
    pictureUrl,
    notes,
  };
}

function getEmbedColor(priority: PurchaseRequestItemInput['priority']): number {
  if (priority === 'Critical Priority') return 0xdc2626;
  if (priority === 'High Priority') return 0xf59e0b;
  if (priority === 'Low Priority') return 0x71717a;
  return 0xef4444;
}

function getOrderQty(item: PurchaseRequestItemInput): number {
  return item.source === 'Inventory'
    ? item.sparesRequested
    : item.quantity + item.sparesRequested;
}

function buildDiscordPayload(params: {
  projectName: string;
  requestKind: RequestKind;
  items: PurchaseRequestItemInput[];
  requesterDisplay: string;
  pingRoleId: string | null;
  includePing: boolean;
  spendingUrl: string;
  filesUrl: string;
  filesCount: number;
  includeFilesButton?: boolean;
}): { payload: Record<string, unknown>; hasComponents: boolean } {
  const {
    projectName,
    requestKind,
    items,
    requesterDisplay,
    pingRoleId,
    includePing,
    spendingUrl,
    filesUrl,
    filesCount,
    includeFilesButton = true,
  } = params;
  const timestamp = new Date().toISOString();
  const mentionContent = includePing
    ? pingRoleId
      ? `<@&${pingRoleId}>`
      : '@Budget'
    : undefined;
  const allowedMentions =
    includePing && pingRoleId
      ? { parse: [] as string[], roles: [pingRoleId] }
      : { parse: [] as string[] };
  const hasAnyPaidItem = items.some(
    (item) => !(item.source === 'Outsourced' && !item.costsMoney)
  );
  const canUseFilesButton =
    Boolean(filesUrl) && includeFilesButton && filesUrl.length <= 512;
  const filesButtonLabel = (
    filesCount > 0
      ? `Download Files (${filesCount} file${filesCount === 1 ? '' : 's'})`
      : 'Download Request Files'
  ).slice(0, 80);
  const filesComponents = canUseFilesButton
    ? [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 5,
              label: filesButtonLabel,
              url: filesUrl,
            },
          ],
        },
      ]
    : undefined;
  const filesLinkLabel =
    filesCount > 0
      ? `Download Request Files (${filesCount} file${filesCount === 1 ? '' : 's'})`
      : 'Download Request Files';
  const spendingLinkBit =
    spendingUrl && hasAnyPaidItem
      ? ` • **[Open in Scratchpad (Spending Manager)](${spendingUrl})**`
      : '';
  const filesLinkBit =
    filesUrl && !canUseFilesButton
      ? ` • **[${filesLinkLabel}](${filesUrl})**`
      : '';

  if (items.length === 1) {
    const item = items[0];
    const isFreeOutsourced =
      item.source === 'Outsourced' && !item.costsMoney;
    const partLabel =
      item.partNumber && item.partType === 'Custom' && item.revision
        ? `${item.partNumber} · Rev ${item.revision}`
        : item.partNumber || '—';

    const titlePrefix =
      requestKind === 'spares'
        ? 'Spares Request'
        : requestKind === 'outsourced' ||
          (requestKind === 'bulk' && item.source === 'Outsourced')
        ? isFreeOutsourced
          ? 'Outsourced Request (No Cost)'
          : 'Outsourced Request'
        : requestKind === 'split'
        ? 'Split Purchase Request'
        : 'Purchase Request';

    const supplierTitle = item.partType === 'COTS' ? 'Vendor' : 'Manufacturer';
    const supplierDisplay =
      !isFreeOutsourced && item.vendorLink
        ? `[${item.vendorOrManufacturer || 'Open Link'}](${item.vendorLink})`
        : item.vendorOrManufacturer || '—';

    const qtyFieldName =
      item.source === 'Inventory' ? 'Spares to Buy' : 'Qty / Spares Req';
    const qtyFieldValue =
      item.source === 'Inventory'
        ? `${item.sparesRequested} (${item.quantity} in stock)`
        : `${item.quantity} / ${item.sparesRequested}`;

    const orderQty = getOrderQty(item);
    const unitPriceValue =
      item.unitPrice !== null ? `$${item.unitPrice.toFixed(2)}` : '—';
    const estTotalValue =
      item.unitPrice !== null
        ? `$${(orderQty * item.unitPrice).toFixed(2)}`
        : '—';

    const actionLinks: string[] = [];
    if (spendingUrl && !isFreeOutsourced) {
      actionLinks.push(`**[Open in Scratchpad (Spending Manager)](${spendingUrl})**`);
    }
    if (filesUrl && !canUseFilesButton) {
      actionLinks.push(`**[${filesLinkLabel}](${filesUrl})**`);
    }

    const lines = [
      `**Project:** ${projectName} • **Sub:** ${item.subassemblyLabel || '—'} • **Status:** ${item.status}`,
      `**Part #:** \`${partLabel}\` • **${supplierTitle}:** ${supplierDisplay}`,
      `**${qtyFieldName}:** ${qtyFieldValue} • **Priority:** ${item.priority}`,
      isFreeOutsourced
        ? `**Cost:** No Cost (Sponsor / Free)${
            item.pictureUrl ? ` • [Picture](${item.pictureUrl})` : ''
          }`
        : `**Unit Price:** ${unitPriceValue} • **Est. Total (${orderQty} ea):** ${estTotalValue}${
            item.pictureUrl ? ` • [Picture](${item.pictureUrl})` : ''
          }`,
      `**Notes:** ${item.notes || 'None'}`,
      ...(actionLinks.length > 0 ? [actionLinks.join(' • ')] : []),
    ];

    const primaryEmbedUrl =
      spendingUrl && !isFreeOutsourced
        ? spendingUrl
        : !canUseFilesButton
        ? filesUrl || ''
        : '';

    const embed: Record<string, unknown> = {
      title: `${titlePrefix}: ${item.partName}`,
      ...(primaryEmbedUrl ? { url: primaryEmbedUrl } : {}),
      description: lines.join('\n').slice(0, 4000),
      color: getEmbedColor(item.priority),
      footer: {
        text: `Requested by ${requesterDisplay}`,
      },
      timestamp,
    };

    if (item.pictureUrl) {
      embed.thumbnail = { url: item.pictureUrl };
    }

    return {
      hasComponents: Boolean(filesComponents),
      payload: {
        username: 'Scratchpad',
        ...(mentionContent !== undefined ? { content: mentionContent } : {}),
        allowed_mentions: allowedMentions,
        embeds: [embed],
        ...(filesComponents ? { components: filesComponents } : {}),
      },
    };
  }

  const paidItems = items.filter(
    (item) => !(item.source === 'Outsourced' && !item.costsMoney)
  );
  const knownPrices = paidItems.filter((item) => item.unitPrice !== null);
  const combinedEstimate = knownPrices.reduce((sum, item) => {
    return sum + getOrderQty(item) * (item.unitPrice || 0);
  }, 0);
  const combinedEstimateStr = !hasAnyPaidItem
    ? 'No Cost'
    : knownPrices.length > 0
    ? `$${combinedEstimate.toFixed(2)}`
    : '—';

  const allOutsourced = items.every((item) => item.source === 'Outsourced');
  const bulkTitle = allOutsourced
    ? `Bulk Outsourced Request (${items.length} parts)`
    : `Bulk Purchase Request (${items.length} parts)`;

  const headerLine = `**Project:** ${projectName} • **Parts:** ${items.length} • **Est. Total:** ${combinedEstimateStr}${spendingLinkBit}${filesLinkBit}`;
  const itemBlocks: string[] = [headerLine];
  let charCount = headerLine.length + 2;
  let includedCount = 0;

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    const isFreeOutsourced =
      item.source === 'Outsourced' && !item.costsMoney;
    const partLabel =
      item.partNumber && item.partType === 'Custom' && item.revision
        ? `${item.partNumber} · Rev ${item.revision}`
        : item.partNumber || '—';
    const supplierTitle = item.partType === 'COTS' ? 'Vendor' : 'Mfr';
    const supplierDisplay =
      !isFreeOutsourced && item.vendorLink
        ? `[${item.vendorOrManufacturer || 'Link'}](${item.vendorLink})`
        : item.vendorOrManufacturer || '—';
    const qtyLabel =
      item.source === 'Inventory'
        ? `Spares: ${item.sparesRequested} (${item.quantity} in stock)`
        : `Qty/Spares: ${item.quantity}/${item.sparesRequested}`;
    const orderQty = getOrderQty(item);
    const unitPriceLabel =
      item.unitPrice !== null ? `$${item.unitPrice.toFixed(2)}` : '—';
    const estTotalLabel =
      item.unitPrice !== null
        ? `$${(orderQty * item.unitPrice).toFixed(2)}`
        : '—';
    const costSummary = isFreeOutsourced
      ? `No Cost (${orderQty} ea)`
      : `${unitPriceLabel} / **${estTotalLabel}** (${orderQty} ea)`;
    const picBit = item.pictureUrl ? ` • [Pic](${item.pictureUrl})` : '';
    const notesBit = item.notes
      ? ` • Notes: ${item.notes.slice(0, 90)}${item.notes.length > 90 ? '…' : ''}`
      : '';

    const block =
      `**${idx + 1}. ${item.partName}** (\`${partLabel}\`) — **${item.status}** • ${item.priority}\n` +
      `  ${item.subassemblyLabel || '—'} • ${supplierTitle}: ${supplierDisplay} • ${qtyLabel} • ${costSummary}${picBit}${notesBit}`;

    if (charCount + block.length + 60 > 3950) {
      break;
    }
    itemBlocks.push(block);
    charCount += block.length + 2;
    includedCount++;
  }

  if (includedCount < items.length) {
    itemBlocks.push(`…and ${items.length - includedCount} more part(s).`);
  }

  return {
    hasComponents: Boolean(filesComponents),
    payload: {
      username: 'Scratchpad',
      ...(mentionContent !== undefined ? { content: mentionContent } : {}),
      allowed_mentions: allowedMentions,
      embeds: [
        {
          title: bulkTitle,
          ...(spendingUrl && hasAnyPaidItem ? { url: spendingUrl } : {}),
          description: itemBlocks.join('\n').slice(0, 4000),
          color: 0xdc2626,
          footer: {
            text: `Requested by ${requesterDisplay}`,
          },
          timestamp,
        },
      ],
      ...(filesComponents ? { components: filesComponents } : {}),
    },
  };
}

function getAllowedOriginsSet(): Set<string> {
  const allowed = new Set<string>();
  const addOrigin = (rawUrl: string) => {
    const trimmed = rawUrl.trim();
    if (!trimmed) return;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        allowed.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origin entries
    }
  };

  if (process.env.APP_URL) {
    addOrigin(process.env.APP_URL);
  }
  if (process.env.ALLOWED_ORIGINS) {
    for (const part of process.env.ALLOWED_ORIGINS.split(',')) {
      addOrigin(part);
    }
  }
  if (process.env.NODE_ENV !== 'production') {
    allowed.add('http://localhost:3000');
    allowed.add('http://127.0.0.1:3000');
  }
  return allowed;
}

function isOriginAllowed(origin: string | undefined, req: Request): boolean {
  if (!origin) return true;
  try {
    const parsedOrigin = new URL(origin);
    if (req.headers.host && parsedOrigin.host === req.headers.host) {
      return true;
    }
    return getAllowedOriginsSet().has(parsedOrigin.origin);
  } catch {
    return false;
  }
}

function isAllowedAppUrl(parsed: URL, req: Request): boolean {
  const forwardedHost =
    typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim()
      : '';
  const allowedByOriginHeader =
    typeof req.headers.origin === 'string' &&
    req.headers.origin === parsed.origin;
  const allowedByHost =
    (Boolean(req.headers.host) && parsed.host === req.headers.host) ||
    (Boolean(forwardedHost) && parsed.host === forwardedHost);
  const allowedByList = getAllowedOriginsSet().has(parsed.origin);
  return allowedByOriginHeader || allowedByHost || allowedByList;
}

function sanitizeSpendingUrl(raw: unknown, req: Request): string {
  const candidate = sanitizeHttpUrl(raw);
  if (candidate) {
    try {
      const parsed = new URL(candidate);
      if (isAllowedAppUrl(parsed, req) && parsed.hash.startsWith('#/spending')) {
        return parsed.toString();
      }
    } catch {
      // Fall through to APP_URL fallback
    }
  }
  const appUrl = sanitizeHttpUrl(process.env.APP_URL);
  if (appUrl) {
    try {
      const parsedApp = new URL(appUrl);
      return `${parsedApp.origin}/#/spending`;
    } catch {
      return '';
    }
  }
  return '';
}

function sanitizeRequestFilesUrl(raw: unknown, req: Request): string {
  const candidate = sanitizeHttpUrl(raw);
  if (!candidate) return '';
  try {
    const parsed = new URL(candidate);
    if (
      isAllowedAppUrl(parsed, req) &&
      parsed.hash.startsWith('#/request-files/')
    ) {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

async function verifySupabaseCaller(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!supabaseAuthClient) {
    res.status(503).json({
      ok: false,
      error: 'Supabase authentication verification is not configured on this server.',
    });
    return;
  }

  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1]) {
    res.status(401).json({ ok: false, error: 'Missing Authorization Bearer token.' });
    return;
  }

  try {
    const { data, error } = await supabaseAuthClient.auth.getUser(
      match[1].trim()
    );
    if (error || !data?.user) {
      res.status(401).json({ ok: false, error: 'Invalid or expired authentication token.' });
      return;
    }

    const sbUser = data.user;
    const meta = (sbUser.user_metadata || {}) as Record<string, unknown>;
    const emailVerified = Boolean(
      sbUser.email_confirmed_at ||
        sbUser.confirmed_at ||
        meta.email_verified === true ||
        String(meta.email_verified || '').toLowerCase() === 'true'
    );

    if (!sbUser.id || !emailVerified) {
      res.status(403).json({
        ok: false,
        error: 'Verified team account is required.',
      });
      return;
    }

    const displayName =
      typeof meta.full_name === 'string' && meta.full_name.trim()
        ? meta.full_name.trim()
        : typeof meta.name === 'string' && meta.name.trim()
        ? meta.name.trim()
        : '';

    req.verifiedUser = {
      uid: sbUser.id,
      email: typeof sbUser.email === 'string' ? sbUser.email : '',
      name: displayName,
    };
    next();
  } catch {
    res.status(401).json({ ok: false, error: 'Invalid or expired authentication token.' });
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '48kb' }));

  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    res.setHeader('Vary', 'Origin');
    if (origin) {
      if (!isOriginAllowed(origin, req)) {
        res.status(403).json({ ok: false, error: 'Origin not allowed.' });
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.post(
    '/api/discord/purchase-request',
    verifySupabaseCaller,
    async (req: AuthenticatedRequest, res: Response) => {
      const webhookUrl = validateDiscordWebhookUrl(
        process.env.DISCORD_WEBHOOK_URL
      );
      if (!webhookUrl) {
        res.status(503).json({
          ok: false,
          configured: false,
          error:
            'Discord webhook URL is not configured in server environment variables.',
        });
        return;
      }

      const body = req.body as Record<string, unknown> | undefined;
      if (!body || typeof body !== 'object') {
        res.status(400).json({ ok: false, error: 'Invalid JSON body.' });
        return;
      }

      const projectName =
        typeof body.projectName === 'string'
          ? escapeDiscordText(body.projectName, 120)
          : '';
      if (!projectName) {
        res.status(400).json({ ok: false, error: 'projectName is required.' });
        return;
      }

      const requestKind: RequestKind =
        typeof body.requestKind === 'string' && VALID_KINDS.has(body.requestKind)
          ? (body.requestKind as RequestKind)
          : 'purchase';

      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0 || rawItems.length > 25) {
        res.status(400).json({
          ok: false,
          error: 'items must contain between 1 and 25 entries.',
        });
        return;
      }

      const items: PurchaseRequestItemInput[] = [];
      for (const rawItem of rawItems) {
        const clean = sanitizeItem(rawItem);
        if (!clean) {
          res.status(400).json({ ok: false, error: 'Invalid purchase request item.' });
          return;
        }
        items.push(clean);
      }

      const requester = req.verifiedUser!;
      const requesterDisplay = escapeDiscordText(
        requester.name || requester.email || requester.uid,
        100
      );

      const rawPingMode =
        typeof body.pingMode === 'string' ? body.pingMode.trim() : '';
      let includePing = false;
      let resolvedPingRoleId: string | null = null;

      if (rawPingMode === 'none') {
        includePing = false;
        resolvedPingRoleId = null;
      } else if (rawPingMode === 'role') {
        const validSelectedRole = validateDiscordRoleId(
          typeof body.pingRoleId === 'string' ? body.pingRoleId : ''
        );
        if (!validSelectedRole) {
          res.status(400).json({
            ok: false,
            error: 'Invalid Discord role ID.',
          });
          return;
        }
        includePing = true;
        resolvedPingRoleId = validSelectedRole;
      } else if (rawPingMode !== '') {
        res.status(400).json({
          ok: false,
          error: 'Invalid pingMode value.',
        });
        return;
      } else {
        resolvedPingRoleId = validateDiscordRoleId(
          process.env.DISCORD_BUDGET_ROLE_ID
        );
        includePing = true;
      }

      const spendingUrl = sanitizeSpendingUrl(body.spendingUrl, req);
      const filesUrl = sanitizeRequestFilesUrl(body.filesUrl, req);
      const filesCount = filesUrl
        ? clampNonNegativeInt(body.filesCount, 500)
        : 0;

      const primaryResult = buildDiscordPayload({
        projectName,
        requestKind,
        items,
        requesterDisplay,
        pingRoleId: resolvedPingRoleId,
        includePing,
        spendingUrl,
        filesUrl,
        filesCount,
        includeFilesButton: true,
      });

      const targetWebhookUrl = (() => {
        if (!primaryResult.hasComponents) return webhookUrl;
        const parsed = new URL(webhookUrl);
        parsed.searchParams.set('with_components', 'true');
        return parsed.toString();
      })();

      try {
        let discordRes = await fetch(targetWebhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(primaryResult.payload),
          signal: AbortSignal.timeout(10000),
        });

        if (!discordRes.ok && primaryResult.hasComponents && discordRes.status === 400) {
          const fallbackResult = buildDiscordPayload({
            projectName,
            requestKind,
            items,
            requesterDisplay,
            pingRoleId: resolvedPingRoleId,
            includePing,
            spendingUrl,
            filesUrl,
            filesCount,
            includeFilesButton: false,
          });
          discordRes = await fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(fallbackResult.payload),
            signal: AbortSignal.timeout(10000),
          });
        }

        if (!discordRes.ok) {
          res.status(502).json({
            ok: false,
            error: `Discord webhook responded with status ${discordRes.status}.`,
          });
          return;
        }

        res.status(200).json({ ok: true });
      } catch {
        res.status(502).json({
          ok: false,
          error: 'Failed to deliver purchase request notification to Discord.',
        });
      }
    }
  );

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const hmrEnvDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(hmrEnvDisabled
          ? { hmr: false, ws: false }
          : { hmr: { server: httpServer } }),
      },
      appType: 'spa',
    });

    const hmrDisabled =
      hmrEnvDisabled ||
      vite.config.server.hmr === false ||
      vite.config.server.ws === false;

    if (hmrDisabled) {
      app.get(
        '/@vite/client',
        async (_req: Request, res: Response, next: NextFunction) => {
          try {
            const result = await vite.transformRequest('/@vite/client');
            if (!result?.code) {
              next();
              return;
            }
            const patchedCode = result.code.replace(
              'transport.connect(createHMRHandler(handleMessage));',
              '/* HMR disabled: WebSocket connection skipped */'
            );
            res.status(200);
            res.setHeader(
              'Content-Type',
              'application/javascript; charset=utf-8'
            );
            res.setHeader('Cache-Control', 'no-cache');
            res.send(patchedCode);
          } catch {
            next();
          }
        }
      );
    }

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
