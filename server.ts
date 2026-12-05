import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseClientConfig {
  projectId?: string;
}

function loadFirebaseProjectId(): string {
  try {
    const raw = fs.readFileSync(
      path.resolve(__dirname, 'firebase-applet-config.json'),
      'utf8'
    );
    const parsed = JSON.parse(raw) as FirebaseClientConfig;
    return typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
  } catch {
    return '';
  }
}

const FIREBASE_PROJECT_ID = loadFirebaseProjectId();
const adminApp =
  FIREBASE_PROJECT_ID && FIREBASE_PROJECT_ID !== 'remixed-project-id'
    ? getApps().length
      ? getApp()
      : initializeApp({ projectId: FIREBASE_PROJECT_ID })
    : null;
const adminAuth = adminApp ? getAuth(adminApp) : null;

interface PurchaseRequestItemInput {
  partName: string;
  partNumber: string;
  revision: string;
  subassemblyLabel: string;
  source: 'Purchased' | 'Outsourced' | 'Inventory';
  vendorOrManufacturer: string;
  quantity: number;
  sparesRequested: number;
  unitPrice: number | null;
  priority: 'Low Priority' | 'Regular Priority' | 'High Priority' | 'Critical Priority';
  vendorLink: string;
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
    .replace(/@/g, '@\u200B');
  return cleaned;
}

function sanitizeHttpUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 1000);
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
    return parsed.toString().slice(0, 1000);
  } catch {
    return '';
  }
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
  const subassemblyLabel =
    typeof obj.subassemblyLabel === 'string'
      ? escapeDiscordText(obj.subassemblyLabel, 160)
      : '';
  const source =
    typeof obj.source === 'string' && VALID_SOURCES.has(obj.source)
      ? (obj.source as PurchaseRequestItemInput['source'])
      : 'Purchased';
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
  const notes =
    typeof obj.notes === 'string' ? escapeDiscordText(obj.notes, 800) : '';

  return {
    partName,
    partNumber,
    revision,
    subassemblyLabel,
    source,
    vendorOrManufacturer,
    quantity,
    sparesRequested,
    unitPrice,
    priority,
    vendorLink,
    notes,
  };
}

function getEmbedColor(priority: PurchaseRequestItemInput['priority']): number {
  if (priority === 'Critical Priority') return 0xdc2626;
  if (priority === 'High Priority') return 0xf59e0b;
  if (priority === 'Low Priority') return 0x71717a;
  return 0xef4444;
}

function buildDiscordPayload(params: {
  projectName: string;
  requestKind: RequestKind;
  items: PurchaseRequestItemInput[];
  requesterDisplay: string;
}): Record<string, unknown> {
  const { projectName, requestKind, items, requesterDisplay } = params;
  const timestamp = new Date().toISOString();

  if (items.length === 1) {
    const item = items[0];
    const partLabel =
      item.partNumber && item.revision
        ? `${item.partNumber} (Rev ${item.revision})`
        : item.partNumber || 'No Part #';

    const titlePrefix =
      requestKind === 'spares'
        ? 'Spares Purchase Request'
        : requestKind === 'outsourced'
        ? 'Outsourced Order Request'
        : requestKind === 'split'
        ? 'Split Purchase Request'
        : 'Part Purchase Request';

    const qtySummary =
      item.source === 'Inventory'
        ? `${item.sparesRequested} spares (${item.quantity} BOM in inventory)`
        : item.sparesRequested > 0
        ? `${item.quantity} BOM + ${item.sparesRequested} spares (${
            item.quantity + item.sparesRequested
          } total)`
        : `${item.quantity} BOM`;

    const billableQty =
      item.source === 'Inventory'
        ? item.sparesRequested
        : item.quantity + item.sparesRequested;

    const priceSummary =
      item.unitPrice !== null
        ? `$${item.unitPrice.toFixed(2)} ea ($${(
            billableQty * item.unitPrice
          ).toFixed(2)} est. total)`
        : 'Not specified';

    const fields: Array<{ name: string; value: string; inline?: boolean }> = [
      { name: 'Project', value: projectName, inline: true },
      {
        name: 'Subassembly',
        value: item.subassemblyLabel || '—',
        inline: true,
      },
      { name: 'Part Number', value: partLabel, inline: true },
      {
        name: item.source === 'Outsourced' ? 'Outsourcer' : 'Source / Vendor',
        value: item.vendorOrManufacturer
          ? `${item.source} · ${item.vendorOrManufacturer}`
          : item.source,
        inline: true,
      },
      { name: 'Priority', value: item.priority, inline: true },
      { name: 'Quantity', value: qtySummary, inline: true },
      { name: 'Estimated Cost', value: priceSummary, inline: false },
    ];

    if (item.vendorLink) {
      fields.push({
        name: 'Supplier Link',
        value: `[Open Supplier Link](${item.vendorLink})`,
        inline: false,
      });
    }

    if (item.notes) {
      fields.push({
        name: 'Notes',
        value: item.notes,
        inline: false,
      });
    }

    return {
      username: 'Cat Attack #451 · Scratchpad',
      allowed_mentions: { parse: [] },
      embeds: [
        {
          title: `${titlePrefix}: ${item.partName}`,
          color: getEmbedColor(item.priority),
          fields,
          footer: {
            text: `Requested by ${requesterDisplay} · FRC Team #451`,
          },
          timestamp,
        },
      ],
    };
  }

  const previewLines = items.slice(0, 15).map((item, idx) => {
    const billableQty =
      item.source === 'Inventory'
        ? item.sparesRequested
        : item.quantity + item.sparesRequested;
    const costBit =
      item.unitPrice !== null
        ? ` · $${(billableQty * item.unitPrice).toFixed(2)}`
        : '';
    const supplierBit = item.vendorOrManufacturer
      ? ` · ${item.vendorOrManufacturer}`
      : '';
    return `${idx + 1}. **${item.partName}** (${
      item.partNumber || '—'
    }) — Qty ${billableQty}${supplierBit}${costBit} [${item.priority}]`;
  });

  if (items.length > 15) {
    previewLines.push(`…and ${items.length - 15} more part(s).`);
  }

  const knownPrices = items.filter((item) => item.unitPrice !== null);
  const combinedEstimate = knownPrices.reduce((sum, item) => {
    const billableQty =
      item.source === 'Inventory'
        ? item.sparesRequested
        : item.quantity + item.sparesRequested;
    return sum + billableQty * (item.unitPrice || 0);
  }, 0);

  const fields: Array<{ name: string; value: string; inline?: boolean }> = [
    { name: 'Project', value: projectName, inline: true },
    { name: 'Parts Requested', value: `${items.length}`, inline: true },
    ...(knownPrices.length > 0
      ? [
          {
            name: 'Estimated Total (Priced Items)',
            value: `$${combinedEstimate.toFixed(2)}`,
            inline: true,
          },
        ]
      : []),
    {
      name: 'Requested Items',
      value: previewLines.join('\n').slice(0, 1024),
      inline: false,
    },
  ];

  return {
    username: 'Cat Attack #451 · Scratchpad',
    allowed_mentions: { parse: [] },
    embeds: [
      {
        title: `Bulk Purchase Request (${items.length} parts)`,
        color: 0xdc2626,
        fields,
        footer: {
          text: `Requested by ${requesterDisplay} · FRC Team #451`,
        },
        timestamp,
      },
    ],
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

async function verifyFirebaseCaller(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!adminAuth) {
    res.status(503).json({
      ok: false,
      error: 'Firebase authentication verification is not configured on this server.',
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
    const decoded = await adminAuth.verifyIdToken(match[1].trim());
    if (!decoded.uid || decoded.email_verified !== true) {
      res.status(403).json({
        ok: false,
        error: 'Verified Google account is required.',
      });
      return;
    }
    req.verifiedUser = {
      uid: decoded.uid,
      email: typeof decoded.email === 'string' ? decoded.email : '',
      name: typeof decoded.name === 'string' ? decoded.name : '',
    };
    next();
  } catch {
    res.status(401).json({ ok: false, error: 'Invalid or expired authentication token.' });
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));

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
    verifyFirebaseCaller,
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

      const discordPayload = buildDiscordPayload({
        projectName,
        requestKind,
        items,
        requesterDisplay,
      });

      try {
        const discordRes = await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(discordPayload),
          signal: AbortSignal.timeout(10000),
        });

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

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
