import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { createClient } from '@supabase/supabase-js';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const SUPABASE_URL = (
  process.env.SUPABASE_URL ||
  process.env.VITE_SUPABASE_URL ||
  ''
).trim();
const SUPABASE_ANON_KEY = (
  process.env.SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  ''
).trim();

const ALLOWED_TYPES = [
  'bug',
  'feature_request',
  'ux_improvement',
  'question',
  'other'
] as const;

const ALLOWED_PRIORITIES = ['critical', 'high', 'medium', 'low'] as const;

const ALLOWED_MODULES = [
  'auth',
  'dashboard',
  'calendar',
  'payments',
  'activities',
  'teachers',
  'expenses',
  'admin_users',
  'admin_config',
  'teacher_portal',
  'student_portal',
  'socio_portal',
  'profile_avatar',
  'notifications',
  'general'
] as const;

type FeedbackType = (typeof ALLOWED_TYPES)[number];
type FeedbackPriority = (typeof ALLOWED_PRIORITIES)[number];

interface GeminiFeedbackClassification {
  type: FeedbackType;
  priority: FeedbackPriority;
  technical_summary: string;
  affected_module: string;
}

function getAiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY_NOT_CONFIGURED');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });
}

function withTimeout<T>(promise: PromiseLike<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} (${ms}ms)`));
    }, ms);
    Promise.resolve(promise).then(
      val => {
        clearTimeout(timer);
        resolve(val);
      },
      err => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function isTransientGeminiError(err: any): boolean {
  const status = Number(err?.status ?? err?.code);
  const name = String(err?.name || '').toUpperCase();
  const msg = String(err?.message || '').toUpperCase();
  return (
    status === 408 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    name === 'ABORTERROR' ||
    msg.includes('ABORT') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('HIGH DEMAND') ||
    msg.includes('DEADLINE_EXCEEDED') ||
    msg.includes('TIMEOUT') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('ECONNRESET') ||
    msg.includes('FETCH FAILED')
  );
}

function sleepMs(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function normalizeServerUserRole(rawRole?: string | null): string {
  switch ((rawRole || '').trim().toLowerCase()) {
    case 'admin':
      return 'admin';
    case 'teacher':
      return 'teacher';
    case 'student':
      return 'student';
    case 'hybrid':
      return 'hybrid';
    case 'member':
    default:
      return 'member';
  }
}

function parseFeedbackRolesConfig(rawValue?: string | null): Record<string, boolean> {
  const defaults: Record<string, boolean> = {
    member: true,
    student: true,
    teacher: true,
    hybrid: true,
    admin: true
  };
  if (!rawValue) return defaults;
  try {
    const parsed = JSON.parse(rawValue);
    if (parsed && typeof parsed === 'object') {
      const rawRoles =
        parsed.roles && typeof parsed.roles === 'object'
          ? (parsed.roles as Record<string, unknown>)
          : (parsed as Record<string, unknown>);

      const readToggle = (primary: string, ...legacyKeys: string[]): boolean => {
        if (rawRoles[primary] !== undefined) return Boolean(rawRoles[primary]);
        for (const legacy of legacyKeys) {
          if (rawRoles[legacy] !== undefined) return Boolean(rawRoles[legacy]);
        }
        return true;
      };

      return {
        member: readToggle('member', 'Socio', 'socio'),
        student: readToggle('student', 'Alumno', 'alumno'),
        teacher: readToggle('teacher', 'Monitor', 'monitor'),
        hybrid: readToggle('hybrid', 'Híbrido', 'Hibrido', 'hibrido', 'teacher_student'),
        admin: readToggle('admin', 'Admin')
      };
    }
  } catch {
    // Ignore malformed JSON and use defaults
  }
  return defaults;
}

function normalizeClassification(raw: Partial<GeminiFeedbackClassification>): GeminiFeedbackClassification {
  const type: FeedbackType = ALLOWED_TYPES.includes(raw.type as FeedbackType)
    ? (raw.type as FeedbackType)
    : 'other';

  const priority: FeedbackPriority = ALLOWED_PRIORITIES.includes(
    raw.priority as FeedbackPriority
  )
    ? (raw.priority as FeedbackPriority)
    : 'medium';

  const affectedModule =
    typeof raw.affected_module === 'string' &&
    ALLOWED_MODULES.includes(raw.affected_module as (typeof ALLOWED_MODULES)[number])
      ? raw.affected_module
      : 'general';

  const technicalSummary =
    typeof raw.technical_summary === 'string' && raw.technical_summary.trim().length > 0
      ? raw.technical_summary.trim().slice(0, 10000)
      : 'Revisa este reporte de feedback en la aplicación Triskell y corrige el comportamiento descrito manteniendo la coherencia visual y las traducciones.';

  return {
    type,
    priority,
    technical_summary: technicalSummary,
    affected_module: affectedModule
  };
}

const TAB_TO_ALLOWED_MODULE: Record<string, (typeof ALLOWED_MODULES)[number]> = {
  dashboard: 'dashboard',
  calendar: 'calendar',
  payments: 'payments',
  activities: 'activities',
  teachers: 'teachers',
  expenses: 'expenses',
  'admin-users': 'admin_users',
  'admin-config': 'admin_config',
  'admin-feedback': 'admin_config',
  'teacher-portal': 'teacher_portal',
  'teacher-students': 'teacher_portal',
  'student-portal': 'student_portal',
  'socio-portal': 'socio_portal',
  profile: 'profile_avatar'
};

function buildUnclassifiedFeedbackFallback(
  rawText: string,
  currentTab: string,
  userRole?: string
): GeminiFeedbackClassification {
  const mappedModule =
    TAB_TO_ALLOWED_MODULE[currentTab] ||
    (ALLOWED_MODULES.includes(currentTab as (typeof ALLOWED_MODULES)[number])
      ? (currentTab as (typeof ALLOWED_MODULES)[number])
      : 'general');
  const cleanText = rawText.replace(/\s+/g, ' ').trim();
  const contextParts = [
    currentTab ? `pestaña "${currentTab}"` : null,
    userRole ? `rol "${userRole}"` : null
  ]
    .filter(Boolean)
    .join(', ');

  return {
    type: 'other',
    priority: 'medium',
    technical_summary: `[${mappedModule}] Implementa o corrige la siguiente incidencia reportada${
      contextParts ? ` (${contextParts})` : ''
    }: "${cleanText}". Revisa los componentes del módulo "${mappedModule}", aplica la solución en TypeScript/Tailwind manteniendo el diseño actual y actualiza las traducciones en es/gl/en si cambia algún texto.`,
    affected_module: mappedModule
  };
}

function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, '');
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, char => `\\${char}`);
}

function getConfiguredAllowedOrigins(): Set<string> {
  const rawList = [
    process.env.CORS_ALLOWED_ORIGINS,
    process.env.ALLOWED_ORIGINS,
    process.env.APP_URL,
    process.env.VITE_APP_URL
  ]
    .filter((val): val is string => Boolean(val && val.trim()))
    .join(',');

  const origins = new Set<string>();
  for (const item of rawList.split(',')) {
    const normalized = normalizeOrigin(item);
    if (normalized && normalized !== '*') {
      origins.add(normalized);
    }
  }

  if (process.env.NODE_ENV !== 'production') {
    origins.add(`http://localhost:${PORT}`);
    origins.add(`http://127.0.0.1:${PORT}`);
  }

  return origins;
}

function isOriginAllowed(req: Request, originHeader?: string): boolean {
  if (!originHeader) return true;
  const normalizedOrigin = normalizeOrigin(originHeader);
  if (!normalizedOrigin || normalizedOrigin === 'null') return false;

  const configuredOrigins = getConfiguredAllowedOrigins();
  if (configuredOrigins.has(normalizedOrigin)) {
    return true;
  }

  // If explicit origins are configured in production, disallow unconfigured hosts even if Host header matches
  if (process.env.NODE_ENV === 'production' && configuredOrigins.size > 0) {
    return false;
  }

  const host = (req.headers.host || '').trim();
  if (host) {
    const expectedSameOrigin = `${req.protocol}://${host}`;
    if (normalizedOrigin === expectedSameOrigin) {
      return true;
    }
    if (process.env.NODE_ENV !== 'production' && normalizedOrigin === `http://${host}`) {
      return true;
    }
  }

  return false;
}

function applyApiCorsHeaders(
  req: Request,
  res: Response,
  allowedMethods = 'GET, POST, OPTIONS'
): boolean {
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  res.setHeader('Vary', 'Origin');

  if (originHeader) {
    if (!isOriginAllowed(req, originHeader)) {
      return false;
    }
    res.setHeader('Access-Control-Allow-Origin', normalizeOrigin(originHeader));
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }

  res.setHeader('Access-Control-Allow-Methods', allowedMethods);
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Requested-With, Accept'
  );
  res.setHeader('Access-Control-Max-Age', '86400');
  return true;
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

function createRateLimiter(options: {
  windowMs: number;
  max: number;
  message: string;
  keyPrefix: string;
  keyGenerator?: (req: Request) => string;
}) {
  const buckets = new Map<string, RateLimitBucket>();

  const cleanup = (now: number) => {
    for (const [k, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) {
        buckets.delete(k);
      }
    }
  };

  const cleanupTimer = setInterval(() => cleanup(Date.now()), Math.max(options.windowMs, 60_000));
  cleanupTimer.unref();

  const check = (key: string): { allowed: boolean; remaining: number; resetAt: number; retryAfterSec: number } => {
    const now = Date.now();
    if (buckets.size >= 5000) {
      cleanup(now);
      while (buckets.size >= 5000) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey === undefined) break;
        buckets.delete(oldestKey);
      }
    }

    const fullKey = `${options.keyPrefix}:${key}`;
    let bucket = buckets.get(fullKey);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(fullKey, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, options.max - bucket.count);
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    return {
      allowed: bucket.count <= options.max,
      remaining,
      resetAt: bucket.resetAt,
      retryAfterSec
    };
  };

  const middleware = (req: Request, res: Response, next: NextFunction) => {
    const rawKey = options.keyGenerator ? options.keyGenerator(req) : req.ip || req.socket.remoteAddress || 'unknown';
    const result = check(rawKey);
    res.setHeader('RateLimit-Limit', String(options.max));
    res.setHeader('RateLimit-Remaining', String(result.remaining));
    res.setHeader('RateLimit-Reset', String(Math.ceil(result.resetAt / 1000)));

    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      return res.status(429).json({ error: options.message });
    }
    next();
  };

  return { middleware, check };
}

function getMadridDateIsoServer(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const year = parts.find(p => p.type === 'year')?.value;
  const month = parts.find(p => p.type === 'month')?.value;
  const day = parts.find(p => p.type === 'day')?.value;
  if (year && month && day) {
    return `${year}-${month}-${day}`;
  }
  return date.toISOString().slice(0, 10);
}

function getSupabaseOrigin(rawUrl: string): string | null {
  if (!rawUrl) return null;
  try {
    return new URL(rawUrl).origin;
  } catch {
    return null;
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    console.warn(
      'SUPABASE_URL / VITE_SUPABASE_URL or SUPABASE_ANON_KEY / VITE_SUPABASE_ANON_KEY is not configured. /api/feedback will remain unavailable.'
    );
  }

  const supabaseOrigin = getSupabaseOrigin(SUPABASE_URL);
  const supabaseWsOrigin = supabaseOrigin ? supabaseOrigin.replace(/^http/i, 'ws') : null;

  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');

    if (process.env.NODE_ENV === 'production') {
      if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      }
      const connectSrc = [
        "'self'",
        'https://*.supabase.co',
        'wss://*.supabase.co',
        ...(supabaseOrigin ? [supabaseOrigin] : []),
        ...(supabaseWsOrigin ? [supabaseWsOrigin] : [])
      ].join(' ');
      res.setHeader(
        'Content-Security-Policy',
        [
          "default-src 'self'",
          "base-uri 'self'",
          "object-src 'none'",
          "script-src 'self'",
          "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
          "font-src 'self' data: https://fonts.gstatic.com",
          "img-src 'self' data: blob: https:",
          `connect-src ${connectSrc}`
        ].join('; ')
      );
    }
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  const generalApiLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 60,
    keyPrefix: 'api-general',
    message: 'Demasiadas peticiones. Inténtalo de nuevo en unos momentos.'
  });

  const feedbackIpLimiter = createRateLimiter({
    windowMs: 5 * 60_000,
    max: 10,
    keyPrefix: 'feedback-ip',
    message: 'Has enviado demasiados avisos seguidos. Espera unos minutos antes de volver a intentarlo.'
  });

  const feedbackUserLimiter = createRateLimiter({
    windowMs: 10 * 60_000,
    max: 5,
    keyPrefix: 'feedback-user',
    message: 'Has alcanzado el límite temporal de envíos de feedback. Inténtalo de nuevo más tarde.'
  });

  const paymentUpdateIpLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 60,
    keyPrefix: 'payment-status-ip',
    message: 'Demasiadas actualizaciones de pago seguidas. Espera unos segundos e inténtalo de nuevo.'
  });

  const paymentUpdateUserLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 45,
    keyPrefix: 'payment-status-user',
    message: 'Has alcanzado el límite temporal de actualizaciones de pago. Espera un minuto.'
  });

  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const corsOk = applyApiCorsHeaders(req, res, 'GET, POST, PATCH, OPTIONS');
    if (!corsOk) {
      return res.status(403).json({ error: 'Origen no autorizado.' });
    }
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    next();
  });

  app.use('/api', generalApiLimiter.middleware);

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'triskell-api' });
  });

  app.options(['/api/feedback', '/api/feedback/'], (req: Request, res: Response) => {
    const corsOk = applyApiCorsHeaders(req, res, 'POST, OPTIONS');
    if (!corsOk) {
      return res.status(403).json({ error: 'Origen no autorizado.' });
    }
    res.setHeader('Allow', 'POST, OPTIONS');
    return res.status(204).end();
  });

  const handlePostFeedback = async (req: Request, res: Response) => {
    const corsOk = applyApiCorsHeaders(req, res, 'POST, OPTIONS');
    if (!corsOk) {
      return res.status(403).json({ error: 'Origen no autorizado.' });
    }
    try {
      const authHeader = req.headers.authorization || '';
      const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
      const token = bearerMatch ? bearerMatch[1].trim() : '';

      if (!token) {
        return res.status(401).json({
          error: 'Debes iniciar sesión para enviar feedback.'
        });
      }

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const rawText = typeof body.rawText === 'string' ? body.rawText.trim() : '';
      const currentTab =
        typeof body.currentTab === 'string' ? body.currentTab.trim().slice(0, 64) : 'general';
      const language =
        typeof body.language === 'string' ? body.language.trim().slice(0, 8) : 'es';

      if (rawText.length < 4) {
        return res.status(400).json({
          error: 'Por favor escribe al menos 4 caracteres describiendo tu aviso o sugerencia.'
        });
      }

      if (rawText.length > 3000) {
        return res.status(400).json({
          error: 'El mensaje es demasiado largo (máximo 3000 caracteres).'
        });
      }

      if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
        return res.status(503).json({
          error: 'El servicio de autenticación y reportes no está configurado en el servidor.'
        });
      }

      const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false
        },
        global: {
          headers: {
            Authorization: `Bearer ${token}`
          }
        }
      });

      const { data: userData, error: authError } = await withTimeout(
        supabase.auth.getUser(token),
        7000,
        'Auth session verification timeout'
      );
      if (authError || !userData?.user) {
        return res.status(401).json({
          error: 'Tu sesión ha caducado o no es válida. Vuelve a iniciar sesión.'
        });
      }

      const authUser = userData.user;
      const userRate = feedbackUserLimiter.check(authUser.id);
      if (!userRate.allowed) {
        res.setHeader('Retry-After', String(userRate.retryAfterSec));
        return res.status(429).json({
          error: 'Has alcanzado el límite temporal de envíos de feedback. Inténtalo de nuevo más tarde.'
        });
      }

      const normalizedEmail = (authUser.email || '').trim().toLowerCase();

      // Load trusted profile info by auth UID (with email fallback for pre-created/incognito Socio profiles)
      const loadProfile = async () => {
        const selectCandidates = [
          'full_name, email, role, active, access, approval_status, access_status, end_date',
          'full_name, email, role, active, access',
          'full_name, email, role, active'
        ];

        for (const columns of selectCandidates) {
          const byUid = await supabase
            .from('profiles')
            .select(columns)
            .eq('id', authUser.id)
            .maybeSingle();
          if (byUid.error) {
            if (byUid.error.code === '42703') continue;
            throw byUid.error;
          }
          if (byUid.data) return byUid.data;
          break;
        }

        if (normalizedEmail) {
          for (const columns of selectCandidates) {
            const byEmail = await supabase
              .from('profiles')
              .select(columns)
              .ilike('email', escapeLikePattern(normalizedEmail))
              .maybeSingle();
            if (byEmail.error) {
              if (byEmail.error.code === '42703') continue;
              throw byEmail.error;
            }
            if (byEmail.data) return byEmail.data;
            break;
          }
        }

        return null;
      };

      let profileRow: any = null;
      try {
        profileRow = await withTimeout(
          loadProfile(),
          5000,
          'Profile lookup timeout'
        );
      } catch (profileErr) {
        console.error('Profile lookup error during /api/feedback:', profileErr);
        return res.status(503).json({
          error: 'No se pudo verificar tu perfil de usuario en este momento.'
        });
      }

      if (!profileRow) {
        return res.status(403).json({
          error: 'Tu perfil no está autorizado para enviar reportes.'
        });
      }

      const approvalStatus = String(profileRow.approval_status || '').trim().toLowerCase();
      const accessStatus = String(profileRow.access_status || '').trim().toLowerCase();
      const endDateIso =
        typeof profileRow.end_date === 'string' && profileRow.end_date.trim()
          ? profileRow.end_date.trim().slice(0, 10)
          : '';
      const todayMadridIso = getMadridDateIsoServer();
      const blockedStatuses = new Set(['pending', 'rejected', 'revoked', 'inactive']);
      const hasAccessDisabled =
        'access' in profileRow ? profileRow.access !== true : profileRow.active === false;

      if (
        hasAccessDisabled ||
        profileRow.active === false ||
        blockedStatuses.has(approvalStatus) ||
        blockedStatuses.has(accessStatus) ||
        (endDateIso && endDateIso <= todayMadridIso)
      ) {
        return res.status(403).json({
          error: 'Tu cuenta no tiene acceso activo o aprobado para enviar reportes.'
        });
      }

      const rawUserRole =
        (typeof profileRow?.role === 'string' && profileRow.role.trim()) ||
        (typeof authUser.app_metadata?.role === 'string' && authUser.app_metadata.role.trim()) ||
        'member';
      const userRole = normalizeServerUserRole(rawUserRole);
      const userName =
        (typeof profileRow?.full_name === 'string' && profileRow.full_name.trim()) ||
        (typeof authUser.user_metadata?.full_name === 'string' &&
          authUser.user_metadata.full_name.trim()) ||
        (typeof authUser.user_metadata?.name === 'string' && authUser.user_metadata.name.trim()) ||
        authUser.email?.split('@')[0] ||
        'Usuario';
      const userEmail =
        (typeof profileRow?.email === 'string' && profileRow.email.trim()) ||
        authUser.email ||
        '';

      // Verify feedback system master & role toggles from app_config
      let configRow: { is_active: any; config_value: any } | null = null;
      try {
        const configRes = await withTimeout(
          supabase
            .from('app_config')
            .select('is_active, config_value')
            .eq('config_key', 'feedback_system')
            .maybeSingle(),
          4000,
          'App config lookup timeout'
        );
        if (configRes.error) {
          console.error('Feedback config query error:', configRes.error);
          return res.status(503).json({
            error: 'No se pudo verificar la disponibilidad del sistema de feedback.'
          });
        }
        configRow = configRes.data;
      } catch (cfgQueryErr) {
        console.error('Feedback config lookup error:', cfgQueryErr);
        return res.status(503).json({
          error: 'No se pudo verificar la disponibilidad del sistema de feedback.'
        });
      }

      if (configRow) {
        const masterActive =
          configRow.is_active !== false && String(configRow.is_active).toLowerCase() !== 'false';
        if (!masterActive) {
          return res.status(403).json({
            error: 'El sistema de feedback está desactivado temporalmente por administración.'
          });
        }
        const rolesMap = parseFeedbackRolesConfig(configRow.config_value);
        if (rolesMap[userRole] === false) {
          return res.status(403).json({
            error: 'El envío de feedback no está habilitado para tu perfil de acceso.'
          });
        }
      }

      // Intentar clasificación con Gemini; si falla o no está disponible, guardar el reporte igualmente
      let structured: GeminiFeedbackClassification | null = null;
      let aiClassified = false;
      let aiWarning: string | null = null;

      let ai: GoogleGenAI | null = null;
      try {
        ai = getAiClient();
      } catch (cfgErr) {
        console.warn('Gemini API key not configured; saving feedback without AI classification:', cfgErr);
        aiWarning =
          'Tu mensaje se ha guardado correctamente, aunque la clasificación automática con IA no está disponible en este momento.';
      }

      if (ai) {
        const promptContext = [
          `Mensaje del usuario (idioma UI: ${language}, pestaña actual: ${currentTab}, rol: ${userRole}):`,
          `"""`,
          rawText,
          `"""`
        ].join('\n');

        const sharedSchemaConfig = {
          systemInstruction:
            'Eres un ingeniero de producto senior analizando reportes informales y sugerencias de usuarios de Triskell (app React + TypeScript + Tailwind + Supabase para gestión de asociación cultural: pagos, talleres, inscripciones, calendario, portales de socio/alumno/monitor y administración). Clasifica el reporte con precisión y redacta el campo technical_summary DIRECTAMENTE como un prompt completo, conciso (2 a 5 frases) y listo para copiar y pegar en Google AI Studio Build (en español). El prompt debe empezar por [modulo_afectado], indicar brevemente el contexto (pantalla/pestaña y rol del usuario), explicar exactamente qué ocurre o qué se solicita y especificar los cambios técnicos o de UI/UX a implementar y criterios de aceptación, manteniendo TypeScript, Tailwind y las traducciones es/gl/en. Sin saludos ni texto de relleno.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              type: {
                type: Type.STRING,
                enum: [...ALLOWED_TYPES],
                description:
                  'Categoría técnica del feedback: bug (fallo/error), feature_request (nueva funcionalidad), ux_improvement (mejora visual o de uso), question (duda), other (otro).'
              },
              priority: {
                type: Type.STRING,
                enum: [...ALLOWED_PRIORITIES],
                description:
                  'Urgencia: critical (bloquea acceso, pagos o datos), high (fallo importante sin bloqueo total), medium (error menor o mejora valiosa), low (sugerencia estética o consulta).'
              },
              technical_summary: {
                type: Type.STRING,
                description:
                  'Prompt técnico listo para copiar y pegar en Google AI Studio (en español, empezando por [modulo_afectado]) con el contexto, problema o mejora solicitada y los cambios concretos a implementar.'
              },
              affected_module: {
                type: Type.STRING,
                enum: [...ALLOWED_MODULES],
                description: 'Módulo de la aplicación más relacionado con el reporte.'
              }
            },
            required: ['type', 'priority', 'technical_summary', 'affected_module']
          }
        };

        const callGemini = async (
          modelName: string,
          thinkingLevel: ThinkingLevel,
          timeoutMs: number
        ) => {
          const controller = new AbortController();
          const timer = setTimeout(() => {
            controller.abort();
          }, timeoutMs);
          try {
            return await withTimeout(
              ai!.models.generateContent({
                model: modelName,
                contents: promptContext,
                config: {
                  ...sharedSchemaConfig,
                  abortSignal: controller.signal,
                  thinkingConfig: { thinkingLevel }
                }
              }),
              timeoutMs + 500,
              `Gemini ${modelName} timeout`
            );
          } catch (err: any) {
            if (controller.signal.aborted) {
              throw new Error(`Gemini ${modelName} timeout (${timeoutMs}ms)`);
            }
            throw err;
          } finally {
            clearTimeout(timer);
          }
        };

        const attemptSequence: Array<{
          model: string;
          thinkingLevel: ThinkingLevel;
          timeoutMs: number;
          backoffBeforeMs: number;
        }> = [
          {
            model: 'gemini-4-hydrogen',
            thinkingLevel: ThinkingLevel.LOW,
            timeoutMs: 25000,
            backoffBeforeMs: 0
          },
          {
            model: 'gemini-3.1-flash-lite',
            thinkingLevel: ThinkingLevel.MINIMAL,
            timeoutMs: 18000,
            backoffBeforeMs: 400
          }
        ];

        let aiResponse;
        let lastGeminiError: any = null;
        for (let i = 0; i < attemptSequence.length; i++) {
          const attempt = attemptSequence[i];
          if (attempt.backoffBeforeMs > 0) {
            await sleepMs(attempt.backoffBeforeMs);
          }
          try {
            aiResponse = await callGemini(
              attempt.model,
              attempt.thinkingLevel,
              attempt.timeoutMs
            );
            lastGeminiError = null;
            break;
          } catch (err: any) {
            lastGeminiError = err;
            const isLastAttempt = i === attemptSequence.length - 1;
            if (!isTransientGeminiError(err) || isLastAttempt) {
              break;
            }
            const nextAttempt = attemptSequence[i + 1];
            console.info(
              `${attempt.model} transient error/timeout, retrying with ${nextAttempt.model}:`,
              err?.message || err
            );
          }
        }

        if (!aiResponse) {
          console.warn(
            'Gemini classification unavailable; saving feedback without AI classification:',
            lastGeminiError?.message || lastGeminiError
          );
          aiWarning =
            'Tu mensaje se ha guardado correctamente, aunque Gemini no pudo clasificarlo automáticamente en este momento.';
        } else if (!aiResponse.text) {
          console.warn('Gemini returned empty response text; saving feedback without AI classification.');
          aiWarning =
            'Tu mensaje se ha guardado correctamente, aunque Gemini no devolvió clasificación automática.';
        } else {
          try {
            const parsedAi = JSON.parse(aiResponse.text) as Partial<GeminiFeedbackClassification>;
            structured = normalizeClassification(parsedAi);
            aiClassified = true;
          } catch (parseErr) {
            console.warn('Failed to parse Gemini JSON response; saving feedback without AI classification:', aiResponse.text, parseErr);
            aiWarning =
              'Tu mensaje se ha guardado correctamente, aunque la respuesta automática de Gemini no pudo interpretarse.';
          }
        }
      }

      if (!structured) {
        structured = buildUnclassifiedFeedbackFallback(rawText, currentTab, userRole);
      }

      const insertPayload = {
        user_id: authUser.id,
        user_name: userName,
        user_email: userEmail,
        user_role: userRole,
        type: structured.type,
        priority: structured.priority,
        status: 'pending',
        technical_summary: structured.technical_summary,
        affected_module: structured.affected_module,
        raw_text: rawText,
        current_tab: currentTab,
        language
      };

      let { data: savedRow, error: insertError } = await withTimeout(
        supabase.from('feedback_reports').insert([insertPayload]).select('*').single(),
        6000,
        'Database insert timeout'
      );

      // Si RLS permite INSERT pero restringe SELECT RETURNING a no-Admin, reintentar sin RETURNING
      if (insertError?.code === '42501') {
        const insertOnly = await withTimeout(
          supabase.from('feedback_reports').insert([insertPayload]),
          6000,
          'Database insert timeout'
        );
        if (!insertOnly.error) {
          const nowIso = new Date().toISOString();
          return res.status(201).json({
            report: {
              id: `saved-${Date.now()}`,
              ...insertPayload,
              created_at: nowIso,
              updated_at: nowIso
            },
            aiClassified,
            ...(aiWarning ? { aiWarning } : {})
          });
        }
        insertError = insertOnly.error;
      }

      if (insertError) {
        console.error('Supabase feedback_reports insert error:', insertError);
        const statusCode = insertError.code === '42501' ? 403 : 502;
        return res.status(statusCode).json({
          error:
            statusCode === 403
              ? 'No tienes permisos para enviar este reporte.'
              : 'No se pudo guardar el reporte en este momento. Inténtalo más tarde.'
        });
      }

      return res.status(201).json({
        report: savedRow,
        aiClassified,
        ...(aiWarning ? { aiWarning } : {})
      });
    } catch (err: any) {
      console.error('Error processing /api/feedback:', err);
      return res.status(500).json({
        error: 'Ha ocurrido un error interno al procesar la solicitud.'
      });
    }
  };

  app.post(['/api/feedback', '/api/feedback/'], feedbackIpLimiter.middleware, handlePostFeedback);

  app.all(['/api/feedback', '/api/feedback/'], (req: Request, res: Response) => {
    const corsOk = applyApiCorsHeaders(req, res, 'POST, OPTIONS');
    if (!corsOk) {
      return res.status(403).json({ error: 'Origen no autorizado.' });
    }
    res.setHeader('Allow', 'POST, OPTIONS');
    return res.status(405).json({
      error: 'Método no permitido en /api/feedback. Usa POST.'
    });
  });

  const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const PERIOD_MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
  const ISO_DATE_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
  const ALLOWED_PAYMENT_STATUSES = new Set([
    'paid',
    'partial',
    'pending',
    'overdue',
    'exempt',
    'cancelled'
  ]);
  const ALLOWED_PAYMENT_METHODS = new Set(['cash', 'bizum', 'transfer', 'card']);
  const ALLOWED_ATTENDANCE_VALUES = new Set(['present', 'absent', 'partial']);
  const PAYMENT_SELECT_COLUMNS =
    'id, receipt_number, student_id, activity_id, period_month, amount, payment_date, payment_method, status, collected_by_teacher, collected_by_teacher_id, notes, created_at, updated_at';

  const isValidIsoDate = (raw: string): boolean => {
    const match = ISO_DATE_PATTERN.exec(raw);
    if (!match) return false;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const dt = new Date(Date.UTC(year, month - 1, day));
    return (
      dt.getUTCFullYear() === year &&
      dt.getUTCMonth() === month - 1 &&
      dt.getUTCDate() === day
    );
  };

  app.options(['/api/payments/status', '/api/payments/status/'], (req: Request, res: Response) => {
    const corsOk = applyApiCorsHeaders(req, res, 'POST, PATCH, OPTIONS');
    if (!corsOk) {
      return res.status(403).json({ error: 'Origen no autorizado.' });
    }
    res.setHeader('Allow', 'POST, PATCH, OPTIONS');
    return res.status(204).end();
  });

  const handleUpdateSettlementPaymentStatus = async (req: Request, res: Response) => {
    const corsOk = applyApiCorsHeaders(req, res, 'POST, PATCH, OPTIONS');
    if (!corsOk) {
      return res.status(403).json({ error: 'Origen no autorizado.' });
    }

    try {
      const authHeader = req.headers.authorization || '';
      const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
      const token = bearerMatch ? bearerMatch[1].trim() : '';

      if (!token) {
        return res.status(401).json({
          error: 'Debes iniciar sesión para actualizar el estado del pago.'
        });
      }

      if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
        return res.status(503).json({
          error: 'El servicio de base de datos no está configurado en el servidor.'
        });
      }

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const studentId = typeof body.studentId === 'string' ? body.studentId.trim() : '';
      const activityId = typeof body.activityId === 'string' ? body.activityId.trim() : '';
      const rawPaymentId = typeof body.paymentId === 'string' ? body.paymentId.trim() : '';
      const rawSessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
      const status = typeof body.status === 'string' ? body.status.trim().toLowerCase() : '';
      const paymentMethod =
        typeof body.paymentMethod === 'string' && body.paymentMethod.trim()
          ? body.paymentMethod.trim().toLowerCase()
          : 'cash';
      const rawPaymentDate =
        typeof body.paymentDate === 'string' ? body.paymentDate.trim().slice(0, 10) : '';
      const rawPeriodMonth =
        typeof body.periodMonth === 'string' ? body.periodMonth.trim() : '';
      const collectedByTeacher =
        typeof body.collectedByTeacher === 'boolean' ? body.collectedByTeacher : true;
      const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';
      const rawAttendance =
        typeof body.attendance === 'string' ? body.attendance.trim().toLowerCase() : '';

      if (!UUID_PATTERN.test(studentId) || !UUID_PATTERN.test(activityId)) {
        return res.status(400).json({
          error: 'Identificador de alumno o actividad no válido.'
        });
      }

      if (rawPaymentId && !UUID_PATTERN.test(rawPaymentId)) {
        return res.status(400).json({
          error: 'Identificador de pago no válido.'
        });
      }

      if (rawSessionId && !UUID_PATTERN.test(rawSessionId)) {
        return res.status(400).json({
          error: 'Identificador de sesión no válido.'
        });
      }

      if (!ALLOWED_PAYMENT_STATUSES.has(status)) {
        return res.status(400).json({
          error: 'Estado de pago no permitido.'
        });
      }

      if (!ALLOWED_PAYMENT_METHODS.has(paymentMethod)) {
        return res.status(400).json({
          error: 'Método de pago no permitido.'
        });
      }

      if (rawAttendance && !ALLOWED_ATTENDANCE_VALUES.has(rawAttendance)) {
        return res.status(400).json({
          error: 'Valor de asistencia no permitido.'
        });
      }

      const rawAmount = Number(body.amount);
      if (!Number.isFinite(rawAmount) || rawAmount < 0 || rawAmount > 100000) {
        return res.status(400).json({
          error: 'Introduce un importe válido.'
        });
      }
      const roundedAmount = Math.round(rawAmount * 100) / 100;
      const isZeroAllowed = status === 'exempt' || status === 'cancelled';
      if (!isZeroAllowed && roundedAmount <= 0) {
        return res.status(400).json({
          error: 'El importe debe ser mayor que 0 € para este estado de pago.'
        });
      }

      if (rawPaymentDate && !isValidIsoDate(rawPaymentDate)) {
        return res.status(400).json({
          error: 'Formato de fecha de pago no válido (usa YYYY-MM-DD).'
        });
      }

      const todayIso = getMadridDateIsoServer();
      const isPaidOrPartial = status === 'paid' || status === 'partial';
      const resolvedPaymentDate = rawPaymentDate || (isPaidOrPartial ? todayIso : '');
      const resolvedPeriodMonth = rawPeriodMonth || (resolvedPaymentDate ? resolvedPaymentDate.slice(0, 7) : todayIso.slice(0, 7));

      if (!PERIOD_MONTH_PATTERN.test(resolvedPeriodMonth)) {
        return res.status(400).json({
          error: 'El período contable debe tener formato YYYY-MM.'
        });
      }

      const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false
        },
        global: {
          headers: {
            Authorization: `Bearer ${token}`
          }
        }
      });

      const { data: userData, error: authError } = await withTimeout(
        supabase.auth.getUser(token),
        7000,
        'Auth session verification timeout'
      );
      if (authError || !userData?.user) {
        return res.status(401).json({
          error: 'Tu sesión ha caducado o no es válida. Vuelve a iniciar sesión.'
        });
      }

      const authUser = userData.user;
      const userRate = paymentUpdateUserLimiter.check(authUser.id);
      if (!userRate.allowed) {
        res.setHeader('Retry-After', String(userRate.retryAfterSec));
        return res.status(429).json({
          error: 'Has alcanzado el límite temporal de actualizaciones de pago. Espera un minuto.'
        });
      }

      const normalizedEmail = (authUser.email || '').trim().toLowerCase();
      const loadProfile = async () => {
        const selectCandidates = [
          'id, full_name, email, role, teacher_id, active, access, approval_status, access_status, end_date',
          'id, full_name, email, role, active, access',
          'id, full_name, email, role, active'
        ];
        for (const columns of selectCandidates) {
          const byUid = await supabase
            .from('profiles')
            .select(columns)
            .eq('id', authUser.id)
            .maybeSingle();
          if (byUid.error) {
            if (byUid.error.code === '42703') continue;
            throw byUid.error;
          }
          if (byUid.data) return byUid.data;
          break;
        }
        if (normalizedEmail) {
          for (const columns of selectCandidates) {
            const byEmail = await supabase
              .from('profiles')
              .select(columns)
              .ilike('email', escapeLikePattern(normalizedEmail))
              .maybeSingle();
            if (byEmail.error) {
              if (byEmail.error.code === '42703') continue;
              throw byEmail.error;
            }
            if (byEmail.data) return byEmail.data;
            break;
          }
        }
        return null;
      };

      const profileRow: any = await withTimeout(loadProfile(), 5000, 'Profile lookup timeout');
      if (!profileRow) {
        return res.status(403).json({
          error: 'Tu perfil no está autorizado para gestionar cobros.'
        });
      }

      const approvalStatus = String(profileRow.approval_status || '').trim().toLowerCase();
      const accessStatus = String(profileRow.access_status || '').trim().toLowerCase();
      const endDateIso =
        typeof profileRow.end_date === 'string' && profileRow.end_date.trim()
          ? profileRow.end_date.trim().slice(0, 10)
          : '';
      const blockedStatuses = new Set(['pending', 'rejected', 'revoked', 'inactive']);
      const hasAccessDisabled =
        'access' in profileRow ? profileRow.access !== true : profileRow.active === false;

      if (
        hasAccessDisabled ||
        profileRow.active === false ||
        blockedStatuses.has(approvalStatus) ||
        blockedStatuses.has(accessStatus) ||
        (endDateIso && endDateIso <= todayIso)
      ) {
        return res.status(403).json({
          error: 'Tu cuenta no tiene acceso activo para gestionar cobros.'
        });
      }

      const rawUserRole =
        (typeof profileRow?.role === 'string' && profileRow.role.trim()) ||
        (typeof authUser.app_metadata?.role === 'string' && authUser.app_metadata.role.trim()) ||
        'member';
      const userRole = normalizeServerUserRole(rawUserRole);
      if (userRole !== 'admin' && userRole !== 'teacher' && userRole !== 'hybrid') {
        return res.status(403).json({
          error: 'Solo administradores y profesores asignados pueden actualizar pagos.'
        });
      }

      const [activityRes, studentRes] = await Promise.all([
        withTimeout(
          supabase
            .from('activities')
            .select('id, name, teacher_id')
            .eq('id', activityId)
            .maybeSingle(),
          5000,
          'Activity lookup timeout'
        ),
        withTimeout(
          supabase
            .from('students')
            .select('id, name')
            .eq('id', studentId)
            .maybeSingle(),
          5000,
          'Student lookup timeout'
        )
      ]);

      if (activityRes.error) throw activityRes.error;
      if (studentRes.error) throw studentRes.error;
      if (!activityRes.data) {
        return res.status(404).json({ error: 'Actividad no encontrada.' });
      }
      if (!studentRes.data) {
        return res.status(404).json({ error: 'Alumno no encontrado.' });
      }

      if (userRole !== 'admin') {
        let callerTeacherId =
          typeof profileRow.teacher_id === 'string' ? profileRow.teacher_id.trim() : '';
        if (!callerTeacherId && normalizedEmail) {
          const teacherRes = await withTimeout(
            supabase
              .from('teachers')
              .select('id')
              .ilike('email', escapeLikePattern(normalizedEmail))
              .maybeSingle(),
            5000,
            'Teacher lookup timeout'
          );
          if (teacherRes.error) throw teacherRes.error;
          callerTeacherId = teacherRes.data?.id || '';
        }

        if (!callerTeacherId || activityRes.data.teacher_id !== callerTeacherId) {
          return res.status(403).json({
            error: 'No tienes permisos para modificar pagos de una actividad que no impartes.'
          });
        }
      }

      if (rawSessionId) {
        const sessionRes = await withTimeout(
          supabase
            .from('class_sessions')
            .select('id, activity_id, is_closed')
            .eq('id', rawSessionId)
            .maybeSingle(),
          5000,
          'Session lookup timeout'
        );
        if (sessionRes.error) throw sessionRes.error;
        if (!sessionRes.data || sessionRes.data.activity_id !== activityId) {
          return res.status(400).json({
            error: 'La sesión seleccionada no corresponde con la actividad.'
          });
        }
        if (sessionRes.data.is_closed) {
          return res.status(409).json({
            error: 'La sesión está cerrada y no permite modificar pagos.'
          });
        }
      }

      const finalAmount = isZeroAllowed ? 0 : roundedAmount;
      const collectedByTeacherId = collectedByTeacher
        ? activityRes.data.teacher_id || null
        : null;
      const nowIso = new Date().toISOString();

      let savedPaymentRow: any = null;
      let wasCreated = false;

      if (rawPaymentId) {
        const existingRes = await withTimeout(
          supabase
            .from('payments')
            .select('id, student_id, activity_id, payment_date')
            .eq('id', rawPaymentId)
            .maybeSingle(),
          5000,
          'Existing payment lookup timeout'
        );
        if (existingRes.error) throw existingRes.error;
        if (
          !existingRes.data ||
          existingRes.data.student_id !== studentId ||
          existingRes.data.activity_id !== activityId
        ) {
          return res.status(404).json({
            error: 'No se encontró el recibo de pago para este alumno y actividad.'
          });
        }

        const updatePayload: Record<string, unknown> = {
          status,
          amount: finalAmount,
          payment_method: paymentMethod,
          payment_date: resolvedPaymentDate || existingRes.data.payment_date || null,
          period_month: resolvedPeriodMonth,
          collected_by_teacher: collectedByTeacher,
          collected_by_teacher_id: collectedByTeacherId,
          notes: notes || null,
          updated_at: nowIso
        };

        const updateRes = await withTimeout(
          supabase
            .from('payments')
            .update(updatePayload)
            .eq('id', rawPaymentId)
            .select(PAYMENT_SELECT_COLUMNS)
            .single(),
          6000,
          'Payment update timeout'
        );
        if (updateRes.error) {
          const statusCode = updateRes.error.code === '42501' ? 403 : 502;
          return res.status(statusCode).json({
            error:
              statusCode === 403
                ? 'No tienes permisos para actualizar este pago.'
                : 'No se pudo actualizar el pago.'
          });
        }
        savedPaymentRow = updateRes.data;
      } else {
        let insertRes: any = null;
        for (let attempt = 0; attempt < 4; attempt++) {
          const randomDigits = String(crypto.randomInt(100000, 1000000));
          const receiptNumber = `REC-${resolvedPeriodMonth.replace('-', '')}-${randomDigits}`;
          const insertPayload = {
            receipt_number: receiptNumber,
            student_id: studentId,
            activity_id: activityId,
            period_month: resolvedPeriodMonth,
            amount: finalAmount,
            payment_date: resolvedPaymentDate || null,
            payment_method: paymentMethod,
            status,
            collected_by_teacher: collectedByTeacher,
            collected_by_teacher_id: collectedByTeacherId,
            notes: notes || null
          };

          insertRes = await withTimeout(
            supabase
              .from('payments')
              .insert([insertPayload])
              .select(PAYMENT_SELECT_COLUMNS)
              .single(),
            6000,
            'Payment insert timeout'
          );
          if (!insertRes.error || insertRes.error.code !== '23505') {
            break;
          }
        }
        if (insertRes?.error) {
          const statusCode = insertRes.error.code === '42501' ? 403 : 502;
          return res.status(statusCode).json({
            error:
              statusCode === 403
                ? 'No tienes permisos para registrar este pago.'
                : 'No se pudo registrar el pago.'
          });
        }
        savedPaymentRow = insertRes?.data;
        wasCreated = true;
      }

      let attendanceSynced = false;
      if (rawSessionId && savedPaymentRow?.id) {
        const attLookup = await withTimeout(
          supabase
            .from('session_attendances')
            .select('id, attendance')
            .eq('session_id', rawSessionId)
            .eq('student_id', studentId)
            .maybeSingle(),
          5000,
          'Session attendance lookup timeout'
        );
        if (!attLookup.error) {
          if (attLookup.data?.id) {
            const attUpdate = await withTimeout(
              supabase
                .from('session_attendances')
                .update({
                  paid: isPaidOrPartial,
                  paid_amount: isPaidOrPartial ? finalAmount : 0,
                  payment_method: paymentMethod,
                  payment_id: savedPaymentRow.id,
                  updated_at: nowIso
                })
                .eq('id', attLookup.data.id),
              5000,
              'Session attendance update timeout'
            );
            attendanceSynced = !attUpdate.error;
          } else {
            const attInsert = await withTimeout(
              supabase
                .from('session_attendances')
                .insert([
                  {
                    session_id: rawSessionId,
                    student_id: studentId,
                    attendance: rawAttendance || 'present',
                    paid: isPaidOrPartial,
                    paid_amount: isPaidOrPartial ? finalAmount : 0,
                    payment_method: paymentMethod,
                    payment_id: savedPaymentRow.id
                  }
                ]),
              5000,
              'Session attendance insert timeout'
            );
            attendanceSynced = !attInsert.error;
          }
        }
      }

      return res.status(wasCreated ? 201 : 200).json({
        payment: savedPaymentRow,
        studentName: studentRes.data.name,
        activityName: activityRes.data.name,
        attendanceSynced
      });
    } catch (err: any) {
      console.error('Error processing /api/payments/status:', err);
      return res.status(500).json({
        error: 'Ha ocurrido un error interno al actualizar el estado del pago.'
      });
    }
  };

  app.post(
    ['/api/payments/status', '/api/payments/status/'],
    paymentUpdateIpLimiter.middleware,
    handleUpdateSettlementPaymentStatus
  );
  app.patch(
    ['/api/payments/status', '/api/payments/status/'],
    paymentUpdateIpLimiter.middleware,
    handleUpdateSettlementPaymentStatus
  );

  app.all(['/api/payments/status', '/api/payments/status/'], (req: Request, res: Response) => {
    const corsOk = applyApiCorsHeaders(req, res, 'POST, PATCH, OPTIONS');
    if (!corsOk) {
      return res.status(403).json({ error: 'Origen no autorizado.' });
    }
    res.setHeader('Allow', 'POST, PATCH, OPTIONS');
    return res.status(405).json({
      error: 'Método no permitido en /api/payments/status. Usa POST o PATCH.'
    });
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Endpoint no encontrado.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response, next: NextFunction) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        next();
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch(err => {
  console.error('Fatal error starting server:', err);
  process.exit(1);
});
