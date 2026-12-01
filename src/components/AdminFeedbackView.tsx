import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bug,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  HelpCircle,
  Inbox,
  Lightbulb,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  User
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { normalizeUserRole, ROLE_I18N_KEY_MAP } from '../lib/authRole';
import { createTranslator, translate, TranslationKey } from '../lib/i18n';
import { ConfirmModal } from './ConfirmModal';
import {
  FeedbackReport,
  FeedbackReportPriority,
  FeedbackReportStatus,
  FeedbackReportType,
  UserRole
} from '../types';

const PRIORITY_RANK: Record<FeedbackReportPriority, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3
};

const STATUS_RANK: Record<FeedbackReportStatus, number> = {
  pending: 0,
  in_review: 1,
  resolved: 2,
  deleted: 3
};

const PRIORITY_OPTIONS: Array<{
  value: FeedbackReportPriority;
  activeClass: string;
  inactiveClass: string;
}> = [
  {
    value: 'critical',
    activeClass: 'bg-rose-600 text-white border-rose-700 shadow-xs',
    inactiveClass:
      'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-transparent hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:text-rose-700 dark:hover:text-rose-300'
  },
  {
    value: 'high',
    activeClass: 'bg-amber-500 text-white border-amber-600 shadow-xs',
    inactiveClass:
      'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-transparent hover:bg-amber-50 dark:hover:bg-amber-950/30 hover:text-amber-700 dark:hover:text-amber-300'
  },
  {
    value: 'medium',
    activeClass: 'bg-sky-600 text-white border-sky-700 shadow-xs',
    inactiveClass:
      'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-transparent hover:bg-sky-50 dark:hover:bg-sky-950/30 hover:text-sky-700 dark:hover:text-sky-300'
  },
  {
    value: 'low',
    activeClass: 'bg-slate-600 text-white border-slate-700 shadow-xs',
    inactiveClass:
      'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-transparent hover:bg-slate-200 dark:hover:bg-slate-700'
  }
];

const STATUS_OPTIONS: Array<{
  value: FeedbackReportStatus;
  icon: React.ComponentType<{ className?: string }>;
  activeClass: string;
  inactiveClass: string;
}> = [
  {
    value: 'pending',
    icon: Clock,
    activeClass: 'bg-amber-500 text-white border-amber-600 shadow-xs',
    inactiveClass:
      'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-transparent hover:bg-amber-50 dark:hover:bg-amber-950/30 hover:text-amber-700 dark:hover:text-amber-300'
  },
  {
    value: 'in_review',
    icon: Eye,
    activeClass: 'bg-indigo-600 text-white border-indigo-700 shadow-xs',
    inactiveClass:
      'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-transparent hover:bg-indigo-50 dark:hover:bg-indigo-950/30 hover:text-indigo-700 dark:hover:text-indigo-300'
  },
  {
    value: 'resolved',
    icon: CheckCircle2,
    activeClass: 'bg-emerald-600 text-white border-emerald-700 shadow-xs',
    inactiveClass:
      'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-transparent hover:bg-emerald-50 dark:hover:bg-emerald-950/30 hover:text-emerald-700 dark:hover:text-emerald-300'
  },
  {
    value: 'deleted',
    icon: Trash2,
    activeClass: 'bg-rose-600 text-white border-rose-700 shadow-xs',
    inactiveClass:
      'bg-slate-100 dark:bg-slate-800 text-rose-600 dark:text-rose-400 border-transparent hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:text-rose-700 dark:hover:text-rose-300'
  }
];

export const AdminFeedbackView: React.FC = () => {
  const { currentRole, currentUser, language } = useAuth();
  const t = useMemo(() => createTranslator(language), [language]);

  const PAGE_SIZE = 50;
  const [reports, setReports] = useState<FeedbackReport[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const fetchSeqRef = useRef(0);

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | FeedbackReportStatus>('pending');
  const [priorityFilter, setPriorityFilter] = useState<'all' | FeedbackReportPriority>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | FeedbackReportType>('all');
  const [reportPendingDelete, setReportPendingDelete] = useState<FeedbackReport | null>(null);
  const [copiedReportId, setCopiedReportId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const isAdmin = currentRole === UserRole.Admin && currentUser?.role === UserRole.Admin;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const getDisplayPromptText = (report: FeedbackReport): string => {
    const rawSummary = report.technical_summary?.trim() || '';
    const rawMessage = report.raw_text?.replace(/\s+/g, ' ').trim() || '';
    if (!rawSummary) return rawMessage;

    const mod = report.affected_module || 'general';
    const legacyPrefix = `[${mod}] `;
    if (
      rawMessage &&
      rawSummary.startsWith(legacyPrefix) &&
      !rawSummary.startsWith(`${legacyPrefix}Implementa o corrige`)
    ) {
      const summaryBody = rawSummary.slice(legacyPrefix.length).trim();
      if (
        summaryBody.length >= 120 &&
        rawMessage.length > summaryBody.length &&
        rawMessage.startsWith(summaryBody)
      ) {
        const contextParts = [
          report.current_tab ? `pestaña "${report.current_tab}"` : null,
          report.user_role ? `rol "${report.user_role}"` : null
        ]
          .filter(Boolean)
          .join(', ');
        return `[${mod}] Implementa o corrige la siguiente incidencia reportada${
          contextParts ? ` (${contextParts})` : ''
        }: "${rawMessage}". Revisa los componentes del módulo "${mod}", aplica la solución en TypeScript/Tailwind manteniendo el diseño actual y actualiza las traducciones en es/gl/en si cambia algún texto.`;
      }
    }

    return rawSummary;
  };

  const handleCopyPrompt = async (report: FeedbackReport) => {
    const promptText = getDisplayPromptText(report);
    if (!promptText) return;

    let copied = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(promptText);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = promptText;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setCopiedReportId(report.id);
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedReportId(prev => (prev === report.id ? null : prev));
      }, 2000);
    }
  };

  const loadReports = useCallback(async (offset = 0, append = false) => {
    const seq = ++fetchSeqRef.current;

    if (!isAdmin) {
      setIsLoading(false);
      setIsLoadingMore(false);
      return;
    }

    if (append) {
      setIsLoadingMore(true);
    } else {
      setIsLoading(true);
    }
    setErrorMsg(null);
    try {
      const { data, error } = await supabase
        .from('feedback_reports')
        .select(
          'id, user_id, user_name, user_email, user_role, type, priority, status, technical_summary, affected_module, raw_text, current_tab, language, admin_notes, created_at, updated_at'
        )
        .order('created_at', { ascending: false })
        .range(offset, offset + PAGE_SIZE);

      if (seq !== fetchSeqRef.current) return;

      if (error) {
        if (error.code === '42P01' || error.message?.includes('feedback_reports')) {
          setErrorMsg(translate(language, 'adminFeedback.tableMissingNotice'));
        } else {
          setErrorMsg(`${error.message} (${error.code || 'RLS'})`);
        }
        if (!append) {
          setReports([]);
          setHasMore(false);
        }
      } else {
        const fetchedRows = (data || []) as FeedbackReport[];
        const nextHasMore = fetchedRows.length > PAGE_SIZE;
        const pageSlice = nextHasMore ? fetchedRows.slice(0, PAGE_SIZE) : fetchedRows;
        setHasMore(nextHasMore);
        setReports(prev => {
          if (!append) return pageSlice;
          const seen = new Set(prev.map(item => item.id));
          return [...prev, ...pageSlice.filter(item => !seen.has(item.id))];
        });
      }
    } catch (err: any) {
      if (seq !== fetchSeqRef.current) return;
      setErrorMsg(err?.message || translate(language, 'adminFeedback.loadError'));
    } finally {
      if (seq === fetchSeqRef.current) {
        setIsLoading(false);
        setIsLoadingMore(false);
      }
    }
  }, [isAdmin, language]);

  useEffect(() => {
    void loadReports(0, false);
  }, [loadReports]);

  const handleLoadMore = () => {
    if (isLoading || isLoadingMore || !hasMore) return;
    void loadReports(reports.length, true);
  };

  const handleStatusChange = async (reportId: string, nextStatus: FeedbackReportStatus) => {
    setUpdatingId(reportId);
    setErrorMsg(null);

    const previous = reports;
    const nowIso = new Date().toISOString();
    setReports(prev =>
      prev.map(r =>
        r.id === reportId
          ? { ...r, status: nextStatus, updated_at: nowIso }
          : r
      )
    );

    try {
      const { data, error } = await supabase
        .from('feedback_reports')
        .update({
          status: nextStatus,
          updated_at: nowIso
        })
        .eq('id', reportId)
        .select('updated_at')
        .maybeSingle();

      if (error) {
        setReports(previous);
        setErrorMsg(`${error.message} (${error.code || 'RLS'})`);
      } else if (data?.updated_at) {
        setReports(prev =>
          prev.map(r => (r.id === reportId ? { ...r, updated_at: data.updated_at } : r))
        );
      }
    } catch (err: any) {
      setReports(previous);
      setErrorMsg(err?.message || t('adminFeedback.updateStatusError'));
    } finally {
      setUpdatingId(null);
    }
  };

  const handlePriorityChange = async (
    reportId: string,
    nextPriority: FeedbackReportPriority
  ) => {
    if (!isAdmin) return;
    setUpdatingId(reportId);
    setErrorMsg(null);

    const previous = reports;
    const nowIso = new Date().toISOString();
    setReports(prev =>
      prev.map(r =>
        r.id === reportId
          ? { ...r, priority: nextPriority, updated_at: nowIso }
          : r
      )
    );

    try {
      const { data, error } = await supabase
        .from('feedback_reports')
        .update({
          priority: nextPriority,
          updated_at: nowIso
        })
        .eq('id', reportId)
        .select('updated_at')
        .maybeSingle();

      if (error) {
        setReports(previous);
        setErrorMsg(`${error.message} (${error.code || 'RLS'})`);
      } else if (data?.updated_at) {
        setReports(prev =>
          prev.map(r => (r.id === reportId ? { ...r, updated_at: data.updated_at } : r))
        );
      }
    } catch (err: any) {
      setReports(previous);
      setErrorMsg(err?.message || t('adminFeedback.updatePriorityError'));
    } finally {
      setUpdatingId(null);
    }
  };

  const sortedAndFilteredReports = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();

    return reports
      .filter(r => {
        if (statusFilter === 'deleted') {
          if (r.status !== 'deleted') return false;
        } else {
          if (r.status === 'deleted') return false;
          if (statusFilter !== 'all' && r.status !== statusFilter) return false;
        }
        if (priorityFilter !== 'all' && r.priority !== priorityFilter) return false;
        if (typeFilter !== 'all' && r.type !== typeFilter) return false;
        if (!q) return true;
        return (
          r.technical_summary.toLowerCase().includes(q) ||
          r.raw_text.toLowerCase().includes(q) ||
          (r.user_name || '').toLowerCase().includes(q) ||
          (r.user_email || '').toLowerCase().includes(q) ||
          (r.affected_module || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const pDiff = (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);
        if (pDiff !== 0) return pDiff;
        const sDiff = (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9);
        if (sDiff !== 0) return sDiff;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });
  }, [reports, searchTerm, statusFilter, priorityFilter, typeFilter]);

  const stats = useMemo(() => {
    const activeReports = reports.filter(r => r.status !== 'deleted');
    return {
      total: activeReports.length,
      highPriority: activeReports.filter(
        r => (r.priority === 'critical' || r.priority === 'high') && r.status !== 'resolved'
      ).length,
      pending: activeReports.filter(r => r.status === 'pending').length,
      inReview: activeReports.filter(r => r.status === 'in_review').length,
      resolved: activeReports.filter(r => r.status === 'resolved').length
    };
  }, [reports]);

  if (!isAdmin) {
    return (
      <div className="rounded-3xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-8 text-center">
        <ShieldAlert className="h-10 w-10 text-rose-600 dark:text-rose-400 mx-auto mb-3" />
        <h2 className="text-base font-black text-rose-900 dark:text-rose-100">
          {t('adminFeedback.restrictedTitle')}
        </h2>
        <p className="text-xs text-rose-700 dark:text-rose-300 mt-1">
          {t('adminFeedback.restrictedDescription')}
        </p>
      </div>
    );
  }

  const getPriorityTextStyle = (priority: FeedbackReportPriority) => {
    switch (priority) {
      case 'critical':
        return 'text-rose-600 dark:text-rose-400';
      case 'high':
        return 'text-amber-700 dark:text-amber-300';
      case 'medium':
        return 'text-sky-700 dark:text-sky-300';
      case 'low':
        return 'text-slate-600 dark:text-slate-300';
    }
  };

  const getTypeIcon = (type: FeedbackReportType) => {
    switch (type) {
      case 'bug':
        return <Bug className="h-3.5 w-3.5 text-rose-500" />;
      case 'feature_request':
        return <Lightbulb className="h-3.5 w-3.5 text-amber-500" />;
      case 'ux_improvement':
        return <Sparkles className="h-3.5 w-3.5 text-indigo-500" />;
      case 'question':
        return <HelpCircle className="h-3.5 w-3.5 text-sky-500" />;
      default:
        return <MessageSquareText className="h-3.5 w-3.5 text-slate-500" />;
    }
  };

  const getModuleLabel = (moduleKey: string) => {
    const key = `adminFeedback.modules.${moduleKey}` as TranslationKey;
    const translated = t(key);
    return translated === key ? moduleKey : translated;
  };

  const formatTimestamp = (iso?: string | null) => {
    if (!iso) return '—';
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) return iso;
    try {
      const intlLocale =
        language === 'en' ? 'en-GB' : language === 'gl' ? 'gl-ES' : 'es-ES';
      return new Intl.DateTimeFormat(intlLocale, {
        dateStyle: 'medium',
        timeStyle: 'short'
      }).format(parsed);
    } catch {
      return iso;
    }
  };

  return (
    <div className="space-y-6">
      {/* Cabecera */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xs">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <Inbox className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-black text-slate-900 dark:text-white">
                {t('adminFeedback.title')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t('adminFeedback.subtitle')}
              </p>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadReports(0, false)}
          disabled={isLoading}
          className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 transition min-h-[44px] sm:min-h-[38px] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>{t('adminFeedback.refresh')}</span>
        </button>
      </div>

      {/* Tarjetas de Estadísticas */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
            {t('adminFeedback.stats.total')}
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">{stats.total}</div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-rose-200/80 dark:border-rose-900/50 p-3.5">
          <div className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
            {t('adminFeedback.stats.highPriority')}
          </div>
          <div className="text-2xl font-black text-rose-600 dark:text-rose-400 mt-1 tabular-nums">
            {stats.highPriority}
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-amber-200/80 dark:border-amber-900/50 p-3.5">
          <div className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
            {t('adminFeedback.stats.pending')}
          </div>
          <div className="text-2xl font-black text-amber-600 dark:text-amber-400 mt-1 tabular-nums">
            {stats.pending}
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-indigo-200/80 dark:border-indigo-900/50 p-3.5">
          <div className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400">
            {t('adminFeedback.stats.inReview')}
          </div>
          <div className="text-2xl font-black text-indigo-600 dark:text-indigo-400 mt-1 tabular-nums">
            {stats.inReview}
          </div>
        </div>
        <div className="col-span-2 sm:col-span-1 rounded-2xl bg-white dark:bg-slate-900 border border-emerald-200/80 dark:border-emerald-900/50 p-3.5">
          <div className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
            {t('adminFeedback.stats.resolved')}
          </div>
          <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
            {stats.resolved}
          </div>
        </div>
      </div>

      {/* Filtros */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 sm:p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        <div className="relative sm:col-span-2 lg:col-span-1">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            placeholder={t('adminFeedback.filters.searchPlaceholder')}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-emerald-500 min-h-[42px] sm:min-h-0"
          />
        </div>

        <select
          value={statusFilter}
          onChange={e => setStatusFilter(e.target.value as 'all' | FeedbackReportStatus)}
          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-emerald-500 min-h-[42px] sm:min-h-0"
        >
          <option value="all">{t('adminFeedback.filters.allStatuses')}</option>
          <option value="pending">{t('adminFeedback.statuses.pending')}</option>
          <option value="in_review">{t('adminFeedback.statuses.in_review')}</option>
          <option value="resolved">{t('adminFeedback.statuses.resolved')}</option>
          <option value="deleted">{t('adminFeedback.filters.deletedStatus')}</option>
        </select>

        <select
          value={priorityFilter}
          onChange={e => setPriorityFilter(e.target.value as 'all' | FeedbackReportPriority)}
          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-emerald-500 min-h-[42px] sm:min-h-0"
        >
          <option value="all">{t('adminFeedback.filters.allPriorities')}</option>
          <option value="critical">{t('adminFeedback.priorities.critical')}</option>
          <option value="high">{t('adminFeedback.priorities.high')}</option>
          <option value="medium">{t('adminFeedback.priorities.medium')}</option>
          <option value="low">{t('adminFeedback.priorities.low')}</option>
        </select>

        <select
          value={typeFilter}
          onChange={e => setTypeFilter(e.target.value as 'all' | FeedbackReportType)}
          className="w-full sm:col-span-2 lg:col-span-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-emerald-500 min-h-[42px] sm:min-h-0"
        >
          <option value="all">{t('adminFeedback.filters.allTypes')}</option>
          <option value="bug">{t('adminFeedback.types.bug')}</option>
          <option value="feature_request">{t('adminFeedback.types.feature_request')}</option>
          <option value="ux_improvement">{t('adminFeedback.types.ux_improvement')}</option>
          <option value="question">{t('adminFeedback.types.question')}</option>
          <option value="other">{t('adminFeedback.types.other')}</option>
        </select>
      </div>

      {/* Banner de error si falta la tabla o falla RLS */}
      {errorMsg && (
        <div className="rounded-2xl border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 p-4 flex items-start gap-3 text-xs text-rose-800 dark:text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Listado de reportes ordenados por prioridad */}
      {isLoading ? (
        <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center">
          <Loader2 className="h-6 w-6 animate-spin text-emerald-600 mx-auto mb-2" />
          <p className="text-xs font-semibold text-slate-500">{t('adminFeedback.loading')}</p>
        </div>
      ) : sortedAndFilteredReports.length === 0 ? (
        <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center">
          <Inbox className="h-10 w-10 text-slate-300 dark:text-slate-700 mx-auto mb-3" />
          <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">
            {t('adminFeedback.labels.emptyTitle')}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
            {t('adminFeedback.labels.emptyDescription')}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {sortedAndFilteredReports.map(report => {
            const isUpdating = updatingId === report.id;
            return (
              <div
                key={report.id}
                className={`rounded-2xl border bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-xs transition ${
                  report.status === 'resolved'
                    ? 'border-slate-200/70 dark:border-slate-800/70 opacity-85'
                    : report.priority === 'critical'
                    ? 'border-rose-300 dark:border-rose-900/70'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="flex-1 space-y-2.5 min-w-0">
                    {/* Metadatos y fechas sin encapsulado redundante */}
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                        <span className={`font-extrabold ${getPriorityTextStyle(report.priority)}`}>
                          {t(`adminFeedback.priorities.${report.priority}` as TranslationKey)}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                        <span className="inline-flex items-center gap-1 font-bold text-slate-800 dark:text-slate-100">
                          {getTypeIcon(report.type)}
                          <span>{t(`adminFeedback.types.${report.type}` as TranslationKey)}</span>
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                        <span className="font-mono font-semibold text-indigo-700 dark:text-indigo-300">
                          {getModuleLabel(report.affected_module)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                          <span>{t('adminFeedback.labels.createdAtLabel')}</span>
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            {formatTimestamp(report.created_at)}
                          </span>
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5 text-indigo-500 dark:text-indigo-400 shrink-0" />
                          <span>{t('adminFeedback.labels.updatedAtLabel')}</span>
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            {formatTimestamp(report.updated_at || report.created_at)}
                          </span>
                        </span>
                      </div>
                    </div>

                    {/* Prompt técnico listo para copiar en Google AI Studio */}
                    <div className="rounded-xl bg-indigo-50/55 dark:bg-indigo-950/25 p-3">
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                          {t('adminFeedback.labels.technicalSummary')}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyPrompt(report)}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition shrink-0 cursor-pointer min-h-[38px] sm:min-h-0 ${
                            copiedReportId === report.id
                              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/70 dark:hover:bg-indigo-900/40'
                          }`}
                        >
                          {copiedReportId === report.id ? (
                            <>
                              <Check className="h-3.5 w-3.5 shrink-0" />
                              <span>{t('adminFeedback.labels.copiedPrompt')}</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5 shrink-0" />
                              <span>{t('adminFeedback.labels.copyPrompt')}</span>
                            </>
                          )}
                        </button>
                      </div>
                      <p className="text-xs sm:text-[13px] font-semibold text-slate-900 dark:text-white whitespace-pre-wrap break-words leading-relaxed select-all">
                        {getDisplayPromptText(report)}
                      </p>
                    </div>

                    {/* Texto original del usuario */}
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        {t('adminFeedback.labels.rawMessage')}
                      </div>
                      <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                        {report.raw_text}
                      </p>
                    </div>

                    {/* Metadatos del usuario */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                      <span className="inline-flex items-center gap-1.5">
                        <User className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span>
                          {t('adminFeedback.labels.reportedBy')}{' '}
                          <strong className="text-slate-700 dark:text-slate-200">
                            {report.user_name}
                          </strong>{' '}
                          ({report.user_email || '—'})
                        </span>
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        {t(`common.roles.${ROLE_I18N_KEY_MAP[normalizeUserRole(report.user_role)]}` as TranslationKey)}
                      </span>
                      {report.current_tab && (
                        <>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                          <span>
                            {t('adminFeedback.labels.screenContext')}{' '}
                            <span className="font-mono text-slate-600 dark:text-slate-300">
                              {report.current_tab}
                            </span>
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Selectores de prioridad y estado */}
                  <div className="lg:w-56 shrink-0 flex flex-col gap-3 pt-3 lg:pt-0 border-t lg:border-t-0 lg:border-l border-slate-100 dark:border-slate-800 lg:pl-4">
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        {isUpdating
                          ? t('adminFeedback.labels.updating')
                          : t('adminFeedback.labels.updatePriority')}
                      </div>
                      <div className="grid grid-cols-4 lg:grid-cols-2 gap-1.5">
                        {PRIORITY_OPTIONS.map(opt => {
                          const isSelected = report.priority === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              disabled={isUpdating || isSelected}
                              onClick={() => void handlePriorityChange(report.id, opt.value)}
                              className={`inline-flex items-center justify-center rounded-xl border px-2 py-2 lg:py-1.5 text-[11px] font-bold transition min-h-[42px] lg:min-h-[34px] disabled:cursor-default ${
                                isSelected ? opt.activeClass : opt.inactiveClass
                              }`}
                            >
                              {t(`adminFeedback.priorities.${opt.value}` as TranslationKey)}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        {isUpdating
                          ? t('adminFeedback.labels.updating')
                          : t('adminFeedback.labels.updateStatus')}
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-1.5">
                        {STATUS_OPTIONS.map(opt => {
                          const Icon = opt.icon;
                          const isSelected = report.status === opt.value;
                          const label =
                            opt.value === 'deleted' && !isSelected
                              ? t('adminFeedback.labels.deleteAction')
                              : t(`adminFeedback.statuses.${opt.value}` as TranslationKey);

                          return (
                            <button
                              key={opt.value}
                              type="button"
                              disabled={isUpdating || isSelected}
                              onClick={() => {
                                if (opt.value === 'deleted') {
                                  setReportPendingDelete(report);
                                } else {
                                  void handleStatusChange(report.id, opt.value);
                                }
                              }}
                              className={`inline-flex items-center justify-center gap-1 rounded-xl border px-2 py-2 lg:py-1.5 text-[11px] font-bold transition min-h-[42px] lg:min-h-[34px] disabled:cursor-default min-w-0 ${
                                isSelected ? opt.activeClass : opt.inactiveClass
                              }`}
                              title={label}
                            >
                              <Icon className="h-3 w-3 shrink-0" />
                              <span className="truncate">{label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
          {hasMore && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={handleLoadMore}
                disabled={isLoadingMore}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-5 py-2.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition disabled:opacity-50"
              >
                {isLoadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{t('adminFeedback.loadMore')}</span>
              </button>
            </div>
          )}
        </div>
      )}

      <ConfirmModal
        isOpen={Boolean(reportPendingDelete)}
        title={t('adminFeedback.deleteConfirmModal.title')}
        description={
          reportPendingDelete
            ? t('adminFeedback.deleteConfirmModal.description', {
                user: reportPendingDelete.user_name || reportPendingDelete.user_email || ''
              })
            : ''
        }
        confirmLabel={t('adminFeedback.deleteConfirmModal.confirm')}
        cancelLabel={t('adminFeedback.deleteConfirmModal.cancel')}
        processingLabel={t('adminFeedback.deleteConfirmModal.deleting')}
        isProcessing={Boolean(reportPendingDelete && updatingId === reportPendingDelete.id)}
        onCancel={() => {
          if (!updatingId) setReportPendingDelete(null);
        }}
        onConfirm={async () => {
          if (!reportPendingDelete || updatingId) return;
          const targetId = reportPendingDelete.id;
          await handleStatusChange(targetId, 'deleted');
          setReportPendingDelete(null);
        }}
      />
    </div>
  );
};
