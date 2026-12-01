import React, { useState, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../context/AuthContext';
import { useAcademyData } from '../context/AcademyDataContext';
import { useFinance } from '../context/FinanceContext';
import { useModeration } from '../context/ModerationContext';
import {
  calculatePartialBalanceRemaining,
  getStudentUnpaidPayments,
  resolveEnrollmentFee,
  sumPaymentAmounts
} from '../lib/billing';
import { createTranslator } from '../lib/i18n';
import { getPaymentMethodLabel } from '../lib/paymentMethods';
import { resolveCurrentTeacher } from '../lib/teacherUtils';
import { ProfileView } from './ProfileView';
import { NewsCarouselSection } from './NewsCarouselSection';
import { ActivityHistoryDropdown } from './ActivityHistoryDropdown';
import { DropModerationModal, DropModerationTarget } from './DropModerationModal';
import { QuickSessionModal } from './QuickSessionModal';
import { ActivityDetailModal } from './ActivityDetailModal';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from './ui/AlertDialog';
import {
  Calendar,
  Users,
  CheckCircle2,
  Clock,
  Sparkles,
  Smartphone,
  Plus,
  UserPlus,
  UserCheck,
  UserMinus,
  Edit2,
  Check,
  X,
  CreditCard,
  Banknote,
  DollarSign,
  AlertCircle,
  AlertTriangle,
  Camera,
  Layers,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Trash2,
  Info,
  Loader2,
  CalendarX2,
  CalendarPlus,
  Lock,
  Unlock,
  Bot,
  ShieldCheck,
  SlidersHorizontal,
  IdCard,
  MessageSquare,
  ClipboardCheck,
  MessageCircle,
  MapPin,
  Save
} from 'lucide-react';

import { StudentNameButton } from './ContactQuickActions';
import { buildWhatsappHref } from '../lib/phone';
import {
  Activity,
  PaymentMethod,
  PaymentStatus,
  StudentAbsence,
  StudentPaymentMessage,
  UserRole
} from '../types';
import { formatSocioNumberPadded } from '../lib/memberNumber';
import {
  findNearestUpcomingClassDate,
  formatIsoDateLocal,
  getActivitySessionDates,
  isClassSessionPast,
  isDateInActivitySchedule,
  parseIsoDateLocal
} from '../lib/absences';
import {
  parseClassAutoCloseConfig,
  shouldAutoCloseSession
} from '../lib/classClosure';

const normalizeTextForSchedule = (raw: string) =>
  raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

const SPANISH_DAY_NAMES = [
  'domingo',
  'lunes',
  'martes',
  'miercoles',
  'jueves',
  'viernes',
  'sabado'
];

const SPANISH_DAY_ABBRS = ['dom', 'lun', 'mar', 'mie', 'jue', 'vie', 'sab'];

interface MatchedActivityResult {
  activity: Activity;
  matchType: 'live' | 'upcoming_today' | 'earlier_today' | 'fallback';
}

const findActiveActivityForNow = (
  activitiesList: Activity[],
  now: Date = new Date()
): MatchedActivityResult | null => {
  if (!activitiesList.length) return null;

  const dayIdx = now.getDay();
  const fullDay = SPANISH_DAY_NAMES[dayIdx];
  const abbrDay = SPANISH_DAY_ABBRS[dayIdx];
  const abbrRegex = new RegExp(`\\b${abbrDay}\\b`, 'i');
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  let bestLive: { activity: Activity; score: number } | null = null;
  let bestUpcoming: { activity: Activity; delta: number } | null = null;
  let bestEarlier: { activity: Activity; delta: number } | null = null;

  for (const act of activitiesList) {
    if (act.active === false) continue;
    for (const slot of act.schedule || []) {
      const normalized = normalizeTextForSchedule(slot);
      const matchesDay = normalized.includes(fullDay) || abbrRegex.test(normalized);
      if (!matchesDay) continue;

      const timeMatches = Array.from(normalized.matchAll(/(\d{1,2}):(\d{2})/g));
      if (timeMatches.length === 0) {
        if (!bestUpcoming) {
          bestUpcoming = { activity: act, delta: 24 * 60 };
        }
        continue;
      }

      const startMinutes =
        parseInt(timeMatches[0][1], 10) * 60 + parseInt(timeMatches[0][2], 10);
      const endMinutes =
        timeMatches.length >= 2
          ? parseInt(timeMatches[1][1], 10) * 60 + parseInt(timeMatches[1][2], 10)
          : startMinutes + 90;

      // En curso ahora (con margen de 15 min antes y 15 min después)
      if (nowMinutes >= startMinutes - 15 && nowMinutes <= endMinutes + 15) {
        const distanceFromStart = Math.abs(nowMinutes - startMinutes);
        if (!bestLive || distanceFromStart < bestLive.score) {
          bestLive = { activity: act, score: distanceFromStart };
        }
      } else if (startMinutes > nowMinutes) {
        const delta = startMinutes - nowMinutes;
        if (!bestUpcoming || delta < bestUpcoming.delta) {
          bestUpcoming = { activity: act, delta };
        }
      } else {
        const delta = nowMinutes - endMinutes;
        if (!bestEarlier || delta < bestEarlier.delta) {
          bestEarlier = { activity: act, delta };
        }
      }
    }
  }

  if (bestLive) return { activity: bestLive.activity, matchType: 'live' };
  if (bestUpcoming) return { activity: bestUpcoming.activity, matchType: 'upcoming_today' };
  if (bestEarlier) return { activity: bestEarlier.activity, matchType: 'earlier_today' };
  return { activity: activitiesList[0], matchType: 'fallback' };
};


interface TeacherPortalViewProps {
  onOpenAddSession: (teacherId?: string) => void;
  onOpenRecordPayment: () => void;
  onOpenAddActivity?: (activity?: Activity) => void;
  onOpenAddStudent?: () => void;
  onOpenEnrollStudent?: (activityId?: string) => void;
  onNavigateToProfile?: () => void;
  initialClassSelection?: { activityId: string; date: string; nonce: number } | null;
}

interface TeacherWorkshopsSectionProps {
  onOpenAddActivity?: (activity?: Activity) => void;
  onOpenAddStudent?: () => void;
  onOpenEnrollStudent?: (activityId?: string) => void;
  onOpenClassControl?: (activityId: string, date: string) => void;
}

export const TeacherWorkshopsSection: React.FC<TeacherWorkshopsSectionProps> = ({
  onOpenAddActivity,
  onOpenEnrollStudent,
  onOpenClassControl
}) => {
  const { currentTeacherId, currentUser, currentRole, language } = useAuth();
  const { teachers, activities, students, studentAbsences, unenrollStudentFromActivity } =
    useAcademyData();
  const { payments } = useFinance();
  const {
    confirmActivityEnrollment,
    rejectActivityEnrollment,
    approveActivityUnenrollment,
    rejectActivityUnenrollment,
    respondToStudentAbsenceRequest
  } = useModeration();
  const t = createTranslator(language);
  const currentTeacher = resolveCurrentTeacher({
    currentRole,
    currentUser,
    currentTeacherId,
    teachers
  });
  const myActivities = useMemo(() => {
    return activities.filter(a => a.teacherId === currentTeacher?.id);
  }, [activities, currentTeacher?.id]);

  const [pendingRemoval, setPendingRemoval] = useState<{
    studentId: string;
    studentName: string;
    activityId: string;
    activityName: string;
  } | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);
  const [busyRequestKey, setBusyRequestKey] = useState<string | null>(null);
  const [workshopFeedback, setWorkshopFeedback] = useState<string | null>(null);
  const [workshopError, setWorkshopError] = useState<string | null>(null);
  const workshopFeedbackTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (workshopFeedbackTimerRef.current) {
        window.clearTimeout(workshopFeedbackTimerRef.current);
      }
    };
  }, []);
  const scheduleWorkshopFeedbackClear = (delayMs = 4000) => {
    if (workshopFeedbackTimerRef.current) {
      window.clearTimeout(workshopFeedbackTimerRef.current);
    }
    workshopFeedbackTimerRef.current = window.setTimeout(() => {
      setWorkshopFeedback(null);
      workshopFeedbackTimerRef.current = null;
    }, delayMs);
  };

  const [dropModerationTarget, setDropModerationTarget] = useState<DropModerationTarget | null>(null);
  const [isModeratingDrop, setIsModeratingDrop] = useState(false);
  const [quickSessionTarget, setQuickSessionTarget] = useState<{
    activity: Activity;
    scheduleLabel: string;
  } | null>(null);
  const [expandedAbsencesByActivity, setExpandedAbsencesByActivity] = useState<
    Record<string, boolean>
  >({});

  const openDropModeration = (target: DropModerationTarget) => {
    setDropModerationTarget(target);
  };

  const handleApproveDrop = async (
    target: DropModerationTarget,
    checklist: { debtsChecked: boolean; materialsChecked: boolean; notes?: string }
  ) => {
    setIsModeratingDrop(true);
    setWorkshopError(null);
    setWorkshopFeedback(null);
    const snapshot = target;
    try {
      const res = await approveActivityUnenrollment(snapshot.studentId, snapshot.activityId, checklist);
      if (res.success) {
        setDropModerationTarget(null);
        setWorkshopFeedback(
          t('teacherPortal.workshopsSection.dropApproved', {
            student: snapshot.studentName,
            activity: snapshot.activityName
          })
        );
        scheduleWorkshopFeedbackClear(4500);
      } else {
        setWorkshopError(res.error || t('teacherPortal.workshopsSection.dropApproveError'));
      }
    } finally {
      setIsModeratingDrop(false);
    }
  };

  const handleRejectDrop = async (
    studentId: string,
    studentName: string,
    activityId: string,
    activityName: string,
    notes?: string
  ) => {
    setBusyRequestKey(`rejectDrop:${studentId}:${activityId}`);
    setIsModeratingDrop(true);
    setWorkshopError(null);
    setWorkshopFeedback(null);
    try {
      const res = await rejectActivityUnenrollment(studentId, activityId, notes?.trim() || undefined);
      if (res.success) {
        if (
          dropModerationTarget?.studentId === studentId &&
          dropModerationTarget?.activityId === activityId
        ) {
          setDropModerationTarget(null);
        }
        setWorkshopFeedback(
          t('teacherPortal.workshopsSection.dropRejected', {
            student: studentName,
            activity: activityName
          })
        );
        scheduleWorkshopFeedbackClear(4500);
      } else {
        setWorkshopError(res.error || t('teacherPortal.workshopsSection.dropRejectError'));
      }
    } finally {
      setBusyRequestKey(null);
      setIsModeratingDrop(false);
    }
  };

  const handleConfirmPendingRequest = async (
    studentId: string,
    studentName: string,
    activityId: string,
    activityName: string
  ) => {
    setBusyRequestKey(`confirm:${studentId}:${activityId}`);
    setWorkshopError(null);
    setWorkshopFeedback(null);
    try {
      const res = await confirmActivityEnrollment(studentId, activityId);
      if (res.success) {
        setWorkshopFeedback(
          t('teacherPortal.workshopsSection.enrollmentConfirmed', {
            student: studentName,
            activity: activityName
          })
        );
        scheduleWorkshopFeedbackClear(4000);
      } else {
        setWorkshopError(res.error || t('teacherPortal.workshopsSection.confirmEnrollmentError'));
      }
    } finally {
      setBusyRequestKey(null);
    }
  };

  const handleRejectPendingRequest = async (
    studentId: string,
    studentName: string,
    activityId: string,
    activityName: string
  ) => {
    setBusyRequestKey(`reject:${studentId}:${activityId}`);
    setWorkshopError(null);
    setWorkshopFeedback(null);
    try {
      const res = await rejectActivityEnrollment(studentId, activityId);
      if (res.success) {
        setWorkshopFeedback(
          t('teacherPortal.workshopsSection.requestRejected', {
            student: studentName,
            activity: activityName
          })
        );
        scheduleWorkshopFeedbackClear(4000);
      } else {
        setWorkshopError(res.error || t('teacherPortal.workshopsSection.rejectRequestError'));
      }
    } finally {
      setBusyRequestKey(null);
    }
  };

  const handleConfirmAbsenceRequest = async (
    absenceId: string,
    studentName: string,
    activityName: string
  ) => {
    setBusyRequestKey(`confirmAbsence:${absenceId}`);
    setWorkshopError(null);
    setWorkshopFeedback(null);
    try {
      const res = await respondToStudentAbsenceRequest(absenceId, true);
      if (res.success) {
        setWorkshopFeedback(
          t('teacherPortal.workshopsSection.absenceConfirmed', {
            student: studentName,
            activity: activityName
          })
        );
        scheduleWorkshopFeedbackClear(4000);
      } else {
        setWorkshopError(res.error || t('teacherPortal.workshopsSection.absenceConfirmError'));
      }
    } finally {
      setBusyRequestKey(null);
    }
  };

  const handleRejectAbsenceRequest = async (
    absenceId: string,
    studentName: string,
    activityName: string
  ) => {
    setBusyRequestKey(`rejectAbsence:${absenceId}`);
    setWorkshopError(null);
    setWorkshopFeedback(null);
    try {
      const res = await respondToStudentAbsenceRequest(absenceId, false);
      if (res.success) {
        setWorkshopFeedback(
          t('teacherPortal.workshopsSection.absenceRejected', {
            student: studentName,
            activity: activityName
          })
        );
        scheduleWorkshopFeedbackClear(4000);
      } else {
        setWorkshopError(res.error || t('teacherPortal.workshopsSection.absenceRejectError'));
      }
    } finally {
      setBusyRequestKey(null);
    }
  };

  const handleConfirmRemove = async () => {
    if (!pendingRemoval) return;
    setIsRemoving(true);
    setWorkshopError(null);
    try {
      const res = await unenrollStudentFromActivity(
        pendingRemoval.studentId,
        pendingRemoval.activityId
      );
      if (res.success) {
        setWorkshopFeedback(
          t('teacherPortal.workshopsSection.studentRemoved', {
            student: pendingRemoval.studentName,
            activity: pendingRemoval.activityName
          })
        );
        scheduleWorkshopFeedbackClear(3500);
      } else {
        setWorkshopError(res.error || t('teacherPortal.workshopsSection.removeStudentError'));
      }
      setPendingRemoval(null);
    } finally {
      setIsRemoving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Barra de Acciones del Monitor (Crear taller, Inscribir) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            {t('teacherPortal.workshopsSection.title', { count: myActivities.length })}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {t('teacherPortal.workshopsSection.subtitle')}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
          {onOpenEnrollStudent && (
            <button
              type="button"
              onClick={() => onOpenEnrollStudent()}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-50/60 dark:bg-emerald-950/20 px-3.5 py-2 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 transition min-h-[44px] md:min-h-[38px]"
            >
              <UserCheck className="h-4 w-4 shrink-0" />
              <span>{t('teacherPortal.workshopsSection.enrollStudent')}</span>
            </button>
          )}

          {onOpenAddActivity && (
            <button
              type="button"
              onClick={() => onOpenAddActivity()}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 shadow-xs transition min-h-[44px] md:min-h-[38px]"
            >
              <Plus className="h-4 w-4 shrink-0" />
              <span>{t('teacherPortal.workshopsSection.createNewWorkshop')}</span>
            </button>
          )}
        </div>
      </div>

      {workshopFeedback && (
        <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-500/30 p-3 text-xs font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          <span>{workshopFeedback}</span>
        </div>
      )}

      {workshopError && (
        <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-500/30 p-3 text-xs font-bold text-rose-800 dark:text-rose-300 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
          <span>{workshopError}</span>
        </div>
      )}

      {/* Listado de Talleres */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,440px),1fr))] gap-4">
        {myActivities.length === 0 ? (
          <div className="col-span-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-400">
            {t('teacherPortal.workshopsSection.emptyWorkshops')}
          </div>
        ) : (
          myActivities.map(act => {
            const actStudents = students.filter(s =>
              s.activities.some(enroll => enroll.activityId === act.id)
            );
            const actPendingRequests = students.filter(s =>
              (s.pendingEnrollments || []).some(enroll => enroll.activityId === act.id)
            );
            const actPendingDrops = students.filter(s =>
              s.activities.some(
                enroll =>
                  enroll.activityId === act.id &&
                  (enroll.status === 'pending_unenroll' || enroll.status === 'pending_withdrawal')
              )
            );
            const actPendingAbsences = studentAbsences
              .filter(
                abs =>
                  abs.activityId === act.id &&
                  (abs.status === 'pending' || abs.status === 'reported')
              )
              .sort((a, b) => {
                if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
                return b.sessionDate.localeCompare(a.sessionDate);
              });
            const billingLabel =
              act.billingMode === 'per_class'
                ? t('teacherPortal.workshopsSection.billingPerClass')
                : t('teacherPortal.workshopsSection.billingMonthly');
            const rateText =
              act.billingMode === 'per_class'
                ? t('activitiesView.ratePerClassOnly', {
                    perClass: act.defaultPricePerClass
                  })
                : t('activitiesView.rateMonthlyOnly', {
                    monthly: act.defaultPriceMonthly
                  });

            return (
              <div
                key={act.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs space-y-3"
              >
                {/* Cabecera limpia en una fila: Título + Botón Editar */}
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <h4 className="text-base font-bold text-slate-900 dark:text-white leading-tight break-words">
                        {act.name}
                      </h4>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums leading-snug">
                        <span className="font-semibold text-indigo-700 dark:text-indigo-300">
                          {act.category}
                        </span>
                        <span aria-hidden="true"> · </span>
                        <span>{billingLabel}</span>
                        <span aria-hidden="true"> · </span>
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {rateText}
                        </span>
                        {act.room && (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span>{act.room}</span>
                          </>
                        )}
                        <span aria-hidden="true"> · </span>
                        <span>
                          {t('teacherPortal.workshopsSection.enrolledCount', {
                            count: actStudents.length
                          })}
                        </span>
                      </p>
                    </div>

                    {onOpenAddActivity && (
                      <button
                        type="button"
                        onClick={() => onOpenAddActivity(act)}
                        title={t('teacherPortal.workshopsSection.editWorkshopTooltip')}
                        className="inline-flex min-h-[40px] md:min-h-[34px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 transition whitespace-nowrap shrink-0 active:scale-[0.98]"
                      >
                        <Edit2 className="h-3.5 w-3.5 shrink-0" />
                        <span>{t('teacherPortal.workshopsSection.edit')}</span>
                      </button>
                    )}
                  </div>

                  {/* Horarios táctiles directos */}
                  {act.schedule.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {act.schedule.map((sch, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => setQuickSessionTarget({ activity: act, scheduleLabel: sch })}
                          title={t('activitiesView.scheduleChipTooltip')}
                          className="inline-flex min-h-[38px] md:min-h-[30px] items-center gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-800/80 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-indigo-50 hover:text-indigo-700 dark:hover:bg-indigo-950/50 dark:hover:text-indigo-300 border border-transparent hover:border-indigo-300 dark:hover:border-indigo-700 transition cursor-pointer touch-manipulation active:scale-95"
                        >
                          <Clock className="h-3 w-3 text-emerald-600 shrink-0" />
                          <span>{sch}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {act.description && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-2">
                      {act.description}
                    </p>
                  )}

                  {act.bizum_enabled && (
                    <div className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-300 pt-0.5">
                      <Smartphone className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                      <span className="truncate">
                        {t('teacherPortal.workshopsSection.bizumLabel')}{' '}
                        <strong>{act.bizum_phone}</strong>{' '}
                        {t('teacherPortal.workshopsSection.conceptInsideParens', {
                          concept: act.bizum_concept || ''
                        })}
                      </span>
                    </div>
                  )}
                </div>

                {/* Solicitudes de inscripción pendientes (tarjeta única plana) */}
                {actPendingRequests.length > 0 && (
                  <div className="@container rounded-xl border border-amber-500/35 bg-white dark:bg-slate-900 overflow-hidden">
                    <div className="px-3 py-2 bg-amber-50/90 dark:bg-amber-950/35 border-b border-amber-500/25 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                      <Clock className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        {t('teacherPortal.workshopsSection.pendingRequests', {
                          count: actPendingRequests.length
                        })}
                      </span>
                    </div>
                    <div className="hidden @[640px]:grid @[640px]:grid-cols-[minmax(0,1.5fr)_90px_146px] items-center gap-2.5 px-3 py-1.5 bg-amber-50/40 dark:bg-amber-950/20 border-b border-amber-500/15 text-[10px] font-bold uppercase tracking-wider text-amber-800/80 dark:text-amber-300/80">
                      <span>{t('common.columns.student')}</span>
                      <span>{t('common.columns.status')}</span>
                      <span className="text-right">{t('common.columns.actions')}</span>
                    </div>
                    <div className="divide-y divide-amber-500/15">
                      {actPendingRequests.map(st => {
                        const cKey = `confirm:${st.id}:${act.id}`;
                        const rKey = `reject:${st.id}:${act.id}`;
                        const isBusy = busyRequestKey === cKey || busyRequestKey === rKey;
                        return (
                          <div
                            key={st.id}
                            className="px-3 py-2.5 grid grid-cols-[minmax(0,1fr)_auto] @[640px]:grid-cols-[minmax(0,1.5fr)_90px_146px] items-center gap-2.5 text-xs hover:bg-amber-50/40 dark:hover:bg-amber-950/20 transition"
                          >
                            <div className="min-w-0">
                              <StudentNameButton
                                name={st.name}
                                phone={st.phone}
                                email={st.email}
                                subtitle={act.name}
                                className="font-bold text-slate-900 dark:text-white break-words text-left"
                              />
                              <span className="@[640px]:hidden block text-[11px] font-medium text-amber-700 dark:text-amber-300 mt-0.5">
                                {t('teacherPortal.workshopsSection.pendingBadge')}
                              </span>
                            </div>

                            <div className="hidden @[640px]:block">
                              <span className="text-[11px] font-bold text-amber-700 dark:text-amber-300 whitespace-nowrap">
                                {t('teacherPortal.workshopsSection.pendingBadge')}
                              </span>
                            </div>

                            <div className="flex items-center justify-end gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleConfirmPendingRequest(st.id, st.name, act.id, act.name)}
                                title={t('teacherPortal.workshopsSection.confirm')}
                                aria-label={t('teacherPortal.workshopsSection.confirm')}
                                className="inline-flex h-11 min-w-[44px] w-11 @[640px]:w-auto md:h-auto md:min-w-0 items-center justify-center @[640px]:gap-1 rounded-lg bg-emerald-600 @[640px]:px-2.5 md:py-1 text-[11px] font-bold text-white hover:bg-emerald-700 transition disabled:opacity-50 whitespace-nowrap"
                              >
                                {busyRequestKey === cKey ? (
                                  <Loader2 className="h-3.5 w-3.5 @[640px]:h-3 @[640px]:w-3 animate-spin" />
                                ) : (
                                  <Check className="h-3.5 w-3.5 @[640px]:h-3 @[640px]:w-3" />
                                )}
                                <span className="hidden @[640px]:inline">
                                  {busyRequestKey === cKey ? '...' : t('teacherPortal.workshopsSection.confirm')}
                                </span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleRejectPendingRequest(st.id, st.name, act.id, act.name)}
                                title={t('teacherPortal.workshopsSection.rejectRequestTooltip')}
                                aria-label={t('teacherPortal.workshopsSection.rejectRequestAria', {
                                  student: st.name
                                })}
                                className="inline-flex h-11 w-11 md:h-8 md:w-8 items-center justify-center rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition disabled:opacity-50"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Solicitudes de baja pendientes de revisión (tarjeta única plana) */}
                {actPendingDrops.length > 0 && (
                  <div className="@container rounded-xl border border-rose-500/35 bg-white dark:bg-slate-900 overflow-hidden">
                    <div className="px-3 py-2 bg-rose-50/90 dark:bg-rose-950/35 border-b border-rose-500/25 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-rose-800 dark:text-rose-300">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        {t('teacherPortal.workshopsSection.pendingDrops', {
                          count: actPendingDrops.length
                        })}
                      </span>
                    </div>
                    <div className="hidden @[640px]:grid @[640px]:grid-cols-[minmax(0,1.2fr)_110px_minmax(0,1.1fr)_150px] items-center gap-2.5 px-3 py-1.5 bg-rose-50/40 dark:bg-rose-950/20 border-b border-rose-500/15 text-[10px] font-bold uppercase tracking-wider text-rose-800/80 dark:text-rose-300/80">
                      <span>{t('common.columns.student')}</span>
                      <span>{t('common.columns.status')}</span>
                      <span>{t('common.columns.reason')}</span>
                      <span className="text-right">{t('common.columns.actions')}</span>
                    </div>
                    <div className="divide-y divide-rose-500/15">
                      {actPendingDrops.map(st => {
                        const dropEnr = st.activities.find(e => e.activityId === act.id);
                        const unpaid = getStudentUnpaidPayments(payments, st.id, act.id);
                        const unpaidSum = sumPaymentAmounts(unpaid);
                        const rejKey = `rejectDrop:${st.id}:${act.id}`;
                        const isBusy = busyRequestKey === rejKey || isModeratingDrop;
                        const debtSummary =
                          unpaid.length > 0
                            ? t('teacherPortal.workshopsSection.debtWarningCount', {
                                count: unpaid.length,
                                amount: unpaidSum.toFixed(2)
                              })
                            : t('teacherPortal.workshopsSection.noDebtsShort');

                        return (
                          <div
                            key={st.id}
                            className="px-3 py-2.5 grid grid-cols-[minmax(0,1fr)_auto] @[640px]:grid-cols-[minmax(0,1.2fr)_110px_minmax(0,1.1fr)_150px] items-center gap-2.5 text-xs hover:bg-rose-50/40 dark:hover:bg-rose-950/20 transition"
                          >
                            <div className="min-w-0 space-y-0.5 @[640px]:contents">
                              <StudentNameButton
                                name={st.name}
                                phone={st.phone}
                                email={st.email}
                                subtitle={act.name}
                                className="font-bold text-slate-900 dark:text-white text-left break-words"
                              />
                              <p className="@[640px]:hidden text-[11px] text-slate-500 dark:text-slate-400 break-words tabular-nums">
                                <span
                                  className={`font-semibold ${
                                    unpaid.length > 0
                                      ? 'text-amber-700 dark:text-amber-300'
                                      : 'text-emerald-700 dark:text-emerald-300'
                                  }`}
                                >
                                  {debtSummary}
                                </span>
                                {dropEnr?.dropReason ? ` · "${dropEnr.dropReason}"` : ''}
                              </p>
                              <div className="hidden @[640px]:block">
                                <span
                                  className={`text-[11px] font-bold whitespace-nowrap ${
                                    unpaid.length > 0
                                      ? 'text-amber-700 dark:text-amber-300'
                                      : 'text-emerald-700 dark:text-emerald-300'
                                  }`}
                                >
                                  {debtSummary}
                                </span>
                              </div>
                              <div className="hidden @[640px]:block min-w-0">
                                {dropEnr?.dropReason ? (
                                  <span className="text-[11px] text-slate-500 dark:text-slate-400 italic break-words block">
                                    "{dropEnr.dropReason}"
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-slate-300 dark:text-slate-700">—</span>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center justify-end gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  openDropModeration({
                                    studentId: st.id,
                                    studentName: st.name,
                                    activityId: act.id,
                                    activityName: act.name,
                                    dropRequestedAt: dropEnr?.dropRequestedAt,
                                    dropReason: dropEnr?.dropReason
                                  })
                                }
                                className="inline-flex min-h-[44px] md:min-h-0 items-center gap-1 rounded-lg bg-amber-600 px-3 py-2 md:px-2.5 md:py-1 text-[11px] font-bold text-white hover:bg-amber-700 transition disabled:opacity-50 whitespace-nowrap"
                              >
                                <AlertTriangle className="h-3 w-3" />
                                <span>{t('teacherPortal.workshopsSection.reviewDrop')}</span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleRejectDrop(st.id, st.name, act.id, act.name)}
                                title={t('teacherPortal.workshopsSection.rejectDropTooltip')}
                                className="inline-flex h-11 w-11 md:h-8 md:w-8 items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-50"
                              >
                                {busyRequestKey === rejKey ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <X className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Ausencias comunicadas o pendientes de confirmación (colapsadas por defecto, tarjeta única plana) */}
                {actPendingAbsences.length > 0 && (() => {
                  const isActAbsencesOpen = Boolean(expandedAbsencesByActivity[act.id]);
                  return (
                    <div className="@container rounded-xl border border-sky-500/35 bg-white dark:bg-slate-900 overflow-hidden">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedAbsencesByActivity(prev => ({
                            ...prev,
                            [act.id]: !isActAbsencesOpen
                          }))
                        }
                        aria-expanded={isActAbsencesOpen}
                        className="w-full min-h-[44px] md:min-h-0 flex items-center justify-between gap-2 text-left bg-sky-50/90 dark:bg-sky-950/35 hover:bg-sky-100/70 dark:hover:bg-sky-950/50 px-3 py-2 transition"
                      >
                        <span className="text-[11px] font-bold uppercase tracking-wider text-sky-800 dark:text-sky-300 flex items-center gap-1.5">
                          <CalendarX2 className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            {t('teacherPortal.workshopsSection.pendingAbsences', {
                              count: actPendingAbsences.length
                            })}
                          </span>
                        </span>
                        {isActAbsencesOpen ? (
                          <ChevronUp className="h-4 w-4 text-sky-700 dark:text-sky-300 shrink-0" />
                        ) : (
                          <ChevronDown className="h-4 w-4 text-sky-700 dark:text-sky-300 shrink-0" />
                        )}
                      </button>
                      {isActAbsencesOpen && (
                        <div className="border-t border-sky-500/20">
                          <div className="hidden @[640px]:grid @[640px]:grid-cols-[minmax(0,1.2fr)_92px_90px_minmax(0,1.1fr)_136px] items-center gap-2 px-3 py-1.5 bg-sky-50/40 dark:bg-sky-950/20 border-b border-sky-500/15 text-[10px] font-bold uppercase tracking-wider text-sky-800/80 dark:text-sky-300/80">
                            <span>{t('common.columns.student')}</span>
                            <span>{t('common.columns.date')}</span>
                            <span>{t('common.columns.status')}</span>
                            <span>{t('common.columns.reason')}</span>
                            <span className="text-right">{t('common.columns.actions')}</span>
                          </div>
                          <div className="divide-y divide-sky-500/15">
                            {actPendingAbsences.map(abs => {
                              const st = students.find(s => s.id === abs.studentId);
                              const studentName =
                                st?.name || t('teacherPortal.messages.fallbackStudentName');
                              const cKey = `confirmAbsence:${abs.id}`;
                              const rKey = `rejectAbsence:${abs.id}`;
                              const isBusy = busyRequestKey === cKey || busyRequestKey === rKey;
                              const absenceStatusText =
                                abs.status === 'pending'
                                  ? t('studentPortal.absenceStatus.pending')
                                  : t('studentPortal.absenceStatus.reported');

                              return (
                                <div
                                  key={abs.id}
                                  className="px-3 py-2.5 grid grid-cols-[minmax(0,1fr)_auto] @[640px]:grid-cols-[minmax(0,1.2fr)_92px_90px_minmax(0,1.1fr)_136px] items-center gap-2 text-xs hover:bg-sky-50/40 dark:hover:bg-sky-950/20 transition"
                                >
                                  <div className="min-w-0 space-y-0.5 @[640px]:contents">
                                    <StudentNameButton
                                      name={studentName}
                                      phone={st?.phone}
                                      email={st?.email}
                                      subtitle={`${act.name} · ${abs.sessionDate}`}
                                      className="font-bold text-slate-900 dark:text-white text-left break-words"
                                    />
                                    <p className="@[640px]:hidden text-[11px] text-slate-500 dark:text-slate-400 break-words tabular-nums">
                                      <span className="font-mono font-semibold text-sky-700 dark:text-sky-300">
                                        {abs.sessionDate}
                                      </span>
                                      <span aria-hidden="true"> · </span>
                                      <span
                                        className={`font-semibold ${
                                          abs.status === 'pending'
                                            ? 'text-amber-700 dark:text-amber-300'
                                            : 'text-sky-700 dark:text-sky-300'
                                        }`}
                                      >
                                        {absenceStatusText}
                                      </span>
                                      {abs.reason ? ` · "${abs.reason}"` : ''}
                                    </p>
                                    <span className="hidden @[640px]:inline font-mono text-[11px] font-semibold text-sky-700 dark:text-sky-300 tabular-nums whitespace-nowrap">
                                      {abs.sessionDate}
                                    </span>
                                    <div className="hidden @[640px]:block">
                                      <span
                                        className={`text-[11px] font-bold whitespace-nowrap ${
                                          abs.status === 'pending'
                                            ? 'text-amber-700 dark:text-amber-300'
                                            : 'text-sky-700 dark:text-sky-300'
                                        }`}
                                      >
                                        {absenceStatusText}
                                      </span>
                                    </div>
                                    <div className="hidden @[640px]:block min-w-0">
                                      {abs.reason ? (
                                        <span className="text-[11px] text-slate-500 dark:text-slate-400 italic break-words block">
                                          "{abs.reason}"
                                        </span>
                                      ) : (
                                        <span className="text-[11px] text-slate-300 dark:text-slate-700">—</span>
                                      )}
                                    </div>
                                  </div>
                                  <div className="flex items-center justify-end gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        handleConfirmAbsenceRequest(abs.id, studentName, act.name)
                                      }
                                      title={t('teacherPortal.pendingBanner.confirmAbsence')}
                                      aria-label={t('teacherPortal.pendingBanner.confirmAbsence')}
                                      className="inline-flex h-11 min-w-[44px] w-11 @[640px]:w-auto md:h-auto md:min-w-0 items-center justify-center @[640px]:gap-1 rounded-lg bg-emerald-600 @[640px]:px-2.5 md:py-1 text-[11px] font-bold text-white hover:bg-emerald-700 transition disabled:opacity-50 whitespace-nowrap"
                                    >
                                      {busyRequestKey === cKey ? (
                                        <Loader2 className="h-3.5 w-3.5 @[640px]:h-3 @[640px]:w-3 animate-spin" />
                                      ) : (
                                        <Check className="h-3.5 w-3.5 @[640px]:h-3 @[640px]:w-3" />
                                      )}
                                      <span className="hidden @[640px]:inline">
                                        {busyRequestKey === cKey
                                          ? '...'
                                          : t('teacherPortal.pendingBanner.confirmAbsence')}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        handleRejectAbsenceRequest(abs.id, studentName, act.name)
                                      }
                                      title={t('teacherPortal.pendingBanner.rejectAbsenceTooltip')}
                                      aria-label={t('teacherPortal.pendingBanner.rejectAbsenceAria', {
                                        student: studentName
                                      })}
                                      className="inline-flex h-11 w-11 md:h-8 md:w-8 items-center justify-center rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition disabled:opacity-50"
                                    >
                                      <X className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Alumnos del taller (lista plana en móvil y tabla en @[600px]+) */}
                <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase text-slate-400 block">
                      {t('teacherPortal.workshopsSection.studentsInWorkshop', {
                        count: actStudents.length
                      })}
                    </span>
                    {onOpenEnrollStudent && (
                      <button
                        type="button"
                        onClick={() => onOpenEnrollStudent(act.id)}
                        className="inline-flex min-h-[36px] md:min-h-0 items-center px-1.5 text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:underline touch-manipulation"
                      >
                        {t('teacherPortal.workshopsSection.enrollHere')}
                      </button>
                    )}
                  </div>
                  {actStudents.length === 0 ? (
                    <p className="text-xs text-slate-400 italic py-1">
                      {t('teacherPortal.workshopsSection.noStudentsInWorkshop')}
                    </p>
                  ) : (
                    <div className="@container rounded-xl border border-slate-200/80 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900">
                      <div className="hidden @[600px]:grid @[600px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1.1fr)_88px] items-center gap-3 px-3 py-1.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200/80 dark:border-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                        <span>{t('common.columns.student')}</span>
                        <span>{t('common.columns.notices')}</span>
                        <span className="text-right">{t('common.columns.action')}</span>
                      </div>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800">
                        {actStudents.map(st => {
                          const isPending =
                            st.status === 'pending_validation' || st.validationStatus === 'pending';
                          const enrItem = st.activities.find(e => e.activityId === act.id);
                          const isDropPending =
                            enrItem?.status === 'pending_unenroll' ||
                            enrItem?.status === 'pending_withdrawal';
                          const studentAbsenceItem = actPendingAbsences.find(
                            a => a.studentId === st.id
                          );
                          const mobileNoticeParts = [
                            isPending ? t('teacherPortal.workshopsSection.pendingBadge') : null,
                            isDropPending ? t('teacherPortal.workshopsSection.dropPendingBadge') : null,
                            studentAbsenceItem
                              ? t('teacherPortal.workshopsSection.absenceBadgeShort', {
                                  date: studentAbsenceItem.sessionDate
                                })
                              : null
                          ].filter(Boolean);

                          return (
                            <div
                              key={st.id}
                              className="px-3 py-2.5 grid grid-cols-[minmax(0,1fr)_auto] @[600px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1.1fr)_88px] items-center gap-2 @[600px]:gap-3 text-xs hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition"
                            >
                              <div className="min-w-0">
                                <StudentNameButton
                                  name={st.name}
                                  phone={st.phone}
                                  email={st.email}
                                  subtitle={act.name}
                                  className="font-bold text-slate-900 dark:text-white text-left break-words"
                                />
                                {mobileNoticeParts.length > 0 && (
                                  <p className="@[600px]:hidden text-[11px] font-medium text-amber-700 dark:text-amber-300 mt-0.5 tabular-nums">
                                    {mobileNoticeParts.join(' · ')}
                                  </p>
                                )}
                              </div>

                              <div className="hidden @[600px]:flex items-center gap-1.5 flex-wrap min-w-0">
                                {isPending && (
                                  <span className="text-[11px] font-bold text-amber-700 dark:text-amber-300 whitespace-nowrap">
                                    {t('teacherPortal.workshopsSection.pendingBadge')}
                                  </span>
                                )}
                                {isDropPending && (
                                  <span className="text-[11px] font-bold text-rose-700 dark:text-rose-300 whitespace-nowrap">
                                    {t('teacherPortal.workshopsSection.dropPendingBadge')}
                                  </span>
                                )}
                                {studentAbsenceItem && (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-700 dark:text-sky-300 whitespace-nowrap tabular-nums">
                                    <CalendarX2 className="h-3 w-3 shrink-0" />
                                    <span>
                                      {t('teacherPortal.workshopsSection.absenceBadgeShort', {
                                        date: studentAbsenceItem.sessionDate
                                      })}
                                    </span>
                                  </span>
                                )}
                                {!isPending && !isDropPending && !studentAbsenceItem && (
                                  <span className="text-[11px] text-slate-300 dark:text-slate-700">—</span>
                                )}
                              </div>

                              <div className="flex items-center justify-end gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPendingRemoval({
                                      studentId: st.id,
                                      studentName: st.name,
                                      activityId: act.id,
                                      activityName: act.name
                                    })
                                  }
                                  title={t('teacherPortal.workshopsSection.removeStudentTooltip', {
                                    student: st.name
                                  })}
                                  className="inline-flex min-h-[40px] md:min-h-[30px] items-center gap-1 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/60 dark:bg-rose-950/20 px-2.5 py-1 text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/50 transition whitespace-nowrap touch-manipulation"
                                >
                                  <UserMinus className="h-3.5 w-3.5 md:h-3 md:w-3" />
                                  <span>{t('teacherPortal.workshopsSection.remove')}</span>
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Desplegable de historial de sesiones agrupado por fecha */}
                <ActivityHistoryDropdown
                  activity={act}
                  onOpenClassControl={onOpenClassControl}
                />
              </div>
            );
          })
        )}
      </div>

      {/* Modal de confirmación para quitar alumno del taller */}
      {pendingRemoval && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 shrink-0">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  {t('teacherPortal.workshopsSection.removeModalTitle')}
                </h4>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t('teacherPortal.workshopsSection.removeModalPrefix')}
                  <strong>{pendingRemoval.studentName}</strong>
                  {t('teacherPortal.workshopsSection.removeModalMiddle')}
                  <strong>{pendingRemoval.activityName}</strong>
                  {t('teacherPortal.workshopsSection.removeModalSuffix')}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isRemoving}
                onClick={() => setPendingRemoval(null)}
                className="rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                {t('teacherPortal.workshopsSection.cancel')}
              </button>
              <button
                type="button"
                disabled={isRemoving}
                onClick={handleConfirmRemove}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 transition disabled:opacity-60"
              >
                {isRemoving
                  ? t('teacherPortal.workshopsSection.removing')
                  : t('teacherPortal.workshopsSection.confirmRemove')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de moderación de baja (verificación de deudas y materiales) */}
      <DropModerationModal
        target={dropModerationTarget}
        isProcessing={isModeratingDrop}
        onClose={() => setDropModerationTarget(null)}
        onReject={(target, notes) =>
          handleRejectDrop(
            target.studentId,
            target.studentName,
            target.activityId,
            target.activityName,
            notes
          )
        }
        onApprove={handleApproveDrop}
      />

      <QuickSessionModal
        isOpen={Boolean(quickSessionTarget)}
        onClose={() => setQuickSessionTarget(null)}
        activity={quickSessionTarget?.activity || null}
        initialScheduleLabel={quickSessionTarget?.scheduleLabel}
        onOpenClassControl={onOpenClassControl}
      />
    </div>
  );
};

export const TeacherPortalView: React.FC<TeacherPortalViewProps> = ({
  onOpenAddSession,
  onOpenRecordPayment,
  onOpenAddActivity,
  onOpenAddStudent,
  onOpenEnrollStudent,
  onNavigateToProfile,
  initialClassSelection
}) => {
  const {
    currentTeacherId,
    setCurrentTeacherId,
    currentRole,
    currentUser,
    profiles,
    appConfigs,
    language
  } = useAuth();
  const {
    teachers,
    activities,
    students,
    sessions,
    studentAbsences,
    unenrollStudentFromActivity,
    addClassSession,
    closeClassSession,
    reopenClassSession,
    upsertSessionAttendance,
    isAutoClosePending
  } = useAcademyData();
  const {
    selectedPeriod,
    teacherSummaries,
    periodPayments,
    payments,
    paymentsRef,
    recordClassPayment,
    updatePayment,
    deletePayment
  } = useFinance();
  const {
    confirmActivityEnrollment,
    rejectActivityEnrollment,
    approveActivityUnenrollment,
    rejectActivityUnenrollment,
    respondToStudentAbsenceRequest,
    studentPaymentMessages,
    evaluateStudentPaymentMessage
  } = useModeration();
  const t = createTranslator(language);

  const currentTeacher = resolveCurrentTeacher({
    currentRole,
    currentUser,
    currentTeacherId,
    teachers
  });
  const matchedTeacherProfile = currentTeacher
    ? profiles.find(
        p =>
          p.teacherId === currentTeacher.id ||
          (currentTeacher.email &&
            p.email.trim().toLowerCase() === currentTeacher.email.trim().toLowerCase())
      )
    : undefined;
  const matchedStudentForTeacher = currentTeacher?.email
    ? students.find(
        st => st.email.trim().toLowerCase() === currentTeacher.email.trim().toLowerCase()
      )
    : undefined;
  const isOwnTeacherView =
    currentRole !== UserRole.Admin ||
    (Boolean(currentUser?.id) &&
      (matchedTeacherProfile?.id === currentUser?.id ||
        (Boolean(currentUser?.teacherId) && currentUser?.teacherId === currentTeacher?.id)));
  const formattedMemberNumber = formatSocioNumberPadded(
    currentTeacher?.memberNumber ||
      matchedTeacherProfile?.memberNumber ||
      matchedStudentForTeacher?.memberNumber ||
      (isOwnTeacherView ? currentUser?.memberNumber : undefined)
  );
  const teacherSummary = teacherSummaries.find(ts => ts.teacher.id === currentTeacher?.id);

  // Filtro estricto: Solo actividades y talleres de ESTE monitor
  const myActivities = useMemo(() => {
    return activities.filter(a => a.teacherId === currentTeacher?.id);
  }, [activities, currentTeacher?.id]);

  // Alumnos inscritos exclusivamente en las actividades de este monitor
  const myActivityIds = useMemo(() => myActivities.map(a => a.id), [myActivities]);
  const myStudents = useMemo(() => {
    return students.filter(st =>
      st.activities.some(a => myActivityIds.includes(a.activityId))
    );
  }, [students, myActivityIds]);

  const myPendingRequests = useMemo(() => {
    const items: Array<{
      studentId: string;
      studentName: string;
      studentPhone: string;
      studentEmail: string;
      contact: string;
      activityId: string;
      activityName: string;
    }> = [];
    for (const st of students) {
      for (const req of st.pendingEnrollments || []) {
        if (!myActivityIds.includes(req.activityId)) continue;
        const act = myActivities.find(a => a.id === req.activityId);
        if (!act) continue;
        items.push({
          studentId: st.id,
          studentName: st.name,
          studentPhone: st.phone || '',
          studentEmail: st.email || '',
          contact: st.phone || st.email || '',
          activityId: act.id,
          activityName: act.name
        });
      }
    }
    return items;
  }, [students, myActivityIds, myActivities]);

  const myPendingDropRequests = useMemo(() => {
    const items: Array<{
      studentId: string;
      studentName: string;
      studentPhone: string;
      studentEmail: string;
      contact: string;
      activityId: string;
      activityName: string;
      dropRequestedAt?: string;
      dropReason?: string;
      unpaidCount: number;
      unpaidAmount: number;
    }> = [];
    for (const st of students) {
      for (const enr of st.activities) {
        if (
          (enr.status !== 'pending_unenroll' && enr.status !== 'pending_withdrawal') ||
          !myActivityIds.includes(enr.activityId)
        )
          continue;
        const act = myActivities.find(a => a.id === enr.activityId);
        if (!act) continue;
        const unpaid = getStudentUnpaidPayments(payments, st.id, act.id);
        items.push({
          studentId: st.id,
          studentName: st.name,
          studentPhone: st.phone || '',
          studentEmail: st.email || '',
          contact: st.phone || st.email || '',
          activityId: act.id,
          activityName: act.name,
          dropRequestedAt: enr.dropRequestedAt,
          dropReason: enr.dropReason,
          unpaidCount: unpaid.length,
          unpaidAmount: sumPaymentAmounts(unpaid)
        });
      }
    }
    return items;
  }, [students, myActivityIds, myActivities, payments]);

  const myPendingAbsenceRequests = useMemo(() => {
    const items: Array<{
      id: string;
      studentId: string;
      studentName: string;
      studentPhone: string;
      studentEmail: string;
      activityId: string;
      activityName: string;
      sessionDate: string;
      reason?: string;
    }> = [];
    for (const abs of studentAbsences) {
      if (abs.status !== 'pending' || !myActivityIds.includes(abs.activityId)) continue;
      const st = students.find(s => s.id === abs.studentId);
      const act = myActivities.find(a => a.id === abs.activityId);
      if (!st || !act) continue;
      items.push({
        id: abs.id,
        studentId: st.id,
        studentName: st.name,
        studentPhone: st.phone || '',
        studentEmail: st.email || '',
        activityId: act.id,
        activityName: act.name,
        sessionDate: abs.sessionDate,
        reason: abs.reason
      });
    }
    return items.sort((a, b) => b.sessionDate.localeCompare(a.sessionDate));
  }, [studentAbsences, myActivityIds, students, myActivities]);

  const myPaymentMessages = useMemo(() => {
    return studentPaymentMessages
      .filter(
        m =>
          myActivityIds.includes(m.activityId) ||
          (Boolean(currentTeacher?.id) && m.teacherId === currentTeacher?.id)
      )
      .map(m => {
        const st = students.find(s => s.id === m.studentId);
        const act = activities.find(a => a.id === m.activityId);
        return {
          ...m,
          studentName: m.studentName || st?.name || t('appContext.fallbackStudent'),
          studentPhone: st?.phone || '',
          studentEmail: st?.email || '',
          activityName: m.activityName || act?.name || t('appContext.fallbackActivity')
        };
      });
  }, [studentPaymentMessages, myActivityIds, currentTeacher?.id, students, activities, t]);

  const myPendingPaymentMessages = useMemo(
    () => myPaymentMessages.filter(m => m.status === 'pending'),
    [myPaymentMessages]
  );

  const myEvaluatedPaymentMessages = useMemo(
    () => myPaymentMessages.filter(m => m.status !== 'pending'),
    [myPaymentMessages]
  );

  const pendingPaymentMessagesByStudentActivity = useMemo(() => {
    const map = new Map<string, StudentPaymentMessage>();
    for (const m of myPendingPaymentMessages) {
      const key = `${m.studentId}::${m.activityId}`;
      if (!map.has(key)) {
        map.set(key, m);
      }
    }
    return map;
  }, [myPendingPaymentMessages]);

  const [portalRequestBusyKey, setPortalRequestBusyKey] = useState<string | null>(null);
  const [portalRequestError, setPortalRequestError] = useState<string | null>(null);
  const [portalDropTarget, setPortalDropTarget] = useState<DropModerationTarget | null>(null);
  const [isPortalDropModerating, setIsPortalDropModerating] = useState(false);
  const [isPendingEnrollmentsBannerOpen, setIsPendingEnrollmentsBannerOpen] = useState(false);
  const [isPendingDropsBannerOpen, setIsPendingDropsBannerOpen] = useState(false);
  const [isPendingAbsencesBannerOpen, setIsPendingAbsencesBannerOpen] = useState(false);
  const [isPendingPaymentMessagesBannerOpen, setIsPendingPaymentMessagesBannerOpen] = useState(false);

  // Valoración de mensajes de cuotas de alumnos
  const [showEvaluatedPaymentMessages, setShowEvaluatedPaymentMessages] = useState(false);
  const [evaluatingPaymentMessage, setEvaluatingPaymentMessage] =
    useState<StudentPaymentMessage | null>(null);
  const [evalTeacherNote, setEvalTeacherNote] = useState('');
  const [evalMarkAsPaid, setEvalMarkAsPaid] = useState(true);
  const [evalPaymentMethod, setEvalPaymentMethod] = useState<PaymentMethod>('cash');
  const [evalCollectedByTeacher, setEvalCollectedByTeacher] = useState(true);
  const [isEvaluatingPaymentMsg, setIsEvaluatingPaymentMsg] = useState(false);
  const [evalPaymentMsgError, setEvalPaymentMsgError] = useState<string | null>(null);

  const openEvaluatePaymentMessageModal = (msg: StudentPaymentMessage) => {
    const linkedPay = payments.find(p => p.id === msg.paymentId);
    setEvaluatingPaymentMessage(msg);
    setEvalTeacherNote(msg.teacherEvaluation || '');
    setEvalMarkAsPaid(Boolean(msg.reportedPaid && (!linkedPay || linkedPay.status !== 'paid')));
    setEvalPaymentMethod(msg.paymentMethod || linkedPay?.paymentMethod || 'cash');
    setEvalCollectedByTeacher(msg.paidToType ? msg.paidToType !== 'association' : true);
    setEvalPaymentMsgError(null);
  };

  const handleEvaluatePaymentMessage = async (decision: 'approved' | 'rejected') => {
    if (!evaluatingPaymentMessage) return;
    setEvalPaymentMsgError(null);
    setIsEvaluatingPaymentMsg(true);
    try {
      const res = await evaluateStudentPaymentMessage({
        messageId: evaluatingPaymentMessage.id,
        status: decision,
        teacherEvaluation: evalTeacherNote.trim(),
        markPaymentAsPaid: decision === 'approved' && evalMarkAsPaid,
        paymentMethod: evalPaymentMethod,
        collectedByTeacher: evalCollectedByTeacher
      });
      if (res.success) {
        setEvaluatingPaymentMessage(null);
        setEvalTeacherNote('');
      } else {
        setEvalPaymentMsgError(
          res.error || t('teacherPortal.paymentMessageEvalModal.submitError')
        );
      }
    } finally {
      setIsEvaluatingPaymentMsg(false);
    }
  };

  // Pestañas internas del Portal del Monitor
  const [activeTab, setActiveTab] = useState<'class_control' | 'workshops' | 'payout' | 'profile'>('class_control');

  // Auto-detección de clase activa según día y hora actual
  const autoDetectedMatch = useMemo(
    () => findActiveActivityForNow(myActivities),
    [myActivities]
  );

  // Estado del Módulo "Control de Clase & Cobros"
  const [selectedClassActivityId, setSelectedClassActivityId] = useState<string>(
    () => autoDetectedMatch?.activity.id || myActivities[0]?.id || ''
  );
  const manualClassChoiceRef = useRef(false);
  const lastTeacherForAutoSelectRef = useRef<string | undefined>(currentTeacher?.id);

  useEffect(() => {
    if (lastTeacherForAutoSelectRef.current !== currentTeacher?.id) {
      lastTeacherForAutoSelectRef.current = currentTeacher?.id;
      manualClassChoiceRef.current = false;
    }

    if (myActivities.length === 0) {
      setSelectedClassActivityId('');
      return;
    }

    const existsInMyActivities = myActivities.some(a => a.id === selectedClassActivityId);
    if (!manualClassChoiceRef.current || !existsInMyActivities) {
      const targetId = autoDetectedMatch?.activity.id || myActivities[0]?.id || '';
      if (targetId && targetId !== selectedClassActivityId) {
        setSelectedClassActivityId(targetId);
      }
    }
  }, [myActivities, currentTeacher?.id, autoDetectedMatch, selectedClassActivityId]);

  const todayStr = formatIsoDateLocal(new Date());
  const dayNamesShort = useMemo(
    () => [
      t('common.daysShort.d0'),
      t('common.daysShort.d1'),
      t('common.daysShort.d2'),
      t('common.daysShort.d3'),
      t('common.daysShort.d4'),
      t('common.daysShort.d5'),
      t('common.daysShort.d6')
    ],
    [t]
  );

  const [sessionDate, setSessionDate] = useState<string>(todayStr);
  const [sessionTopic, setSessionTopic] = useState<string>('');
  const [sessionDuration, setSessionDuration] = useState<number>(75);
  const [sessionRoomOverride, setSessionRoomOverride] = useState<string>('');
  const [sessionNotice, setSessionNotice] = useState<string>('');
  const [isSessionChangesOpen, setIsSessionChangesOpen] = useState(false);

  // Registro de asistencia en memoria para la sesión activa { [studentId]: 'present' | 'absent' | 'partial' }
  const [attendanceMap, setAttendanceMap] = useState<Record<string, 'present' | 'absent' | 'partial'>>({});

  // Control de cobro parcial desplegado por alumno { [studentId]: boolean }
  const [partialInputOpen, setPartialInputOpen] = useState<Record<string, boolean>>({});
  const [partialAmountMap, setPartialAmountMap] = useState<Record<string, number>>({});
  const [paymentMethodMap, setPaymentMethodMap] = useState<Record<string, PaymentMethod>>({});
  const defaultClassMethod: 'cash' | 'bizum' = 'cash';
  const [showOnlyUnpaidStudents, setShowOnlyUnpaidStudents] = useState(false);
  const [busyPaymentKeys, setBusyPaymentKeys] = useState<Record<string, boolean>>({});

  // Modal de confirmación para anular/desmarcar pago o quitar alumno de un taller
  const [confirmDialog, setConfirmDialog] = useState<
    | {
        type: 'delete_payment';
        paymentId: string;
        studentId?: string;
        studentName: string;
        amount: number;
      }
    | {
        type: 'remove_student';
        studentId: string;
        studentName: string;
        activityId: string;
        activityName: string;
      }
    | null
  >(null);
  const [isConfirmBusy, setIsConfirmBusy] = useState(false);

  // Acordeón del selector de taller/clase (incluye la lista de alumnos inscritos), calendario y registro fuera de horario
  const [isWorkshopAccordionOpen, setIsWorkshopAccordionOpen] = useState(true);
  const [selectedWorkshopDetail, setSelectedWorkshopDetail] = useState<Activity | null>(null);
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const [calendarViewMonth, setCalendarViewMonth] = useState<{ year: number; month: number }>(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const calendarContainerRef = useRef<HTMLDivElement | null>(null);
  const [unscheduledTopic, setUnscheduledTopic] = useState('');
  const [unscheduledDuration, setUnscheduledDuration] = useState<number>(75);
  const [unscheduledPrefillPresent, setUnscheduledPrefillPresent] = useState(true);
  const [isRegisteringUnscheduled, setIsRegisteringUnscheduled] = useState(false);

  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);
  const [classActionError, setClassActionError] = useState<string | null>(null);
  const saveSuccessTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (saveSuccessTimerRef.current) {
        window.clearTimeout(saveSuccessTimerRef.current);
      }
    };
  }, []);
  const scheduleSaveSuccessClear = (delayMs = 4000) => {
    if (saveSuccessTimerRef.current) {
      window.clearTimeout(saveSuccessTimerRef.current);
    }
    saveSuccessTimerRef.current = window.setTimeout(() => {
      setSaveSuccessMsg(null);
      saveSuccessTimerRef.current = null;
    }, delayMs);
  };
  const [isCollectingAllPresent, setIsCollectingAllPresent] = useState(false);
  const [isMarkingAllPresent, setIsMarkingAllPresent] = useState(false);
  const [bulkConfirmDialog, setBulkConfirmDialog] = useState<
    | {
        type: 'bulk_mark_present' | 'bulk_unmark_present';
        count: number;
        activityName: string;
        date: string;
      }
    | {
        type: 'bulk_collect_all';
        count: number;
        totalAmount: number;
        methodLabel: string;
        activityName: string;
        date: string;
      }
    | {
        type: 'bulk_uncollect_all';
        count: number;
        totalAmount: number;
        activityName: string;
        date: string;
      }
    | null
  >(null);
  const [confirmingAbsenceId, setConfirmingAbsenceId] = useState<string | null>(null);
  const [isReopenModalOpen, setIsReopenModalOpen] = useState(false);
  const [reopenReasonInput, setReopenReasonInput] = useState('');
  const [reopenReasonError, setReopenReasonError] = useState<string | null>(null);
  const [isReopeningClass, setIsReopeningClass] = useState(false);
  const [isClosingClass, setIsClosingClass] = useState(false);
  const [isCloseConfirmModalOpen, setIsCloseConfirmModalOpen] = useState(false);
  const [isUnclosedReminderOpen, setIsUnclosedReminderOpen] = useState(false);
  const [quickPayoutSessionTarget, setQuickPayoutSessionTarget] = useState<{
    activity: Activity;
    date: string;
  } | null>(null);

  // Actividad seleccionada en la sesión activa
  const activeClassActivity = myActivities.find(a => a.id === selectedClassActivityId) || myActivities[0];

  const activeActivitySessions = useMemo(() => {
    if (!activeClassActivity) return [];
    return sessions.filter(s => s.activityId === activeClassActivity.id);
  }, [sessions, activeClassActivity]);

  const classDateOptions = useMemo(() => {
    if (!activeClassActivity) return [];
    const enrollmentDates = students
      .flatMap(st => st.activities)
      .filter(enr => enr.activityId === activeClassActivity.id)
      .map(enr => enr.enrolledSince?.split('T')[0]);
    const recordedDates = activeActivitySessions.map(s => s.date?.slice(0, 10));
    return getActivitySessionDates({
      activity: activeClassActivity,
      startDateCandidates: [
        activeClassActivity.startDate,
        activeClassActivity.createdAt,
        ...recordedDates,
        ...enrollmentDates
      ],
      recordedSessions: activeActivitySessions,
      dayNamesShort,
      todayStr,
      pastDays: 60,
      futureDays: 60
    });
  }, [activeClassActivity, activeActivitySessions, students, dayNamesShort, todayStr]);

  const nearestUpcomingClassDate = useMemo(
    () => findNearestUpcomingClassDate(classDateOptions, todayStr),
    [classDateOptions, todayStr]
  );

  const lastDateAutoActivityRef = useRef<string>('');
  const appliedSelectionNonceRef = useRef<number>(0);

  useEffect(() => {
    if (!initialClassSelection || initialClassSelection.nonce === appliedSelectionNonceRef.current) {
      return;
    }
    const { activityId, date, nonce } = initialClassSelection;
    if (!myActivities.some(a => a.id === activityId)) return;
    appliedSelectionNonceRef.current = nonce;
    manualClassChoiceRef.current = true;
    lastDateAutoActivityRef.current = activityId;
    setActiveTab('class_control');
    setSelectedClassActivityId(activityId);
    if (date) {
      setSessionDate(date);
    }
    setIsWorkshopAccordionOpen(true);
    setIsCalendarOpen(false);
  }, [initialClassSelection, myActivities]);

  useEffect(() => {
    if (!activeClassActivity?.id) return;
    if (lastDateAutoActivityRef.current !== activeClassActivity.id) {
      lastDateAutoActivityRef.current = activeClassActivity.id;
      setSessionDate(nearestUpcomingClassDate);
      setIsCalendarOpen(false);
    }
  }, [activeClassActivity?.id, nearestUpcomingClassDate]);

  useEffect(() => {
    setUnscheduledTopic('');
    setUnscheduledDuration(75);
    setUnscheduledPrefillPresent(true);
    setShowOnlyUnpaidStudents(false);
  }, [sessionDate, activeClassActivity?.id]);

  useEffect(() => {
    if (!isCalendarOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        calendarContainerRef.current &&
        !calendarContainerRef.current.contains(e.target as Node)
      ) {
        setIsCalendarOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsCalendarOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isCalendarOpen]);

  const recordedSessionDatesSet = useMemo(() => {
    return new Set(
      activeActivitySessions.map(s => (s.date || '').slice(0, 10)).filter(Boolean)
    );
  }, [activeActivitySessions]);

  const closedSessionDatesSet = useMemo(() => {
    return new Set(
      activeActivitySessions
        .filter(s => Boolean(s.isClosed))
        .map(s => (s.date || '').slice(0, 10))
        .filter(Boolean)
    );
  }, [activeActivitySessions]);

  const isSelectedDateInClassDropdown = useMemo(
    () => classDateOptions.some(opt => opt.dateStr === sessionDate),
    [classDateOptions, sessionDate]
  );

  // Alumnos matriculados en la actividad de la sesión activa
  const enrolledStudentsInClass = useMemo(() => {
    if (!activeClassActivity) return [];
    return students.filter(s =>
      s.activities.some(act => act.activityId === activeClassActivity.id)
    );
  }, [students, activeClassActivity]);

  // Sesión ya guardada para la actividad/fecha/monitor seleccionados
  const matchingClassSession = useMemo(() => {
    if (!activeClassActivity || !currentTeacher?.id) return undefined;
    return (
      sessions.find(
        s =>
          s.activityId === activeClassActivity.id &&
          s.teacherId === currentTeacher.id &&
          s.date?.slice(0, 10) === sessionDate
      ) ||
      sessions.find(
        s =>
          s.activityId === activeClassActivity.id &&
          s.date?.slice(0, 10) === sessionDate
      )
    );
  }, [sessions, activeClassActivity, currentTeacher?.id, sessionDate]);

  const isCurrentClassClosed = Boolean(matchingClassSession?.isClosed);
  const autoCloseCfg = useMemo(() => parseClassAutoCloseConfig(appConfigs), [appConfigs]);
  const unclosedPastSessions = useMemo(() => {
    if (!currentTeacher?.id || myActivities.length === 0) return [];
    const now = new Date();
    const minDateObj = parseIsoDateLocal(todayStr) || now;
    minDateObj.setDate(minDateObj.getDate() - 21);
    const minDateStr = formatIsoDateLocal(minDateObj);

    return sessions
      .filter(s => {
        if (s.isClosed || s.teacherId !== currentTeacher.id) return false;
        const cleanDate = (s.date || '').slice(0, 10);
        if (!cleanDate || cleanDate < minDateStr || cleanDate > todayStr) return false;
        const act = myActivities.find(a => a.id === s.activityId);
        if (!act) return false;
        if (!isClassSessionPast(act, cleanDate, now)) return false;
        if (
          isAutoClosePending &&
          autoCloseCfg.enabled &&
          shouldAutoCloseSession({
            session: s,
            activity: act,
            delayHours: autoCloseCfg.delayHours,
            now
          })
        ) {
          return false;
        }
        return true;
      })
      .map(s => ({
        session: s,
        activity: myActivities.find(a => a.id === s.activityId)!,
        dateStr: (s.date || '').slice(0, 10)
      }))
      .sort((a, b) => b.dateStr.localeCompare(a.dateStr));
  }, [
    sessions,
    currentTeacher?.id,
    myActivities,
    todayStr,
    isAutoClosePending,
    autoCloseCfg.enabled,
    autoCloseCfg.delayHours
  ]);
  const actorClassRole: 'profesor' | 'administrador' =
    currentRole === UserRole.Admin ? 'administrador' : 'profesor';

  const formatClosedTimestamp = (iso?: string) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const localeCode = language === 'gl' ? 'gl-ES' : language === 'en' ? 'en-US' : 'es-ES';
    return d.toLocaleString(localeCode, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const isUnscheduledSelectedDate = useMemo(() => {
    if (!activeClassActivity || !sessionDate) return false;
    if (matchingClassSession) return false;
    if (recordedSessionDatesSet.has(sessionDate)) return false;
    return !isDateInActivitySchedule(activeClassActivity, sessionDate);
  }, [activeClassActivity, sessionDate, matchingClassSession, recordedSessionDatesSet]);

  const calendarMonthLabel = useMemo(() => {
    const localeCode = language === 'gl' ? 'gl-ES' : language === 'en' ? 'en-US' : 'es-ES';
    const d = new Date(calendarViewMonth.year, calendarViewMonth.month, 1);
    return d.toLocaleDateString(localeCode, { month: 'long', year: 'numeric' });
  }, [calendarViewMonth, language]);

  const calendarWeekdayHeaders = useMemo(
    () => [
      dayNamesShort[1],
      dayNamesShort[2],
      dayNamesShort[3],
      dayNamesShort[4],
      dayNamesShort[5],
      dayNamesShort[6],
      dayNamesShort[0]
    ],
    [dayNamesShort]
  );

  const calendarGridCells = useMemo(() => {
    const { year, month } = calendarViewMonth;
    const firstOfMonth = new Date(year, month, 1);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const startOffset = (firstOfMonth.getDay() + 6) % 7;
    const cells: Array<
      | {
          key: string;
          day: number;
          dateStr: string;
          isToday: boolean;
          isSelected: boolean;
          isPast: boolean;
          hasRecorded: boolean;
          isClosed: boolean;
          isScheduled: boolean;
        }
      | null
    > = [];

    for (let i = 0; i < startOffset; i++) {
      cells.push(null);
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const cellDate = new Date(year, month, day);
      const dateStr = formatIsoDateLocal(cellDate);
      cells.push({
        key: dateStr,
        day,
        dateStr,
        isToday: dateStr === todayStr,
        isSelected: dateStr === sessionDate,
        isPast: dateStr < todayStr,
        hasRecorded: recordedSessionDatesSet.has(dateStr),
        isClosed: closedSessionDatesSet.has(dateStr),
        isScheduled: isDateInActivitySchedule(activeClassActivity, dateStr)
      });
    }

    return cells;
  }, [
    calendarViewMonth,
    todayStr,
    sessionDate,
    recordedSessionDatesSet,
    closedSessionDatesSet,
    activeClassActivity
  ]);

  const handleToggleCalendar = () => {
    setIsCalendarOpen(prev => {
      const next = !prev;
      if (next) {
        const parsed = parseIsoDateLocal(sessionDate) || new Date();
        setCalendarViewMonth({ year: parsed.getFullYear(), month: parsed.getMonth() });
      }
      return next;
    });
  };

  const shiftCalendarMonth = (delta: number) => {
    setCalendarViewMonth(prev => {
      const d = new Date(prev.year, prev.month + delta, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
  };

  // Ausencias avisadas, pendientes o aprobadas por alumnos para la actividad y fecha seleccionadas
  const reportedAbsencesByStudentId = useMemo(() => {
    const map = new Map<string, { id: string; status: StudentAbsence['status']; reason?: string }>();
    if (!activeClassActivity) return map;
    const cleanSessionDate = sessionDate.slice(0, 10);
    for (const a of studentAbsences) {
      if (
        a.activityId === activeClassActivity.id &&
        a.sessionDate?.slice(0, 10) === cleanSessionDate &&
        (a.status === 'reported' || a.status === 'pending' || a.status === 'approved')
      ) {
        map.set(a.studentId, { id: a.id, status: a.status, reason: a.reason });
      }
    }
    return map;
  }, [studentAbsences, activeClassActivity, sessionDate]);

  const normalizeSessionNotes = (rawTopic?: string | null, activityName?: string): string => {
    const trimmed = (rawTopic || '').trim();
    if (!trimmed) return '';
    if (
      activityName &&
      (trimmed === `Clase de ${activityName}` ||
        trimmed === t('teacherPortal.messages.defaultSessionTopic', { activity: activityName }))
    ) {
      return '';
    }
    return rawTopic || '';
  };

  const sessionContextKey = `${activeClassActivity?.id || ''}::${currentTeacher?.id || ''}::${sessionDate}`;
  const lastSessionContextKeyRef = useRef<string>('');
  const lastLoadedSessionIdRef = useRef<string>('');
  const lastHydratedTopicRef = useRef<string>('');
  const isSessionTopicDirtyRef = useRef<boolean>(false);
  const lastHydratedRoomOverrideRef = useRef<string>('');
  const lastHydratedSessionNoticeRef = useRef<string>('');
  const isSessionChangesDirtyRef = useRef<boolean>(false);
  const prefilledAbsenceKeysRef = useRef<Set<string>>(new Set());
  const manualAttendanceOverridesRef = useRef<Set<string>>(new Set());
  const prevReportedAbsenceIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const sessionIdKey = matchingClassSession?.id || 'none';
    const contextChanged = lastSessionContextKeyRef.current !== sessionContextKey;
    const hydratedTopic = normalizeSessionNotes(matchingClassSession?.topic, activeClassActivity?.name);
    const hydratedRoomOverride = (matchingClassSession?.roomOverride || '').trim();
    const hydratedSessionNotice = (matchingClassSession?.sessionNotice || '').trim();

    if (contextChanged) {
      lastSessionContextKeyRef.current = sessionContextKey;
      lastLoadedSessionIdRef.current = sessionIdKey;
      isSessionTopicDirtyRef.current = false;
      lastHydratedTopicRef.current = hydratedTopic;
      setSessionTopic(hydratedTopic);
      isSessionChangesDirtyRef.current = false;
      lastHydratedRoomOverrideRef.current = hydratedRoomOverride;
      lastHydratedSessionNoticeRef.current = hydratedSessionNotice;
      setSessionRoomOverride(hydratedRoomOverride);
      setSessionNotice(hydratedSessionNotice);
      setIsSessionChangesOpen(Boolean(hydratedRoomOverride || hydratedSessionNotice));
      prevReportedAbsenceIdsRef.current = new Set(reportedAbsencesByStudentId.keys());

      if (matchingClassSession?.attendanceRecords?.length) {
        const hydratedAttendance: Record<string, 'present' | 'absent' | 'partial'> = {};
        matchingClassSession.attendanceRecords.forEach(rec => {
          hydratedAttendance[rec.studentId] = rec.attendance;
        });
        if (!matchingClassSession.isClosed) {
          reportedAbsencesByStudentId.forEach((_, stId) => {
            const overrideKey = `${sessionContextKey}::${stId}`;
            if (!manualAttendanceOverridesRef.current.has(overrideKey)) {
              hydratedAttendance[stId] = 'absent';
              prefilledAbsenceKeysRef.current.add(overrideKey);
            }
          });
        }
        setAttendanceMap(hydratedAttendance);
      } else {
        const prefilledAttendance: Record<string, 'present' | 'absent' | 'partial'> = {};
        reportedAbsencesByStudentId.forEach((_, stId) => {
          prefilledAttendance[stId] = 'absent';
          prefilledAbsenceKeysRef.current.add(`${sessionContextKey}::${stId}`);
        });
        setAttendanceMap(prefilledAttendance);
      }
      return;
    }

    if (lastLoadedSessionIdRef.current !== sessionIdKey) {
      lastLoadedSessionIdRef.current = sessionIdKey;
      if (matchingClassSession?.attendanceRecords?.length) {
        setAttendanceMap(prev => {
          if (Object.keys(prev).length > 0) return prev;
          const hydratedAttendance: Record<string, 'present' | 'absent' | 'partial'> = {};
          matchingClassSession.attendanceRecords?.forEach(rec => {
            hydratedAttendance[rec.studentId] = rec.attendance;
          });
          if (!matchingClassSession.isClosed) {
            reportedAbsencesByStudentId.forEach((_, stId) => {
              const overrideKey = `${sessionContextKey}::${stId}`;
              if (!manualAttendanceOverridesRef.current.has(overrideKey)) {
                hydratedAttendance[stId] = 'absent';
                prefilledAbsenceKeysRef.current.add(overrideKey);
              }
            });
          }
          return hydratedAttendance;
        });
      }
    }

    if (!isSessionTopicDirtyRef.current && hydratedTopic !== lastHydratedTopicRef.current) {
      lastHydratedTopicRef.current = hydratedTopic;
      setSessionTopic(hydratedTopic);
    }

    if (
      !isSessionChangesDirtyRef.current &&
      (hydratedRoomOverride !== lastHydratedRoomOverrideRef.current ||
        hydratedSessionNotice !== lastHydratedSessionNoticeRef.current)
    ) {
      lastHydratedRoomOverrideRef.current = hydratedRoomOverride;
      lastHydratedSessionNoticeRef.current = hydratedSessionNotice;
      setSessionRoomOverride(hydratedRoomOverride);
      setSessionNotice(hydratedSessionNotice);
      if (hydratedRoomOverride || hydratedSessionNotice) {
        setIsSessionChangesOpen(true);
      }
    }
  }, [sessionContextKey, activeClassActivity?.name, matchingClassSession, reportedAbsencesByStudentId]);

  useEffect(() => {
    if (isCurrentClassClosed) {
      prevReportedAbsenceIdsRef.current = new Set(reportedAbsencesByStudentId.keys());
      return;
    }
    const prevIds = prevReportedAbsenceIdsRef.current;
    const currentIds = new Set(reportedAbsencesByStudentId.keys());

    setAttendanceMap(prev => {
      let changed = false;
      const next = { ...prev };

      currentIds.forEach(stId => {
        const trackKey = `${sessionContextKey}::${stId}`;
        const isNewlyReported = !prevIds.has(stId);
        if (
          !manualAttendanceOverridesRef.current.has(trackKey) &&
          (isNewlyReported || (!prefilledAbsenceKeysRef.current.has(trackKey) && next[stId] !== 'absent'))
        ) {
          if (next[stId] !== 'absent') {
            next[stId] = 'absent';
            changed = true;
          }
          prefilledAbsenceKeysRef.current.add(trackKey);
        }
      });

      prevIds.forEach(stId => {
        if (!currentIds.has(stId)) {
          const trackKey = `${sessionContextKey}::${stId}`;
          if (!manualAttendanceOverridesRef.current.has(trackKey) && next[stId] === 'absent') {
            next[stId] = 'present';
            prefilledAbsenceKeysRef.current.delete(trackKey);
            changed = true;
          }
        }
      });

      return changed ? next : prev;
    });

    prevReportedAbsenceIdsRef.current = currentIds;
  }, [isCurrentClassClosed, reportedAbsencesByStudentId, sessionContextKey]);

  const [optimisticMobilePayment, setOptimisticMobilePayment] = useState<
    Record<string, PaymentStatus>
  >({});
  const [optimisticMobilePartialAmount, setOptimisticMobilePartialAmount] = useState<
    Record<string, number>
  >({});
  const mobileDesiredStatusRef = useRef<Record<string, PaymentStatus>>({});
  const mobilePaymentQueueRef = useRef<Record<string, Promise<void> | undefined>>({});
  const mobileLatestPaymentRef = useRef<
    Record<string, { id: string; status: PaymentStatus } | null>
  >({});

  const [mobilePartialModal, setMobilePartialModal] = useState<{
    studentId: string;
    studentName: string;
    fullFee: number;
    alreadyPaid: number;
    defaultAmount: number;
    currentStatus: PaymentStatus;
  } | null>(null);
  const [mobilePartialAmountInput, setMobilePartialAmountInput] = useState<string>('');
  const [mobilePartialMethodInput, setMobilePartialMethodInput] = useState<PaymentMethod>('cash');
  const [mobilePartialError, setMobilePartialError] = useState<string | null>(null);

  useEffect(() => {
    setOptimisticMobilePayment({});
    setOptimisticMobilePartialAmount({});
    mobileDesiredStatusRef.current = {};
    mobileLatestPaymentRef.current = {};
    setMobilePartialModal(null);
    setMobilePartialError(null);
    setBulkConfirmDialog(null);
  }, [activeClassActivity?.id, sessionDate]);

  useEffect(() => {
    if (isCurrentClassClosed && mobilePartialModal) {
      setMobilePartialModal(null);
      setMobilePartialError(null);
    }
  }, [isCurrentClassClosed, mobilePartialModal]);

  const setStudentAttendance = (studentId: string, status: 'present' | 'absent' | 'partial') => {
    if (isCurrentClassClosed) return;
    manualAttendanceOverridesRef.current.add(`${sessionContextKey}::${studentId}`);
    setAttendanceMap(prev => ({ ...prev, [studentId]: status }));
    if (!activeClassActivity || !currentTeacher?.id) return;
    const targetStudent = enrolledStudentsInClass.find(s => s.id === studentId);
    const pay = getStudentPaymentStatus(studentId);
    void upsertSessionAttendance({
      activityId: activeClassActivity.id,
      teacherId: currentTeacher.id,
      date: sessionDate,
      studentId,
      studentName: targetStudent?.name || t('teacherPortal.messages.fallbackStudentName'),
      attendance: status,
      durationMinutes: sessionDuration,
      topic: sessionTopic.trim(),
      roomOverride: sessionRoomOverride.trim() || undefined,
      sessionNotice: sessionNotice.trim() || undefined,
      paid: pay?.status === 'paid' || pay?.status === 'partial',
      paidAmount: pay?.amount,
      paymentMethod: pay?.paymentMethod || 'cash',
      paymentId: pay?.id,
      enrolledStudents: enrolledStudentsInClass.map(s => ({ id: s.id, name: s.name }))
    });
  };

  const toggleMobileAttendance = (studentId: string) => {
    if (isCurrentClassClosed) return;
    const current = attendanceMap[studentId] || 'present';
    const next: 'present' | 'absent' = current === 'absent' ? 'present' : 'absent';
    setStudentAttendance(studentId, next);
  };

  const handleConfirmClassAbsence = async (
    studentId: string,
    studentName: string,
    absenceId: string
  ) => {
    if (confirmingAbsenceId === absenceId) return;
    setConfirmingAbsenceId(absenceId);
    setClassActionError(null);
    setSaveSuccessMsg(null);
    try {
      const res = await respondToStudentAbsenceRequest(absenceId, true);
      if (!res.success) {
        setClassActionError(res.error || t('teacherPortal.workshopsSection.absenceConfirmError'));
        return;
      }
      if (!isCurrentClassClosed) {
        manualAttendanceOverridesRef.current.delete(`${sessionContextKey}::${studentId}`);
        setAttendanceMap(prev => ({ ...prev, [studentId]: 'absent' }));
      }
      setSaveSuccessMsg(
        t('teacherPortal.classControl.absenceConfirmedSaved', { student: studentName })
      );
      scheduleSaveSuccessClear(3500);
    } finally {
      setConfirmingAbsenceId(prev => (prev === absenceId ? null : prev));
    }
  };

  const areAllStudentsPresent =
    enrolledStudentsInClass.length > 0 &&
    enrolledStudentsInClass.every(s => (attendanceMap[s.id] || 'present') !== 'absent');

  const requestBulkAttendanceConfirm = () => {
    if (
      !activeClassActivity ||
      isCurrentClassClosed ||
      enrolledStudentsInClass.length === 0 ||
      isMarkingAllPresent ||
      isCollectingAllPresent
    ) {
      return;
    }
    const willUnmark = areAllStudentsPresent;
    const affectedCount = willUnmark
      ? enrolledStudentsInClass.length
      : enrolledStudentsInClass.filter(s => (attendanceMap[s.id] || 'present') === 'absent').length;

    setBulkConfirmDialog({
      type: willUnmark ? 'bulk_unmark_present' : 'bulk_mark_present',
      count: affectedCount > 0 ? affectedCount : enrolledStudentsInClass.length,
      activityName: activeClassActivity.name,
      date: sessionDate
    });
  };

  const executeBulkAttendanceToggle = async (): Promise<boolean> => {
    if (
      !activeClassActivity ||
      isCurrentClassClosed ||
      enrolledStudentsInClass.length === 0 ||
      isMarkingAllPresent ||
      isCollectingAllPresent
    ) {
      return false;
    }

    setClassActionError(null);
    setSaveSuccessMsg(null);
    setIsMarkingAllPresent(true);

    const nextAttendance: 'present' | 'absent' = areAllStudentsPresent ? 'absent' : 'present';
    const prevAttendanceSnapshot = { ...attendanceMap };
    const updated: Record<string, 'present' | 'absent' | 'partial'> = {};
    const changedStudents: typeof enrolledStudentsInClass = [];

    enrolledStudentsInClass.forEach(s => {
      manualAttendanceOverridesRef.current.add(`${sessionContextKey}::${s.id}`);
      const previousAtt = attendanceMap[s.id] || 'present';
      updated[s.id] = nextAttendance;
      if (previousAtt !== nextAttendance) {
        changedStudents.push(s);
      }
    });

    setAttendanceMap(updated);

    try {
      if (currentTeacher?.id && changedStudents.length > 0) {
        const attendanceRecords = enrolledStudentsInClass.map(s => {
          const pay = getStudentPaymentStatus(s.id, paymentsRef.current);
          return {
            studentId: s.id,
            studentName: s.name,
            attendance: nextAttendance,
            paid: pay?.status === 'paid' || pay?.status === 'partial',
            paidAmount: pay?.amount,
            paymentMethod: pay?.paymentMethod || 'cash',
            paymentId: pay?.id
          };
        });
        const res = await addClassSession({
          activityId: activeClassActivity.id,
          teacherId: currentTeacher.id,
          date: sessionDate,
          attendeesCount: nextAttendance === 'absent' ? 0 : enrolledStudentsInClass.length,
          durationMinutes: sessionDuration,
          topic: sessionTopic.trim(),
          roomOverride: sessionRoomOverride.trim() || undefined,
          sessionNotice: sessionNotice.trim() || undefined,
          attendanceRecords
        });
        if (!res.success) {
          setAttendanceMap(prevAttendanceSnapshot);
          setClassActionError(
            res.error || t('teacherPortal.classControl.bulkAttendanceError')
          );
          return false;
        }
      }

      const affectedCount =
        changedStudents.length > 0 ? changedStudents.length : enrolledStudentsInClass.length;
      setSaveSuccessMsg(
        nextAttendance === 'present'
          ? t('teacherPortal.classControl.markedAllPresentSuccess', { count: affectedCount })
          : t('teacherPortal.classControl.unmarkedAllPresentSuccess', { count: affectedCount })
      );
      scheduleSaveSuccessClear(4000);
      return true;
    } finally {
      setIsMarkingAllPresent(false);
    }
  };

  const getStudentPaymentStatus = (studentId: string, sourcePayments = payments) => {
    if (!activeClassActivity) return null;
    const isMonthly = activeClassActivity.billingMode === 'monthly';
    const targetPeriod = sessionDate.slice(0, 7) || selectedPeriod;
    const matchesPeriodOrDate = (p: (typeof sourcePayments)[number]) =>
      p.studentId === studentId &&
      p.activityId === activeClassActivity.id &&
      (isMonthly
        ? p.periodMonth === targetPeriod ||
          (!p.periodMonth && p.paymentDate?.slice(0, 10) === sessionDate)
        : p.paymentDate?.slice(0, 10) === sessionDate);

    const priority: PaymentStatus[] = ['paid', 'partial', 'exempt', 'overdue', 'pending', 'cancelled'];
    for (const status of priority) {
      const hit = sourcePayments.find(p => matchesPeriodOrDate(p) && p.status === status);
      if (hit) return hit;
    }
    return sourcePayments.find(matchesPeriodOrDate) || null;
  };

  const classSessionStats = (() => {
    let presentCount = 0;
    let settledCount = 0;
    let unpaidCount = 0;
    let unpaidPresentCount = 0;
    let collectedAmount = 0;

    for (const student of enrolledStudentsInClass) {
      const att = attendanceMap[student.id] || 'present';
      if (att !== 'absent') {
        presentCount += 1;
      }

      const enrollment = student.activities.find(a => a.activityId === activeClassActivity?.id);
      const fee = activeClassActivity ? resolveEnrollmentFee(enrollment, activeClassActivity) : 0;
      const payment = getStudentPaymentStatus(student.id);
      const effectiveStatus: PaymentStatus =
        optimisticMobilePayment[student.id] || payment?.status || 'pending';

      if (
        effectiveStatus === 'paid' ||
        effectiveStatus === 'exempt' ||
        effectiveStatus === 'cancelled'
      ) {
        settledCount += 1;
        if (effectiveStatus === 'paid') {
          collectedAmount += payment?.status === 'paid' ? payment.amount : fee;
        }
      } else {
        unpaidCount += 1;
        if (att !== 'absent') {
          unpaidPresentCount += 1;
        }
        if (effectiveStatus === 'partial') {
          collectedAmount += optimisticMobilePartialAmount[student.id] ?? payment?.amount ?? 0;
        }
      }
    }

    return {
      totalCount: enrolledStudentsInClass.length,
      presentCount,
      settledCount,
      unpaidCount,
      unpaidPresentCount,
      collectedAmount: Math.round(collectedAmount * 100) / 100
    };
  })();

  const visibleClassStudents = showOnlyUnpaidStudents
    ? enrolledStudentsInClass.filter(student => {
        const payment = getStudentPaymentStatus(student.id);
        const effectiveStatus: PaymentStatus =
          optimisticMobilePayment[student.id] || payment?.status || 'pending';
        return (
          effectiveStatus !== 'paid' &&
          effectiveStatus !== 'exempt' &&
          effectiveStatus !== 'cancelled'
        );
      })
    : enrolledStudentsInClass;

  const handleConfirmDialogAction = async () => {
    if (!confirmDialog || isCurrentClassClosed) return;
    setIsConfirmBusy(true);
    setClassActionError(null);
    try {
      if (confirmDialog.type === 'delete_payment') {
        const stId = confirmDialog.studentId;
        const pendingQueue = stId ? mobilePaymentQueueRef.current[stId] : undefined;
        if (pendingQueue) {
          await pendingQueue.catch(() => undefined);
        }

        const idsToUnmark = new Set<string>();
        if (confirmDialog.paymentId) {
          idsToUnmark.add(confirmDialog.paymentId);
        }
        if (stId && activeClassActivity) {
          const isMonthly = activeClassActivity.billingMode === 'monthly';
          const targetPeriod = sessionDate.slice(0, 7) || selectedPeriod;
          for (const p of paymentsRef.current) {
            const matchesScope =
              p.studentId === stId &&
              p.activityId === activeClassActivity.id &&
              (isMonthly
                ? p.periodMonth === targetPeriod ||
                  (!p.periodMonth && p.paymentDate?.slice(0, 10) === sessionDate)
                : p.paymentDate?.slice(0, 10) === sessionDate);
            if (matchesScope && (p.status === 'paid' || p.status === 'partial')) {
              idsToUnmark.add(p.id);
            }
          }
        }

        let firstError: string | undefined;
        for (const payId of idsToUnmark) {
          const delRes = await deletePayment(payId);
          if (!delRes.success && !firstError) {
            firstError = delRes.error || t('teacherPortal.messages.paymentSaveError');
          }
        }

        if (firstError) {
          setClassActionError(firstError);
          setConfirmDialog(null);
          return;
        }

        if (stId) {
          delete mobileDesiredStatusRef.current[stId];
          delete mobileLatestPaymentRef.current[stId];
          setOptimisticMobilePayment(prev => {
            if (!(stId in prev)) return prev;
            const copy = { ...prev };
            delete copy[stId];
            return copy;
          });
          setOptimisticMobilePartialAmount(prev => {
            if (!(stId in prev)) return prev;
            const copy = { ...prev };
            delete copy[stId];
            return copy;
          });

          if (activeClassActivity && currentTeacher?.id) {
            const effectiveAtt = attendanceMap[stId] || 'present';
            await upsertSessionAttendance({
              activityId: activeClassActivity.id,
              teacherId: currentTeacher.id,
              date: sessionDate,
              studentId: stId,
              studentName: confirmDialog.studentName,
              attendance: effectiveAtt,
              durationMinutes: sessionDuration,
              topic: sessionTopic.trim(),
              roomOverride: sessionRoomOverride.trim() || undefined,
              sessionNotice: sessionNotice.trim() || undefined,
              paid: false,
              paidAmount: 0,
              paymentMethod: paymentMethodMap[stId] || defaultClassMethod,
              paymentId: undefined,
              enrolledStudents: enrolledStudentsInClass.map(st => ({ id: st.id, name: st.name }))
            });
          }
        }
      } else if (confirmDialog.type === 'remove_student') {
        const res = await unenrollStudentFromActivity(
          confirmDialog.studentId,
          confirmDialog.activityId
        );
        if (res.success) {
          setSaveSuccessMsg(
            t('teacherPortal.messages.studentRemoved', {
              student: confirmDialog.studentName,
              activity: confirmDialog.activityName
            })
          );
          scheduleSaveSuccessClear(4000);
        } else {
          setClassActionError(res.error || t('teacherPortal.messages.removeStudentError'));
        }
      }
      setConfirmDialog(null);
    } finally {
      setIsConfirmBusy(false);
    }
  };

  const handleCollectPayment = async (
    studentId: string,
    fullAmount: number,
    isPartial: boolean = false
  ) => {
    if (!activeClassActivity || isCurrentClassClosed || busyPaymentKeys[studentId]) return;
    setClassActionError(null);

    const defaultPartialAmount =
      fullAmount > 1 ? Math.round((fullAmount / 2) * 100) / 100 : fullAmount;
    const chosenAmount = isPartial
      ? partialAmountMap[studentId] ?? defaultPartialAmount
      : fullAmount;

    if (!Number.isFinite(chosenAmount) || chosenAmount <= 0) {
      setClassActionError(t('teacherPortal.messages.invalidAmountError'));
      return;
    }

    const effectiveIsPartial = isPartial && (fullAmount <= 0 || chosenAmount < fullAmount);
    const chosenMethod = paymentMethodMap[studentId] || defaultClassMethod;

    setBusyPaymentKeys(prev => ({ ...prev, [studentId]: true }));
    try {
      const targetNotes = effectiveIsPartial
        ? t('teacherPortal.messages.partialPaymentNote', {
            paid: chosenAmount,
            total: fullAmount,
            activity: activeClassActivity.name
          })
        : t('teacherPortal.messages.classPaymentNote', {
            activity: activeClassActivity.name
          });
      const existing = getStudentPaymentStatus(studentId, paymentsRef.current);
      let resolvedPaymentId = '';

      if (existing?.id && existing.status !== 'paid') {
        const updRes = await updatePayment(existing.id, {
          amount: chosenAmount,
          status: effectiveIsPartial ? 'partial' : 'paid',
          paymentDate: sessionDate,
          periodMonth: sessionDate.slice(0, 7) || selectedPeriod,
          paymentMethod: chosenMethod,
          notes: targetNotes
        });
        if (!updRes.success) {
          setClassActionError(
            updRes.error ||
              (effectiveIsPartial
                ? t('teacherPortal.messages.partialSaveError')
                : t('teacherPortal.messages.paymentSaveError'))
          );
          return;
        }
        resolvedPaymentId = existing.id;
      } else {
        const receipt = await recordClassPayment({
          studentId,
          activityId: activeClassActivity.id,
          amount: chosenAmount,
          isPartial: effectiveIsPartial,
          paymentMethod: chosenMethod,
          date: sessionDate,
          periodMonth: sessionDate.slice(0, 7) || selectedPeriod,
          notes: targetNotes
        });

        if (!receipt) {
          setClassActionError(
            effectiveIsPartial
              ? t('teacherPortal.messages.partialSaveError')
              : t('teacherPortal.messages.paymentSaveError')
          );
          return;
        }
        resolvedPaymentId = receipt.id;
      }

      setPartialInputOpen(prev => ({ ...prev, [studentId]: false }));

      const nextAttendance = attendanceMap[studentId] || 'present';
      if (!attendanceMap[studentId]) {
        manualAttendanceOverridesRef.current.add(`${sessionContextKey}::${studentId}`);
        setAttendanceMap(prev => ({ ...prev, [studentId]: 'present' }));
      }

      if (currentTeacher?.id && resolvedPaymentId) {
        const targetStudent = enrolledStudentsInClass.find(s => s.id === studentId);
        await upsertSessionAttendance({
          activityId: activeClassActivity.id,
          teacherId: currentTeacher.id,
          date: sessionDate,
          studentId,
          studentName: targetStudent?.name || t('teacherPortal.messages.fallbackStudentName'),
          attendance: nextAttendance,
          durationMinutes: sessionDuration,
          topic: sessionTopic.trim(),
          roomOverride: sessionRoomOverride.trim() || undefined,
          sessionNotice: sessionNotice.trim() || undefined,
          paid: true,
          paidAmount: chosenAmount,
          paymentMethod: chosenMethod,
          paymentId: resolvedPaymentId,
          enrolledStudents: enrolledStudentsInClass.map(s => ({ id: s.id, name: s.name }))
        });
      }
    } finally {
      setBusyPaymentKeys(prev => {
        const next = { ...prev };
        delete next[studentId];
        return next;
      });
    }
  };

  const handleCompletePartialPayment = async (paymentId: string, fullAmount: number) => {
    if (!activeClassActivity || isCurrentClassClosed || busyPaymentKeys[paymentId]) return;
    setClassActionError(null);
    setBusyPaymentKeys(prev => ({ ...prev, [paymentId]: true }));
    try {
      const updRes = await updatePayment(paymentId, {
        amount: fullAmount,
        status: 'paid',
        paymentDate: sessionDate,
        notes: t('teacherPortal.messages.completedPartialNote', {
          total: fullAmount,
          activity: activeClassActivity.name
        })
      });
      if (!updRes.success) {
        setClassActionError(updRes.error || t('teacherPortal.messages.paymentSaveError'));
      }
    } finally {
      setBusyPaymentKeys(prev => {
        const next = { ...prev };
        delete next[paymentId];
        return next;
      });
    }
  };

  const paymentActionsRef = useRef({
    recordClassPayment,
    updatePayment,
    deletePayment,
    getStudentPaymentStatus,
    t
  });
  paymentActionsRef.current = {
    recordClassPayment,
    updatePayment,
    deletePayment,
    getStudentPaymentStatus,
    t
  };

  const getMobilePaymentMeta = (status: PaymentStatus) => {
    switch (status) {
      case 'paid':
        return {
          code: t('teacherPortal.classControl.shortPaid'),
          fullLabel: t('teacherPortal.classControl.paymentPaidFull'),
          buttonClass:
            'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/45',
          rowClass: 'border-emerald-500/35 bg-emerald-50/30 dark:bg-emerald-950/15'
        };
      case 'partial':
        return {
          code: t('teacherPortal.classControl.shortPartial'),
          fullLabel: t('teacherPortal.classControl.paymentPartialFull'),
          buttonClass:
            'bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-500/50',
          rowClass: 'border-amber-500/40 bg-amber-50/30 dark:bg-amber-950/15'
        };
      case 'overdue':
        return {
          code: t('teacherPortal.classControl.shortOverdue'),
          fullLabel: t('teacherPortal.classControl.paymentOverdueFull'),
          buttonClass:
            'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/45',
          rowClass: 'border-rose-500/35 bg-rose-50/25 dark:bg-rose-950/15'
        };
      case 'exempt':
        return {
          code: t('teacherPortal.classControl.shortExempt'),
          fullLabel: t('teacherPortal.classControl.paymentExemptFull'),
          buttonClass:
            'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/45',
          rowClass: 'border-sky-500/35 bg-sky-50/25 dark:bg-sky-950/15'
        };
      case 'cancelled':
        return {
          code: t('teacherPortal.classControl.shortCancelled'),
          fullLabel: t('teacherPortal.classControl.paymentCancelledFull'),
          buttonClass:
            'bg-zinc-200/80 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400 border-zinc-300 dark:border-zinc-700 line-through',
          rowClass: 'border-zinc-300/70 dark:border-zinc-700/70 bg-zinc-50/60 dark:bg-zinc-900/40'
        };
      case 'pending':
      default:
        return {
          code: t('teacherPortal.classControl.shortPending'),
          fullLabel: t('teacherPortal.classControl.paymentPendingFull'),
          buttonClass:
            'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700',
          rowClass: 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
        };
    }
  };

  const applyMobilePaymentStatus = (
    studentId: string,
    studentFee: number,
    nextStatus: PaymentStatus,
    overridePartialAmount?: number,
    overrideMethod?: PaymentMethod
  ) => {
    if (!activeClassActivity || isCurrentClassClosed) return;
    setClassActionError(null);

    mobileDesiredStatusRef.current[studentId] = nextStatus;
    setOptimisticMobilePayment(prev => ({ ...prev, [studentId]: nextStatus }));
    if (nextStatus === 'partial') {
      const previewAmount =
        overridePartialAmount !== undefined
          ? overridePartialAmount
          : studentFee > 1
          ? Math.round((studentFee / 2) * 100) / 100
          : studentFee > 0
          ? studentFee
          : 10;
      setOptimisticMobilePartialAmount(prev => ({ ...prev, [studentId]: previewAmount }));
    } else {
      setOptimisticMobilePartialAmount(prev => {
        if (!(studentId in prev)) return prev;
        const copy = { ...prev };
        delete copy[studentId];
        return copy;
      });
    }

    const chosenMethod = overrideMethod || paymentMethodMap[studentId] || defaultClassMethod;
    if (overrideMethod) {
      setPaymentMethodMap(prev => ({ ...prev, [studentId]: overrideMethod }));
    }
    const fullFee = studentFee > 0 ? studentFee : 10;
    const partialAmount =
      overridePartialAmount !== undefined
        ? overridePartialAmount
        : fullFee > 1
        ? Math.round((fullFee / 2) * 100) / 100
        : fullFee;
    const activitySnapshot = activeClassActivity;
    const dateSnapshot = sessionDate;
    const teacherSnapshot = currentTeacher;
    const topicSnapshot = sessionTopic.trim();
    const durationSnapshot = sessionDuration;
    const rosterSnapshot = enrolledStudentsInClass.map(st => ({ id: st.id, name: st.name }));
    const studentObj = enrolledStudentsInClass.find(st => st.id === studentId);
    const studentNameSnapshot = studentObj?.name || t('teacherPortal.messages.fallbackStudentName');
    const attendanceSnapshot = attendanceMap[studentId] || 'present';

    const prevTask = mobilePaymentQueueRef.current[studentId] || Promise.resolve();
    const nextTask = prevTask
      .catch(() => undefined)
      .then(async () => {
        const actions = paymentActionsRef.current;

        if (mobileLatestPaymentRef.current[studentId] === undefined) {
          const liveExisting = actions.getStudentPaymentStatus(studentId, paymentsRef.current);
          mobileLatestPaymentRef.current[studentId] = liveExisting
            ? {
                id: liveExisting.id,
                status: liveExisting.status
              }
            : null;
        }

        const tracked = mobileLatestPaymentRef.current[studentId];

        if (nextStatus === 'pending') {
          if (tracked?.id) {
            const delRes = await actions.deletePayment(tracked.id);
            if (!delRes.success) {
              delete mobileDesiredStatusRef.current[studentId];
              delete mobileLatestPaymentRef.current[studentId];
              setClassActionError(
                delRes.error || actions.t('teacherPortal.messages.paymentSaveError')
              );
              return;
            }
          }
          mobileLatestPaymentRef.current[studentId] = null;
          if (teacherSnapshot?.id) {
            await upsertSessionAttendance({
              activityId: activitySnapshot.id,
              teacherId: teacherSnapshot.id,
              date: dateSnapshot,
              studentId,
              studentName: studentNameSnapshot,
              attendance: attendanceSnapshot,
              durationMinutes: durationSnapshot,
              topic: topicSnapshot,
              paid: false,
              paidAmount: 0,
              paymentMethod: chosenMethod,
              paymentId: undefined,
              enrolledStudents: rosterSnapshot
            });
          }
          return;
        }

        const targetAmount =
          nextStatus === 'paid'
            ? overridePartialAmount ?? fullFee
            : nextStatus === 'overdue'
            ? fullFee
            : nextStatus === 'partial'
            ? partialAmount
            : 0;

        const targetNotes =
          nextStatus === 'paid'
            ? actions.t('teacherPortal.messages.classPaymentNote', {
                activity: activitySnapshot.name
              })
            : nextStatus === 'partial'
            ? actions.t('teacherPortal.messages.partialPaymentNote', {
                paid: partialAmount,
                total: fullFee,
                activity: activitySnapshot.name
              })
            : nextStatus === 'overdue'
            ? actions.t('teacherPortal.messages.overduePaymentNote', {
                activity: activitySnapshot.name
              })
            : nextStatus === 'exempt'
            ? actions.t('teacherPortal.messages.exemptPaymentNote', {
                activity: activitySnapshot.name
              })
            : actions.t('teacherPortal.messages.cancelledPaymentNote', {
                activity: activitySnapshot.name
              });

        let resolvedPaymentId = tracked?.id || '';
        if (tracked?.id) {
          const updRes = await actions.updatePayment(tracked.id, {
            amount: targetAmount,
            status: nextStatus,
            paymentDate: dateSnapshot,
            periodMonth: dateSnapshot.slice(0, 7) || selectedPeriod,
            paymentMethod: chosenMethod,
            notes: targetNotes
          });
          if (!updRes.success) {
            delete mobileDesiredStatusRef.current[studentId];
            delete mobileLatestPaymentRef.current[studentId];
            setClassActionError(
              updRes.error ||
                (nextStatus === 'partial'
                  ? actions.t('teacherPortal.messages.mobilePartialSaveError')
                  : actions.t('teacherPortal.messages.paymentSaveError'))
            );
            return;
          }
          mobileLatestPaymentRef.current[studentId] = { id: tracked.id, status: nextStatus };
        } else {
          const created = await actions.recordClassPayment({
            studentId,
            activityId: activitySnapshot.id,
            amount: targetAmount,
            isPartial: nextStatus === 'partial',
            status: nextStatus,
            paymentMethod: chosenMethod,
            date: dateSnapshot,
            periodMonth: dateSnapshot.slice(0, 7) || selectedPeriod,
            notes: targetNotes
          });
          if (created) {
            resolvedPaymentId = created.id;
            mobileLatestPaymentRef.current[studentId] = { id: created.id, status: nextStatus };
          } else {
            delete mobileDesiredStatusRef.current[studentId];
            delete mobileLatestPaymentRef.current[studentId];
            setClassActionError(
              nextStatus === 'partial'
                ? actions.t('teacherPortal.messages.mobilePartialSaveError')
                : actions.t('teacherPortal.messages.paymentSaveError')
            );
            return;
          }
        }

        if (teacherSnapshot?.id) {
          const isSettledOrPartial = nextStatus === 'paid' || nextStatus === 'partial';
          await upsertSessionAttendance({
            activityId: activitySnapshot.id,
            teacherId: teacherSnapshot.id,
            date: dateSnapshot,
            studentId,
            studentName: studentNameSnapshot,
            attendance: attendanceSnapshot,
            durationMinutes: durationSnapshot,
            topic: topicSnapshot,
            paid: isSettledOrPartial,
            paidAmount: isSettledOrPartial ? targetAmount : 0,
            paymentMethod: chosenMethod,
            paymentId: isSettledOrPartial ? resolvedPaymentId || undefined : undefined,
            enrolledStudents: rosterSnapshot
          });
        }
      })
      .finally(() => {
        if (mobilePaymentQueueRef.current[studentId] === nextTask) {
          delete mobileDesiredStatusRef.current[studentId];
          delete mobileLatestPaymentRef.current[studentId];
          setOptimisticMobilePayment(prev => {
            const copy = { ...prev };
            delete copy[studentId];
            return copy;
          });
          setOptimisticMobilePartialAmount(prev => {
            if (!(studentId in prev)) return prev;
            const copy = { ...prev };
            delete copy[studentId];
            return copy;
          });
        }
      });

    mobilePaymentQueueRef.current[studentId] = nextTask;
  };

  const openMobilePartialModal = (studentId: string, studentName: string, studentFee: number) => {
    if (!activeClassActivity || isCurrentClassClosed) return;
    const existingPayment =
      getStudentPaymentStatus(studentId, paymentsRef.current) ||
      getStudentPaymentStatus(studentId);
    const currentStatus: PaymentStatus =
      mobileDesiredStatusRef.current[studentId] ||
      optimisticMobilePayment[studentId] ||
      existingPayment?.status ||
      'pending';
    const fullFee = studentFee > 0 ? studentFee : 10;
    const halfDefault = fullFee > 1 ? Math.round((fullFee / 2) * 100) / 100 : fullFee;
    const hasExistingPartial =
      existingPayment?.status === 'partial' &&
      existingPayment.amount > 0 &&
      existingPayment.amount < fullFee;
    const alreadyPaid = hasExistingPartial ? existingPayment.amount : 0;
    const remainingBalance = hasExistingPartial
      ? Math.round((fullFee - existingPayment.amount) * 100) / 100
      : 0;
    const defaultAmount = remainingBalance > 0 ? remainingBalance : halfDefault;

    setMobilePartialAmountInput(String(defaultAmount));
    setMobilePartialMethodInput(
      paymentMethodMap[studentId] || existingPayment?.paymentMethod || defaultClassMethod
    );
    setMobilePartialError(null);
    setMobilePartialModal({
      studentId,
      studentName,
      fullFee,
      alreadyPaid,
      defaultAmount,
      currentStatus
    });
  };

  const handleToggleMobilePaid = (studentId: string, studentName: string, studentFee: number) => {
    if (!activeClassActivity || isCurrentClassClosed) return;
    setClassActionError(null);

    const existingPayment =
      getStudentPaymentStatus(studentId, paymentsRef.current) ||
      getStudentPaymentStatus(studentId);
    const desiredPending = mobileDesiredStatusRef.current[studentId];
    const currentEffectiveStatus: PaymentStatus =
      desiredPending ||
      optimisticMobilePayment[studentId] ||
      existingPayment?.status ||
      'pending';

    if (currentEffectiveStatus === 'paid' || currentEffectiveStatus === 'partial') {
      if (desiredPending === 'paid' || desiredPending === 'partial') {
        applyMobilePaymentStatus(studentId, studentFee, 'pending');
      } else if (existingPayment?.id) {
        setConfirmDialog({
          type: 'delete_payment',
          paymentId: existingPayment.id,
          studentId,
          studentName,
          amount: existingPayment.amount
        });
      } else {
        applyMobilePaymentStatus(studentId, studentFee, 'pending');
      }
      return;
    }

    applyMobilePaymentStatus(studentId, studentFee, 'paid');
  };

  const handleConfirmMobilePartialModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!mobilePartialModal || isCurrentClassClosed) return;

    const normalized = mobilePartialAmountInput.replace(',', '.').trim();
    const parsedAmount = Number(normalized);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setMobilePartialError(t('teacherPortal.classControl.mobilePartialModal.invalidAmountError'));
      return;
    }

    const roundedAmount = Math.round(parsedAmount * 100) / 100;
    const isFullSettled = mobilePartialModal.fullFee > 0 && roundedAmount >= mobilePartialModal.fullFee;
    const targetStatus: PaymentStatus = isFullSettled ? 'paid' : 'partial';

    applyMobilePaymentStatus(
      mobilePartialModal.studentId,
      mobilePartialModal.fullFee,
      targetStatus,
      roundedAmount,
      mobilePartialMethodInput
    );
    setMobilePartialModal(null);
    setMobilePartialError(null);
  };

  const handleCollectAllPresent = async (): Promise<boolean> => {
    if (!activeClassActivity || isCurrentClassClosed || isCollectingAllPresent) return false;
    setClassActionError(null);
    setSaveSuccessMsg(null);
    const activitySnapshot = activeClassActivity;
    const dateSnapshot = sessionDate;
    const targetPeriodMonth = dateSnapshot.slice(0, 7) || selectedPeriod;
    const teacherSnapshot = currentTeacher;
    const topicSnapshot = sessionTopic.trim();
    const durationSnapshot = sessionDuration;
    const rosterSnapshot = enrolledStudentsInClass.map(st => ({ id: st.id, name: st.name }));

    const pendingTargets = enrolledStudentsInClass.filter(student => {
      const effectiveAttendance = attendanceMap[student.id] || 'present';
      const isPresent = effectiveAttendance === 'present' || effectiveAttendance === 'partial';
      if (!isPresent) return false;

      const existing =
        getStudentPaymentStatus(student.id, paymentsRef.current) ||
        getStudentPaymentStatus(student.id);
      const effectiveStatus = optimisticMobilePayment[student.id] || existing?.status;
      if (
        effectiveStatus === 'paid' ||
        effectiveStatus === 'exempt' ||
        effectiveStatus === 'cancelled'
      ) {
        return false;
      }
      return true;
    });

    if (pendingTargets.length === 0) {
      setSaveSuccessMsg(t('teacherPortal.classControl.noPendingToCollect'));
      scheduleSaveSuccessClear(3500);
      return true;
    }

    setIsCollectingAllPresent(true);
    let collectedCount = 0;
    let failedCount = 0;

    try {
      const tasks = pendingTargets.map(student => {
        const enroll = student.activities.find(a => a.activityId === activitySnapshot.id);
        const fee = resolveEnrollmentFee(enroll, activitySnapshot);
        const fullFee = fee > 0 ? fee : 10;
        const chosenMethod = paymentMethodMap[student.id] || defaultClassMethod;
        const effectiveAttendance = attendanceMap[student.id] || 'present';

        mobileDesiredStatusRef.current[student.id] = 'paid';
        setOptimisticMobilePayment(prev => ({ ...prev, [student.id]: 'paid' }));

        const prevTask = mobilePaymentQueueRef.current[student.id] || Promise.resolve();
        const nextTask = prevTask
          .catch(() => undefined)
          .then(async () => {
            const actions = paymentActionsRef.current;
            const livePayment = getStudentPaymentStatus(student.id, paymentsRef.current);
            if (mobileLatestPaymentRef.current[student.id] === undefined) {
              mobileLatestPaymentRef.current[student.id] = livePayment
                ? {
                    id: livePayment.id,
                    status: livePayment.status
                  }
                : null;
            }
            const tracked = mobileLatestPaymentRef.current[student.id];
            const trackedId = tracked?.id;
            const currentStatus = tracked?.status;
            let resolvedPaymentId = trackedId || '';

            if (trackedId) {
              if (currentStatus === 'exempt' || currentStatus === 'cancelled') {
                return;
              }
              if (currentStatus !== 'paid') {
                const updRes = await actions.updatePayment(trackedId, {
                  amount: fullFee,
                  status: 'paid',
                  paymentDate: dateSnapshot,
                  periodMonth: targetPeriodMonth,
                  paymentMethod: chosenMethod,
                  notes:
                    currentStatus === 'partial'
                      ? actions.t('teacherPortal.messages.completedPartialNote', {
                          total: fullFee,
                          activity: activitySnapshot.name
                        })
                      : actions.t('teacherPortal.messages.classPaymentNote', {
                          activity: activitySnapshot.name
                        })
                });
                if (!updRes.success) {
                  failedCount += 1;
                  return;
                }
              }
              mobileLatestPaymentRef.current[student.id] = { id: trackedId, status: 'paid' };
              collectedCount += 1;
            } else {
              const created = await actions.recordClassPayment({
                studentId: student.id,
                activityId: activitySnapshot.id,
                amount: fullFee,
                isPartial: false,
                status: 'paid',
                paymentMethod: chosenMethod,
                date: dateSnapshot,
                periodMonth: targetPeriodMonth,
                notes: actions.t('teacherPortal.messages.classPaymentNote', {
                  activity: activitySnapshot.name
                })
              });
              if (created) {
                mobileLatestPaymentRef.current[student.id] = { id: created.id, status: 'paid' };
                resolvedPaymentId = created.id;
                collectedCount += 1;
              } else {
                failedCount += 1;
                delete mobileDesiredStatusRef.current[student.id];
                delete mobileLatestPaymentRef.current[student.id];
                return;
              }
            }

            if (teacherSnapshot?.id && resolvedPaymentId) {
              await upsertSessionAttendance({
                activityId: activitySnapshot.id,
                teacherId: teacherSnapshot.id,
                date: dateSnapshot,
                studentId: student.id,
                studentName: student.name,
                attendance: effectiveAttendance,
                durationMinutes: durationSnapshot,
                topic: topicSnapshot,
                paid: true,
                paidAmount: fullFee,
                paymentMethod: chosenMethod,
                paymentId: resolvedPaymentId,
                enrolledStudents: rosterSnapshot
              });
            }
          })
          .finally(() => {
            if (mobilePaymentQueueRef.current[student.id] === nextTask) {
              delete mobileDesiredStatusRef.current[student.id];
              delete mobileLatestPaymentRef.current[student.id];
              setOptimisticMobilePayment(prev => {
                const copy = { ...prev };
                delete copy[student.id];
                return copy;
              });
            }
          });

        mobilePaymentQueueRef.current[student.id] = nextTask;
        return nextTask;
      });

      await Promise.all(tasks);

      if (failedCount > 0) {
        setClassActionError(t('teacherPortal.messages.paymentSaveError'));
        return false;
      } else if (collectedCount > 0) {
        setSaveSuccessMsg(
          t('teacherPortal.classControl.collectedAllSuccess', { count: collectedCount })
        );
        scheduleSaveSuccessClear(4000);
      }
      return true;
    } finally {
      setIsCollectingAllPresent(false);
    }
  };

  const collectAllToggleState = (() => {
    let unpaidCount = 0;
    let uncollectablePaidCount = 0;
    for (const student of enrolledStudentsInClass) {
      const att = attendanceMap[student.id] || 'present';
      if (att === 'absent') continue;
      const existing = getStudentPaymentStatus(student.id);
      const effectiveStatus: PaymentStatus =
        optimisticMobilePayment[student.id] || existing?.status || 'pending';
      if (
        effectiveStatus !== 'paid' &&
        effectiveStatus !== 'exempt' &&
        effectiveStatus !== 'cancelled'
      ) {
        unpaidCount += 1;
      } else if (effectiveStatus === 'paid' && existing?.id) {
        uncollectablePaidCount += 1;
      }
    }
    return {
      unpaidCount,
      uncollectablePaidCount,
      shouldUncollect: unpaidCount === 0 && uncollectablePaidCount > 0
    };
  })();

  const requestBulkCollectToggleConfirm = () => {
    if (
      !activeClassActivity ||
      isCurrentClassClosed ||
      isCollectingAllPresent ||
      isMarkingAllPresent
    ) {
      return;
    }

    if (!collectAllToggleState.shouldUncollect) {
      const pendingTargets = enrolledStudentsInClass.filter(student => {
        const effectiveAttendance = attendanceMap[student.id] || 'present';
        const isPresent = effectiveAttendance === 'present' || effectiveAttendance === 'partial';
        if (!isPresent) return false;

        const existing =
          getStudentPaymentStatus(student.id, paymentsRef.current) ||
          getStudentPaymentStatus(student.id);
        const effectiveStatus = optimisticMobilePayment[student.id] || existing?.status;
        if (
          effectiveStatus === 'paid' ||
          effectiveStatus === 'exempt' ||
          effectiveStatus === 'cancelled'
        ) {
          return false;
        }
        return true;
      });

      if (pendingTargets.length === 0) {
        setSaveSuccessMsg(t('teacherPortal.classControl.noPendingToCollect'));
        scheduleSaveSuccessClear(3500);
        return;
      }

      const totalAmount = pendingTargets.reduce((sum, student) => {
        const enroll = student.activities.find(a => a.activityId === activeClassActivity.id);
        const fee = resolveEnrollmentFee(enroll, activeClassActivity);
        return sum + (fee > 0 ? fee : 10);
      }, 0);

      setBulkConfirmDialog({
        type: 'bulk_collect_all',
        count: pendingTargets.length,
        totalAmount: Math.round(totalAmount * 100) / 100,
        methodLabel: getPaymentMethodLabel(defaultClassMethod, t),
        activityName: activeClassActivity.name,
        date: sessionDate
      });
      return;
    }

    const paidTargets = enrolledStudentsInClass.filter(student => {
      const effectiveAttendance = attendanceMap[student.id] || 'present';
      if (effectiveAttendance === 'absent') return false;
      const existing =
        getStudentPaymentStatus(student.id, paymentsRef.current) ||
        getStudentPaymentStatus(student.id);
      const effectiveStatus = optimisticMobilePayment[student.id] || existing?.status;
      return Boolean((effectiveStatus === 'paid' || effectiveStatus === 'partial') && existing?.id);
    });

    if (paidTargets.length === 0) return;

    const totalAmount = paidTargets.reduce((sum, student) => {
      const existing =
        getStudentPaymentStatus(student.id, paymentsRef.current) ||
        getStudentPaymentStatus(student.id);
      return sum + (existing?.amount || 0);
    }, 0);

    setBulkConfirmDialog({
      type: 'bulk_uncollect_all',
      count: paidTargets.length,
      totalAmount: Math.round(totalAmount * 100) / 100,
      activityName: activeClassActivity.name,
      date: sessionDate
    });
  };

  const handleToggleCollectAllPresent = async (): Promise<boolean> => {
    if (!activeClassActivity || isCurrentClassClosed || isCollectingAllPresent) return false;

    if (!collectAllToggleState.shouldUncollect) {
      return handleCollectAllPresent();
    }

    setClassActionError(null);
    setSaveSuccessMsg(null);
    const activitySnapshot = activeClassActivity;
    const dateSnapshot = sessionDate;
    const teacherSnapshot = currentTeacher;
    const topicSnapshot = sessionTopic.trim();
    const durationSnapshot = sessionDuration;
    const rosterSnapshot = enrolledStudentsInClass.map(st => ({ id: st.id, name: st.name }));

    const paidTargets = enrolledStudentsInClass.filter(student => {
      const effectiveAttendance = attendanceMap[student.id] || 'present';
      if (effectiveAttendance === 'absent') return false;
      const existing =
        getStudentPaymentStatus(student.id, paymentsRef.current) ||
        getStudentPaymentStatus(student.id);
      const effectiveStatus = optimisticMobilePayment[student.id] || existing?.status;
      return Boolean((effectiveStatus === 'paid' || effectiveStatus === 'partial') && existing?.id);
    });

    if (paidTargets.length === 0) return true;

    setIsCollectingAllPresent(true);
    let uncollectedCount = 0;
    let failedCount = 0;

    try {
      const tasks = paidTargets.map(student => {
        const effectiveAttendance = attendanceMap[student.id] || 'present';
        mobileDesiredStatusRef.current[student.id] = 'pending';
        setOptimisticMobilePayment(prev => ({ ...prev, [student.id]: 'pending' }));

        const prevTask = mobilePaymentQueueRef.current[student.id] || Promise.resolve();
        const nextTask = prevTask
          .catch(() => undefined)
          .then(async () => {
            const actions = paymentActionsRef.current;
            const livePayment = getStudentPaymentStatus(student.id, paymentsRef.current);
            if (mobileLatestPaymentRef.current[student.id] === undefined) {
              mobileLatestPaymentRef.current[student.id] = livePayment
                ? {
                    id: livePayment.id,
                    status: livePayment.status
                  }
                : null;
            }
            const tracked = mobileLatestPaymentRef.current[student.id];
            if (tracked?.id) {
              const delRes = await actions.deletePayment(tracked.id);
              if (!delRes.success) {
                failedCount += 1;
                return;
              }
              mobileLatestPaymentRef.current[student.id] = null;
              uncollectedCount += 1;
            }

            if (teacherSnapshot?.id) {
              await upsertSessionAttendance({
                activityId: activitySnapshot.id,
                teacherId: teacherSnapshot.id,
                date: dateSnapshot,
                studentId: student.id,
                studentName: student.name,
                attendance: effectiveAttendance,
                durationMinutes: durationSnapshot,
                topic: topicSnapshot,
                paid: false,
                paidAmount: 0,
                paymentMethod: defaultClassMethod,
                paymentId: undefined,
                enrolledStudents: rosterSnapshot
              });
            }
          })
          .finally(() => {
            if (mobilePaymentQueueRef.current[student.id] === nextTask) {
              delete mobileDesiredStatusRef.current[student.id];
              delete mobileLatestPaymentRef.current[student.id];
              setOptimisticMobilePayment(prev => {
                const copy = { ...prev };
                delete copy[student.id];
                return copy;
              });
            }
          });

        mobilePaymentQueueRef.current[student.id] = nextTask;
        return nextTask;
      });

      await Promise.all(tasks);

      if (failedCount > 0) {
        setClassActionError(t('teacherPortal.messages.paymentSaveError'));
        return false;
      } else if (uncollectedCount > 0) {
        setSaveSuccessMsg(
          t('teacherPortal.classControl.uncollectedAllSuccess', { count: uncollectedCount })
        );
        scheduleSaveSuccessClear(4000);
      }
      return true;
    } finally {
      setIsCollectingAllPresent(false);
    }
  };

  const handleConfirmBulkDialog = async () => {
    if (!bulkConfirmDialog || isMarkingAllPresent || isCollectingAllPresent) return;

    if (
      bulkConfirmDialog.type === 'bulk_mark_present' ||
      bulkConfirmDialog.type === 'bulk_unmark_present'
    ) {
      await executeBulkAttendanceToggle();
      setBulkConfirmDialog(null);
      return;
    }

    if (bulkConfirmDialog.type === 'bulk_collect_all') {
      await handleCollectAllPresent();
      setBulkConfirmDialog(null);
      return;
    }

    if (bulkConfirmDialog.type === 'bulk_uncollect_all') {
      await handleToggleCollectAllPresent();
      setBulkConfirmDialog(null);
    }
  };

  const saveClassSession = async () => {
    if (!activeClassActivity || !currentTeacher?.id || isCurrentClassClosed) return;
    setClassActionError(null);

    const attendanceRecords = enrolledStudentsInClass.map(s => {
      const pay = getStudentPaymentStatus(s.id);
      return {
        studentId: s.id,
        studentName: s.name,
        attendance: attendanceMap[s.id] || 'present',
        paid: pay?.status === 'paid' || pay?.status === 'partial',
        paidAmount: pay?.amount,
        paymentMethod: pay?.paymentMethod,
        paymentId: pay?.id
      };
    });

    const attendees = attendanceRecords.filter(r => r.attendance !== 'absent').length;
    const trimmedNotes = sessionTopic.trim();
    const trimmedRoomOverride = sessionRoomOverride.trim();
    const trimmedSessionNotice = sessionNotice.trim();

    const res = await addClassSession({
      activityId: activeClassActivity.id,
      teacherId: currentTeacher.id,
      date: sessionDate,
      attendeesCount: attendees,
      durationMinutes: sessionDuration,
      topic: trimmedNotes,
      roomOverride: trimmedRoomOverride,
      sessionNotice: trimmedSessionNotice,
      attendanceRecords
    });

    if (!res.success) {
      setClassActionError(res.error || t('teacherPortal.messages.sessionSaveError'));
      return;
    }

    isSessionTopicDirtyRef.current = false;
    lastHydratedTopicRef.current = trimmedNotes;
    setSessionTopic(trimmedNotes);
    isSessionChangesDirtyRef.current = false;
    lastHydratedRoomOverrideRef.current = trimmedRoomOverride;
    lastHydratedSessionNoticeRef.current = trimmedSessionNotice;
    setSessionRoomOverride(trimmedRoomOverride);
    setSessionNotice(trimmedSessionNotice);

    setSaveSuccessMsg(
      trimmedNotes
        ? t('teacherPortal.messages.sessionAndNotesSaved', { date: sessionDate, count: attendees })
        : t('teacherPortal.messages.sessionSaved', { date: sessionDate, count: attendees })
    );
    scheduleSaveSuccessClear(4000);
  };

  const handleSaveClassSession = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveClassSession();
  };

  const handleCloseClass = async () => {
    if (!activeClassActivity || !currentTeacher?.id || isCurrentClassClosed || isClosingClass) return;
    setIsClosingClass(true);
    setClassActionError(null);
    try {
      const attendanceRecords = enrolledStudentsInClass.map(s => {
        const pay = getStudentPaymentStatus(s.id);
        return {
          studentId: s.id,
          studentName: s.name,
          attendance: attendanceMap[s.id] || 'present',
          paid: pay?.status === 'paid' || pay?.status === 'partial',
          paidAmount: pay?.amount,
          paymentMethod: pay?.paymentMethod,
          paymentId: pay?.id
        };
      });

      const attendees = attendanceRecords.filter(r => r.attendance !== 'absent').length;
      const trimmedNotes = sessionTopic.trim();
      const trimmedRoomOverride = sessionRoomOverride.trim();
      const trimmedSessionNotice = sessionNotice.trim();

      isSessionTopicDirtyRef.current = false;
      lastHydratedTopicRef.current = trimmedNotes;
      setSessionTopic(trimmedNotes);
      isSessionChangesDirtyRef.current = false;
      lastHydratedRoomOverrideRef.current = trimmedRoomOverride;
      lastHydratedSessionNoticeRef.current = trimmedSessionNotice;
      setSessionRoomOverride(trimmedRoomOverride);
      setSessionNotice(trimmedSessionNotice);

      const res = await closeClassSession({
        sessionId: matchingClassSession?.id,
        activityId: activeClassActivity.id,
        teacherId: currentTeacher.id,
        date: sessionDate,
        closedBy: actorClassRole,
        attendeesCount: attendees,
        durationMinutes: sessionDuration,
        topic: trimmedNotes,
        roomOverride: trimmedRoomOverride,
        sessionNotice: trimmedSessionNotice,
        attendanceRecords
      });

      if (!res.success && res.error) {
        setClassActionError(res.error);
        return;
      }

      setSaveSuccessMsg(
        t('teacherPortal.messages.classClosedSaved', { date: sessionDate, count: attendees })
      );
      scheduleSaveSuccessClear(4000);
    } finally {
      setIsClosingClass(false);
    }
  };

  const onRequestCloseClass = () => {
    if (!activeClassActivity || !currentTeacher?.id || isCurrentClassClosed || isClosingClass) return;
    if (classSessionStats.unpaidPresentCount > 0) {
      setIsCloseConfirmModalOpen(true);
      return;
    }
    void handleCloseClass();
  };

  const handleCollectPresentAndCloseClass = async () => {
    if (isClosingClass || isCollectingAllPresent) return;
    const collectedOk = await handleCollectAllPresent();
    if (!collectedOk) {
      setIsCloseConfirmModalOpen(false);
      return;
    }
    setIsCloseConfirmModalOpen(false);
    await handleCloseClass();
  };

  const openReopenClassModal = () => {
    setReopenReasonInput('');
    setReopenReasonError(null);
    setIsReopenModalOpen(true);
  };

  const handleConfirmReopenClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClassActivity || !currentTeacher?.id || isReopeningClass) return;
    const trimmedReason = reopenReasonInput.trim();
    if (!trimmedReason) {
      setReopenReasonError(t('teacherPortal.classControl.reopenModal.reasonRequired'));
      return;
    }

    setIsReopeningClass(true);
    setReopenReasonError(null);
    setClassActionError(null);
    try {
      const res = await reopenClassSession({
        sessionId: matchingClassSession?.id,
        activityId: activeClassActivity.id,
        teacherId: currentTeacher.id,
        date: sessionDate,
        reason: trimmedReason,
        reopenedBy: actorClassRole
      });

      if (!res.success) {
        setReopenReasonError(
          res.error || t('teacherPortal.classControl.reopenModal.reasonRequired')
        );
        return;
      }

      setIsReopenModalOpen(false);
      setReopenReasonInput('');
      setSaveSuccessMsg(t('teacherPortal.messages.classReopenedSaved', { date: sessionDate }));
      scheduleSaveSuccessClear(4000);
    } finally {
      setIsReopeningClass(false);
    }
  };

  const handleRegisterUnscheduledClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClassActivity || !currentTeacher?.id || !sessionDate) return;
    setIsRegisteringUnscheduled(true);
    setClassActionError(null);
    try {
      const trimmedTopic = unscheduledTopic.trim();
      const durationVal = Math.max(15, Number(unscheduledDuration) || 75);
      const initialRecords = enrolledStudentsInClass.map(s => {
        const hasAbsence = reportedAbsencesByStudentId.has(s.id);
        const attendance: 'present' | 'absent' =
          !unscheduledPrefillPresent || hasAbsence ? 'absent' : 'present';
        const pay = getStudentPaymentStatus(s.id);
        return {
          studentId: s.id,
          studentName: s.name,
          attendance,
          paid: pay?.status === 'paid' || pay?.status === 'partial',
          paidAmount: pay?.amount,
          paymentMethod: pay?.paymentMethod,
          paymentId: pay?.id
        };
      });
      const attendeesCount = initialRecords.filter(r => r.attendance !== 'absent').length;

      const res = await addClassSession({
        activityId: activeClassActivity.id,
        teacherId: currentTeacher.id,
        date: sessionDate,
        attendeesCount,
        durationMinutes: durationVal,
        topic: trimmedTopic,
        attendanceRecords: initialRecords
      });

      if (!res.success) {
        setClassActionError(res.error || t('teacherPortal.messages.sessionSaveError'));
        return;
      }

      setSessionDuration(durationVal);
      isSessionTopicDirtyRef.current = false;
      lastHydratedTopicRef.current = trimmedTopic;
      setSessionTopic(trimmedTopic);

      setUnscheduledTopic('');
      setSaveSuccessMsg(
        t('teacherPortal.messages.unscheduledClassRegistered', {
          date: sessionDate,
          count: attendeesCount
        })
      );
      scheduleSaveSuccessClear(4000);
    } finally {
      setIsRegisteringUnscheduled(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Banner Principal del Monitor */}
      <div className="rounded-2xl border border-indigo-500/20 bg-gradient-to-r from-indigo-950/30 via-slate-900/50 to-indigo-900/20 p-5 shadow-xs backdrop-blur-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0 flex-1">
            <div className="relative group shrink-0">
              {currentTeacher?.avatar ? (
                <img
                  src={currentTeacher.avatar}
                  alt={currentTeacher.name}
                  className="h-14 w-14 rounded-2xl object-cover border-2 border-indigo-500/40 shadow-md group-hover:border-indigo-400 transition"
                />
              ) : (
                <div
                  aria-label={currentTeacher?.name || t('teacherPortal.banner.portalTag')}
                  className="h-14 w-14 rounded-2xl bg-indigo-500/20 border-2 border-indigo-500/40 shadow-md flex items-center justify-center font-black text-xl text-indigo-200 group-hover:border-indigo-400 transition"
                >
                  {(currentTeacher?.name?.trim()?.[0] || 'M').toUpperCase()}
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  if (onNavigateToProfile) {
                    onNavigateToProfile();
                  } else {
                    setActiveTab('profile');
                  }
                }}
                title={t('teacherPortal.banner.changeAvatarTooltip')}
                className="absolute -bottom-1 -right-1 h-6 w-6 rounded-full bg-indigo-600 text-white flex items-center justify-center shadow-xs hover:bg-indigo-700 transition"
              >
                <Camera className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="min-w-0 flex-1">
            {/* Fila superior: Título del portal a la izquierda + Número de socio a la derecha */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] uppercase font-bold text-indigo-400 tracking-wider truncate">
                {t('teacherPortal.banner.portalTag')}
              </span>

              {formattedMemberNumber && (
                <span className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/30 bg-white/85 dark:bg-slate-900/75 px-2 py-0.5 text-[10px] sm:text-[11px] font-mono font-bold text-indigo-800 dark:text-indigo-200 shadow-2xs whitespace-nowrap shrink-0">
                  <IdCard className="h-3 w-3 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span>{t('common.socioNumberBadge', { number: formattedMemberNumber })}</span>
                </span>
              )}
            </div>

            {/* Debajo del título del portal: textos/insignias secundarias */}
            {/*<div className="mt-1 flex items-center gap-2 flex-wrap">
              <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 whitespace-nowrap shrink-0">
                {currentTeacher?.collectionType === 'personal'
                  ? t('teacherPortal.banner.collectionPersonal')
                  : t('teacherPortal.banner.collectionAssociation')}
              </span>
            </div>*/}

            <h2 className="text-lg font-black text-slate-900 dark:text-white truncate mt-1">
              {t('teacherPortal.banner.greeting', { name: currentTeacher?.name || '' })}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('teacherPortal.banner.summaryStats', {
                activities: myActivities.length,
                students: myStudents.length
              })}
            </p>
          </div>
          </div>

          {currentRole === UserRole.Admin && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                {t('teacherPortal.banner.teacherSelectorLabel')}
              </span>
              <select
                value={currentTeacherId}
                onChange={e => setCurrentTeacherId(e.target.value)}
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-200 focus:outline-indigo-500"
              >
                {teachers.map(teacherItem => (
                  <option key={teacherItem.id} value={teacherItem.id}>
                    {teacherItem.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Banner de solicitudes de inscripción pendientes en los talleres del monitor (colapsado por defecto) */}
      {myPendingRequests.length > 0 && (
        <div className="@container rounded-2xl border border-amber-500/35 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
          <button
            type="button"
            onClick={() => setIsPendingEnrollmentsBannerOpen(prev => !prev)}
            aria-expanded={isPendingEnrollmentsBannerOpen}
            className="w-full min-h-[48px] flex items-center justify-between gap-2 text-left bg-amber-50/85 dark:bg-amber-950/30 hover:bg-amber-100/60 dark:hover:bg-amber-950/45 px-4 py-3 transition"
          >
            <span className="text-xs font-bold text-amber-900 dark:text-amber-200 flex items-center gap-2 min-w-0">
              <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span className="truncate">{t('teacherPortal.pendingBanner.title', { count: myPendingRequests.length })}</span>
            </span>
            {isPendingEnrollmentsBannerOpen ? (
              <ChevronUp className="h-4 w-4 text-amber-700 dark:text-amber-300 shrink-0" />
            ) : (
              <ChevronDown className="h-4 w-4 text-amber-700 dark:text-amber-300 shrink-0" />
            )}
          </button>
          {isPendingEnrollmentsBannerOpen && (
            <div className="border-t border-amber-500/20">
              {portalRequestError && (
                <p className="px-4 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 border-b border-amber-500/15">
                  {portalRequestError}
                </p>
              )}
              <div className="hidden @[680px]:grid @[680px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1.2fr)_150px] items-center gap-3 px-4 py-2 bg-amber-50/40 dark:bg-amber-950/20 border-b border-amber-500/15 text-[10px] font-bold uppercase tracking-wider text-amber-800/80 dark:text-amber-300/80">
                <span>{t('common.columns.student')}</span>
                <span>{t('common.columns.workshop')}</span>
                <span className="text-right">{t('common.columns.actions')}</span>
              </div>
              <div className="divide-y divide-amber-500/15">
                {myPendingRequests.map(req => {
                  const cKey = `c:${req.studentId}:${req.activityId}`;
                  const rKey = `r:${req.studentId}:${req.activityId}`;
                  const isBusy = portalRequestBusyKey === cKey || portalRequestBusyKey === rKey;
                  return (
                    <div
                      key={`${req.studentId}-${req.activityId}`}
                      className="px-4 py-2.5 grid grid-cols-[minmax(0,1fr)_auto] @[680px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1.2fr)_150px] items-center gap-2.5 @[680px]:gap-3 text-xs hover:bg-amber-50/40 dark:hover:bg-amber-950/20 transition"
                    >
                      <div className="min-w-0 flex flex-col gap-0.5 @[680px]:contents">
                        <StudentNameButton
                          name={req.studentName}
                          phone={req.studentPhone}
                          email={req.studentEmail}
                          subtitle={req.activityName}
                          className="font-bold text-slate-900 dark:text-white text-left break-words"
                        />
                        <span className="text-[11px] text-indigo-600 dark:text-indigo-400 font-semibold break-words min-w-0">
                          {req.activityName}
                        </span>
                      </div>
                      <div className="flex items-center justify-end gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            setPortalRequestBusyKey(cKey);
                            setPortalRequestError(null);
                            try {
                              const res = await confirmActivityEnrollment(req.studentId, req.activityId);
                              if (!res.success && res.error) setPortalRequestError(res.error);
                            } finally {
                              setPortalRequestBusyKey(null);
                            }
                          }}
                          title={t('teacherPortal.pendingBanner.confirm')}
                          aria-label={t('teacherPortal.pendingBanner.confirm')}
                          className="inline-flex h-11 min-w-[44px] w-11 @[680px]:w-auto md:h-auto md:min-w-0 items-center justify-center @[680px]:gap-1 rounded-lg bg-emerald-600 @[680px]:px-2.5 md:py-1 text-[11px] font-bold text-white hover:bg-emerald-700 transition disabled:opacity-50 whitespace-nowrap"
                        >
                          {portalRequestBusyKey === cKey ? (
                            <Loader2 className="h-3.5 w-3.5 @[680px]:h-3 @[680px]:w-3 animate-spin" />
                          ) : (
                            <Check className="h-3.5 w-3.5 @[680px]:h-3 @[680px]:w-3" />
                          )}
                          <span className="hidden @[680px]:inline">
                            {portalRequestBusyKey === cKey ? '...' : t('teacherPortal.pendingBanner.confirm')}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            setPortalRequestBusyKey(rKey);
                            setPortalRequestError(null);
                            try {
                              const res = await rejectActivityEnrollment(req.studentId, req.activityId);
                              if (!res.success && res.error) setPortalRequestError(res.error);
                            } finally {
                              setPortalRequestBusyKey(null);
                            }
                          }}
                          title={t('teacherPortal.pendingBanner.rejectTooltip')}
                          aria-label={t('teacherPortal.pendingBanner.rejectAria', {
                            student: req.studentName
                          })}
                          className="inline-flex h-11 w-11 md:h-8 md:w-8 items-center justify-center rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition disabled:opacity-50"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Banner de solicitudes de baja pendientes de revisión por el monitor (colapsado por defecto) */}
      {myPendingDropRequests.length > 0 && (
        <div className="@container rounded-2xl border border-rose-500/35 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
          <button
            type="button"
            onClick={() => setIsPendingDropsBannerOpen(prev => !prev)}
            aria-expanded={isPendingDropsBannerOpen}
            className="w-full min-h-[48px] flex items-center justify-between gap-2 text-left bg-rose-50/85 dark:bg-rose-950/30 hover:bg-rose-100/60 dark:hover:bg-rose-950/45 px-4 py-3 transition"
          >
            <span className="text-xs font-bold text-rose-900 dark:text-rose-200 flex items-center gap-2 min-w-0">
              <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <span className="truncate">{t('teacherPortal.pendingBanner.dropsTitle', { count: myPendingDropRequests.length })}</span>
            </span>
            {isPendingDropsBannerOpen ? (
              <ChevronUp className="h-4 w-4 text-rose-700 dark:text-rose-300 shrink-0" />
            ) : (
              <ChevronDown className="h-4 w-4 text-rose-700 dark:text-rose-300 shrink-0" />
            )}
          </button>
          {isPendingDropsBannerOpen && (
            <div className="border-t border-rose-500/20">
              {portalRequestError && myPendingRequests.length === 0 && (
                <p className="px-4 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 border-b border-rose-500/15">
                  {portalRequestError}
                </p>
              )}
              <div className="hidden @[680px]:grid @[680px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_110px_minmax(0,1.1fr)_156px] items-center gap-3 px-4 py-2 bg-rose-50/40 dark:bg-rose-950/20 border-b border-rose-500/15 text-[10px] font-bold uppercase tracking-wider text-rose-800/80 dark:text-rose-300/80">
                <span>{t('common.columns.student')}</span>
                <span>{t('common.columns.workshop')}</span>
                <span>{t('common.columns.status')}</span>
                <span>{t('common.columns.reason')}</span>
                <span className="text-right">{t('common.columns.actions')}</span>
              </div>
              <div className="divide-y divide-rose-500/15">
                {myPendingDropRequests.map(req => {
                  const rKey = `rd:${req.studentId}:${req.activityId}`;
                  const isBusy = portalRequestBusyKey === rKey || isPortalDropModerating;
                  const debtText =
                    req.unpaidCount > 0
                      ? t('teacherPortal.workshopsSection.debtWarningCount', {
                          count: req.unpaidCount,
                          amount: req.unpaidAmount.toFixed(2)
                        })
                      : t('teacherPortal.workshopsSection.noDebtsShort');
                  return (
                    <div
                      key={`${req.studentId}-${req.activityId}`}
                      className="px-4 py-2.5 grid grid-cols-[minmax(0,1fr)_auto] @[680px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_110px_minmax(0,1.1fr)_156px] items-center gap-2.5 @[680px]:gap-3 text-xs hover:bg-rose-50/40 dark:hover:bg-rose-950/20 transition"
                    >
                      <div className="min-w-0 space-y-0.5 @[680px]:contents">
                        <StudentNameButton
                          name={req.studentName}
                          phone={req.studentPhone}
                          email={req.studentEmail}
                          subtitle={req.activityName}
                          className="font-bold text-slate-900 dark:text-white text-left break-words"
                        />
                        <p className="@[680px]:hidden text-[11px] text-slate-500 dark:text-slate-400 break-words tabular-nums">
                          <span className="font-semibold text-rose-700 dark:text-rose-300">
                            {req.activityName}
                          </span>
                          <span aria-hidden="true"> · </span>
                          <span
                            className={`font-semibold ${
                              req.unpaidCount > 0
                                ? 'text-amber-700 dark:text-amber-300'
                                : 'text-emerald-700 dark:text-emerald-300'
                            }`}
                          >
                            {debtText}
                          </span>
                          {req.dropReason ? ` · "${req.dropReason}"` : ''}
                        </p>
                        <span className="hidden @[680px]:inline text-[11px] text-rose-700 dark:text-rose-300 font-semibold break-words min-w-0">
                          {req.activityName}
                        </span>
                        <div className="hidden @[680px]:block">
                          <span
                            className={`text-[11px] font-bold whitespace-nowrap ${
                              req.unpaidCount > 0
                                ? 'text-amber-700 dark:text-amber-300'
                                : 'text-emerald-700 dark:text-emerald-300'
                            }`}
                          >
                            {debtText}
                          </span>
                        </div>
                        <div className="hidden @[680px]:block min-w-0">
                          {req.dropReason ? (
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 italic break-words block">
                              "{req.dropReason}"
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-300 dark:text-slate-700">—</span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center justify-end gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setPortalDropTarget({
                              studentId: req.studentId,
                              studentName: req.studentName,
                              activityId: req.activityId,
                              activityName: req.activityName,
                              dropRequestedAt: req.dropRequestedAt,
                              dropReason: req.dropReason
                            });
                          }}
                          className="inline-flex min-h-[44px] md:min-h-0 items-center gap-1 rounded-lg bg-amber-600 px-3 py-2 md:px-2.5 md:py-1 text-[11px] font-bold text-white hover:bg-amber-700 transition disabled:opacity-50 whitespace-nowrap"
                        >
                          <AlertTriangle className="h-3 w-3" />
                          <span>{t('teacherPortal.pendingBanner.reviewDrop')}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            setPortalRequestBusyKey(rKey);
                            setPortalRequestError(null);
                            try {
                              const res = await rejectActivityUnenrollment(req.studentId, req.activityId);
                              if (!res.success && res.error) setPortalRequestError(res.error);
                            } finally {
                              setPortalRequestBusyKey(null);
                            }
                          }}
                          title={t('teacherPortal.workshopsSection.rejectDropTooltip')}
                          className="inline-flex h-11 w-11 md:h-8 md:w-8 items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-50"
                        >
                          {portalRequestBusyKey === rKey ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <X className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Banner de solicitudes de ausencia pendientes de confirmación (colapsado por defecto) */}
      {myPendingAbsenceRequests.length > 0 && (
        <div className="@container rounded-2xl border border-sky-500/35 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
          <button
            type="button"
            onClick={() => setIsPendingAbsencesBannerOpen(prev => !prev)}
            aria-expanded={isPendingAbsencesBannerOpen}
            className="w-full min-h-[48px] flex items-center justify-between gap-2 text-left bg-sky-50/85 dark:bg-sky-950/30 hover:bg-sky-100/60 dark:hover:bg-sky-950/45 px-4 py-3 transition"
          >
            <span className="text-xs font-bold text-sky-900 dark:text-sky-200 flex items-center gap-2 min-w-0">
              <CalendarX2 className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
              <span className="truncate">
                {t('teacherPortal.pendingBanner.absencesTitle', {
                  count: myPendingAbsenceRequests.length
                })}
              </span>
            </span>
            {isPendingAbsencesBannerOpen ? (
              <ChevronUp className="h-4 w-4 text-sky-700 dark:text-sky-300 shrink-0" />
            ) : (
              <ChevronDown className="h-4 w-4 text-sky-700 dark:text-sky-300 shrink-0" />
            )}
          </button>
          {isPendingAbsencesBannerOpen && (
            <div className="border-t border-sky-500/20">
              {portalRequestError && myPendingRequests.length === 0 && myPendingDropRequests.length === 0 && (
                <p className="px-4 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 border-b border-sky-500/15">
                  {portalRequestError}
                </p>
              )}
              <div className="hidden @[680px]:grid @[680px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_96px_minmax(0,1.1fr)_144px] items-center gap-3 px-4 py-2 bg-sky-50/40 dark:bg-sky-950/20 border-b border-sky-500/15 text-[10px] font-bold uppercase tracking-wider text-sky-800/80 dark:text-sky-300/80">
                <span>{t('common.columns.student')}</span>
                <span>{t('common.columns.workshop')}</span>
                <span>{t('common.columns.date')}</span>
                <span>{t('common.columns.reason')}</span>
                <span className="text-right">{t('common.columns.actions')}</span>
              </div>
              <div className="divide-y divide-sky-500/15">
                {myPendingAbsenceRequests.map(req => {
                  const aKey = `aa:${req.id}`;
                  const rKey = `ar:${req.id}`;
                  const isBusy = portalRequestBusyKey === aKey || portalRequestBusyKey === rKey;
                  return (
                    <div
                      key={req.id}
                      className="px-4 py-2.5 grid grid-cols-[minmax(0,1fr)_auto] @[680px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_96px_minmax(0,1.1fr)_144px] items-center gap-2.5 @[680px]:gap-3 text-xs hover:bg-sky-50/40 dark:hover:bg-sky-950/20 transition"
                    >
                      <div className="min-w-0 space-y-0.5 @[680px]:contents">
                        <StudentNameButton
                          name={req.studentName}
                          phone={req.studentPhone}
                          email={req.studentEmail}
                          subtitle={`${req.activityName} · ${req.sessionDate}`}
                          className="font-bold text-slate-900 dark:text-white text-left break-words"
                        />
                        <p className="@[680px]:hidden text-[11px] text-slate-500 dark:text-slate-400 break-words tabular-nums">
                          <span className="font-semibold text-sky-700 dark:text-sky-300">
                            {req.activityName}
                          </span>
                          <span aria-hidden="true"> · </span>
                          <span className="font-mono font-semibold text-slate-600 dark:text-slate-300">
                            {req.sessionDate}
                          </span>
                          {req.reason ? ` · "${req.reason}"` : ''}
                        </p>
                        <span className="hidden @[680px]:inline text-[11px] text-sky-700 dark:text-sky-300 font-semibold break-words min-w-0">
                          {req.activityName}
                        </span>
                        <span className="hidden @[680px]:inline font-mono text-[11px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                          {req.sessionDate}
                        </span>
                        <div className="hidden @[680px]:block min-w-0">
                          {req.reason ? (
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 italic break-words block">
                              "{req.reason}"
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-300 dark:text-slate-700">—</span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center justify-end gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            setPortalRequestBusyKey(aKey);
                            setPortalRequestError(null);
                            try {
                              const res = await respondToStudentAbsenceRequest(req.id, true);
                              if (!res.success && res.error) setPortalRequestError(res.error);
                            } finally {
                              setPortalRequestBusyKey(null);
                            }
                          }}
                          title={t('teacherPortal.pendingBanner.confirmAbsence')}
                          aria-label={t('teacherPortal.pendingBanner.confirmAbsence')}
                          className="inline-flex h-11 min-w-[44px] w-11 @[680px]:w-auto md:h-auto md:min-w-0 items-center justify-center @[680px]:gap-1 rounded-lg bg-emerald-600 @[680px]:px-2.5 md:py-1 text-[11px] font-bold text-white hover:bg-emerald-700 transition disabled:opacity-50 whitespace-nowrap"
                        >
                          {portalRequestBusyKey === aKey ? (
                            <Loader2 className="h-3.5 w-3.5 @[680px]:h-3 @[680px]:w-3 animate-spin" />
                          ) : (
                            <Check className="h-3.5 w-3.5 @[680px]:h-3 @[680px]:w-3" />
                          )}
                          <span className="hidden @[680px]:inline">
                            {portalRequestBusyKey === aKey
                              ? '...'
                              : t('teacherPortal.pendingBanner.confirmAbsence')}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            setPortalRequestBusyKey(rKey);
                            setPortalRequestError(null);
                            try {
                              const res = await respondToStudentAbsenceRequest(req.id, false);
                              if (!res.success && res.error) setPortalRequestError(res.error);
                            } finally {
                              setPortalRequestBusyKey(null);
                            }
                          }}
                          title={t('teacherPortal.pendingBanner.rejectAbsenceTooltip')}
                          aria-label={t('teacherPortal.pendingBanner.rejectAbsenceAria', {
                            student: req.studentName
                          })}
                          className="inline-flex h-11 w-11 md:h-8 md:w-8 items-center justify-center rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition disabled:opacity-50"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Banner de mensajes sobre cuotas enviados por alumnos (colapsado por defecto) */}
      {myPaymentMessages.length > 0 && (
        <div className="@container rounded-2xl border border-indigo-500/35 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
          <button
            type="button"
            onClick={() => setIsPendingPaymentMessagesBannerOpen(prev => !prev)}
            aria-expanded={isPendingPaymentMessagesBannerOpen}
            className="w-full min-h-[48px] flex items-center justify-between gap-2 text-left bg-indigo-50/85 dark:bg-indigo-950/30 hover:bg-indigo-100/60 dark:hover:bg-indigo-950/45 px-4 py-3 transition"
          >
            <span className="text-xs font-bold text-indigo-900 dark:text-indigo-200 flex items-center gap-2 min-w-0">
              <MessageSquare className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span className="truncate">
                {myPendingPaymentMessages.length > 0
                  ? t('teacherPortal.paymentMessagesBanner.pendingTitle', {
                      count: myPendingPaymentMessages.length
                    })
                  : t('teacherPortal.paymentMessagesBanner.historyOnlyTitle', {
                      count: myEvaluatedPaymentMessages.length
                    })}
              </span>
            </span>
            {isPendingPaymentMessagesBannerOpen ? (
              <ChevronUp className="h-4 w-4 text-indigo-700 dark:text-indigo-300 shrink-0" />
            ) : (
              <ChevronDown className="h-4 w-4 text-indigo-700 dark:text-indigo-300 shrink-0" />
            )}
          </button>

          {isPendingPaymentMessagesBannerOpen && (
            <div className="border-t border-indigo-500/20">
              {myEvaluatedPaymentMessages.length > 0 && (
                <div className="flex justify-end px-4 py-1.5 bg-slate-50/70 dark:bg-slate-800/30 border-b border-indigo-500/15">
                  <button
                    type="button"
                    onClick={() => setShowEvaluatedPaymentMessages(prev => !prev)}
                    className="min-h-[38px] md:min-h-0 px-2 py-1 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 hover:underline"
                  >
                    {showEvaluatedPaymentMessages
                      ? t('teacherPortal.paymentMessagesBanner.hideEvaluated')
                      : t('teacherPortal.paymentMessagesBanner.showEvaluated', {
                          count: myEvaluatedPaymentMessages.length
                        })}
                  </button>
                </div>
              )}

              {myPendingPaymentMessages.length > 0 && (
                <div>
                  <div className="hidden @[680px]:grid @[680px]:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_110px_minmax(0,1.2fr)_104px] items-center gap-3 px-4 py-2 bg-indigo-50/40 dark:bg-indigo-950/20 border-b border-indigo-500/15 text-[10px] font-bold uppercase tracking-wider text-indigo-800/80 dark:text-indigo-300/80">
                    <span>{t('common.columns.student')}</span>
                    <span>{t('common.columns.workshopAndPeriod')}</span>
                    <span>{t('common.columns.status')}</span>
                    <span>{t('common.columns.reason')}</span>
                    <span className="text-right">{t('common.columns.action')}</span>
                  </div>
                  <div className="divide-y divide-indigo-500/15">
                    {myPendingPaymentMessages.map(msg => {
                      const methodLabel = msg.paymentMethod
                        ? getPaymentMethodLabel(msg.paymentMethod, t)
                        : '';
                      const msgStatusLabel = msg.reportedPaid
                        ? t('teacherPortal.paymentMessagesBanner.reportedPaidBadge')
                        : t('teacherPortal.paymentMessagesBanner.inquiryBadge');
                      return (
                        <div
                          key={msg.id}
                          className="px-4 py-2.5 grid grid-cols-[minmax(0,1fr)_auto] @[680px]:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_110px_minmax(0,1.2fr)_104px] items-center gap-2.5 @[680px]:gap-3 text-xs hover:bg-indigo-50/40 dark:hover:bg-indigo-950/20 transition"
                        >
                          <div className="min-w-0 space-y-0.5 @[680px]:contents">
                            <StudentNameButton
                              name={msg.studentName}
                              phone={msg.studentPhone}
                              email={msg.studentEmail}
                              subtitle={`${msg.activityName} · ${msg.periodMonth}`}
                              className="font-bold text-slate-900 dark:text-white text-left break-words"
                            />
                            <div className="@[680px]:hidden space-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 break-words tabular-nums">
                              <p>
                                <span className="font-semibold text-indigo-700 dark:text-indigo-300">
                                  {msg.activityName}
                                </span>
                                {' · '}
                                {msg.periodMonth}
                                {msg.amount !== undefined ? ` · ${msg.amount.toFixed(2)} €` : ''}
                                {msg.receiptNumber ? ` (${msg.receiptNumber})` : ''}
                                {' · '}
                                <span
                                  className={`font-semibold ${
                                    msg.reportedPaid
                                      ? 'text-emerald-700 dark:text-emerald-300'
                                      : 'text-sky-700 dark:text-sky-300'
                                  }`}
                                >
                                  {msgStatusLabel}
                                </span>
                              </p>
                              {msg.reportedPaid && msg.paidToName && (
                                <p className="text-emerald-700 dark:text-emerald-300 font-semibold">
                                  {t('teacherPortal.paymentMessagesBanner.paidToLine', {
                                    recipient: msg.paidToName,
                                    method: methodLabel ? ` (${methodLabel})` : ''
                                  })}
                                </p>
                              )}
                              {msg.message && <p className="italic">"{msg.message}"</p>}
                            </div>

                            <div className="hidden @[680px]:block min-w-0 space-y-0.5">
                              <span className="text-[11px] text-indigo-700 dark:text-indigo-300 font-semibold break-words block tabular-nums">
                                {msg.activityName} · {msg.periodMonth}
                                {msg.amount !== undefined ? ` · ${msg.amount.toFixed(2)} €` : ''}
                                {msg.receiptNumber ? ` (${msg.receiptNumber})` : ''}
                              </span>
                              {msg.reportedPaid && msg.paidToName && (
                                <span className="text-[11px] text-emerald-800 dark:text-emerald-300 font-semibold block">
                                  {t('teacherPortal.paymentMessagesBanner.paidToLine', {
                                    recipient: msg.paidToName,
                                    method: methodLabel ? ` (${methodLabel})` : ''
                                  })}
                                </span>
                              )}
                            </div>

                            <div className="hidden @[680px]:block">
                              <span
                                className={`text-[11px] font-bold whitespace-nowrap ${
                                  msg.reportedPaid
                                    ? 'text-emerald-700 dark:text-emerald-300'
                                    : 'text-sky-700 dark:text-sky-300'
                                }`}
                              >
                                {msgStatusLabel}
                              </span>
                            </div>

                            <div className="hidden @[680px]:block min-w-0">
                              {msg.message ? (
                                <span className="text-[11px] text-slate-600 dark:text-slate-300 italic break-words block">
                                  "{msg.message}"
                                </span>
                              ) : (
                                <span className="text-[11px] text-slate-300 dark:text-slate-700">—</span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center justify-end shrink-0">
                            <button
                              type="button"
                              onClick={() => openEvaluatePaymentMessageModal(msg)}
                              className="inline-flex min-h-[44px] md:min-h-0 items-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 md:px-2.5 md:py-1.5 text-[11px] font-bold text-white hover:bg-indigo-700 transition shrink-0 whitespace-nowrap"
                            >
                              <ClipboardCheck className="h-3.5 w-3.5" />
                              <span>{t('teacherPortal.paymentMessagesBanner.evaluateButton')}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {showEvaluatedPaymentMessages && myEvaluatedPaymentMessages.length > 0 && (
                <div className="border-t border-slate-200 dark:border-slate-800">
                  <div className="hidden @[680px]:grid @[680px]:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_100px_minmax(0,1.2fr)_110px] items-center gap-3 px-4 py-2 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    <span>{t('common.columns.student')}</span>
                    <span>{t('common.columns.workshopAndPeriod')}</span>
                    <span>{t('common.columns.status')}</span>
                    <span>{t('common.columns.notes')}</span>
                    <span className="text-right">{t('common.columns.action')}</span>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {myEvaluatedPaymentMessages.map(msg => {
                      const isApproved = msg.status === 'approved';
                      const evalStatusLabel = isApproved
                        ? t('teacherPortal.paymentMessagesBanner.statusApproved')
                        : t('teacherPortal.paymentMessagesBanner.statusRejected');
                      return (
                        <div
                          key={msg.id}
                          className="px-4 py-2.5 grid grid-cols-[minmax(0,1fr)_auto] @[680px]:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_100px_minmax(0,1.2fr)_110px] items-center gap-2.5 @[680px]:gap-3 text-xs hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition"
                        >
                          <div className="min-w-0 space-y-0.5 @[680px]:contents">
                            <StudentNameButton
                              name={msg.studentName}
                              phone={msg.studentPhone}
                              email={msg.studentEmail}
                              subtitle={`${msg.activityName} · ${msg.periodMonth}`}
                              className="font-bold text-slate-900 dark:text-white text-left break-words"
                            />
                            <p className="@[680px]:hidden text-[11px] text-slate-500 dark:text-slate-400 break-words tabular-nums">
                              {msg.activityName} · {msg.periodMonth}
                              {msg.paidToName ? ` · ${msg.paidToName}` : ''}
                              {' · '}
                              <span
                                className={`font-semibold ${
                                  isApproved
                                    ? 'text-emerald-700 dark:text-emerald-300'
                                    : 'text-rose-700 dark:text-rose-300'
                                }`}
                              >
                                {evalStatusLabel}
                              </span>
                              {msg.teacherEvaluation
                                ? ` · ${t('teacherPortal.paymentMessagesBanner.evaluationPrefix')} ${msg.teacherEvaluation}`
                                : ''}
                            </p>
                            <span className="hidden @[680px]:inline text-[11px] text-slate-500 dark:text-slate-400 break-words min-w-0">
                              {msg.activityName} · {msg.periodMonth}
                              {msg.paidToName ? ` · ${msg.paidToName}` : ''}
                            </span>
                            <div className="hidden @[680px]:block">
                              <span
                                className={`text-[11px] font-bold whitespace-nowrap ${
                                  isApproved
                                    ? 'text-emerald-700 dark:text-emerald-300'
                                    : 'text-rose-700 dark:text-rose-300'
                                }`}
                              >
                                {evalStatusLabel}
                              </span>
                            </div>
                            <div className="hidden @[680px]:block min-w-0">
                              {msg.teacherEvaluation ? (
                                <span className="text-[11px] text-slate-700 dark:text-slate-300 break-words block">
                                  {t('teacherPortal.paymentMessagesBanner.evaluationPrefix')}{' '}
                                  {msg.teacherEvaluation}
                                </span>
                              ) : (
                                <span className="text-[11px] text-slate-300 dark:text-slate-700">—</span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center justify-end shrink-0">
                            <button
                              type="button"
                              onClick={() => openEvaluatePaymentMessageModal(msg)}
                              className="min-h-[44px] md:min-h-0 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 md:px-2.5 md:py-1 text-[11px] md:text-[10px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 whitespace-nowrap"
                            >
                              {t('teacherPortal.paymentMessagesBanner.reEvaluateButton')}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Pestañas de Navegación Interna del Portal (grid 2x2 visible sin scroll horizontal en móvil) */}
      {currentRole !== UserRole.Monitor && (
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
          <button
            onClick={() => setActiveTab('class_control')}
            className={`flex items-center justify-center sm:justify-start gap-2 rounded-xl px-3 sm:px-4 py-2 text-xs font-bold transition min-h-[44px] w-full sm:w-auto ${
              activeTab === 'class_control'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
          >
            <Calendar className="h-4 w-4 shrink-0" />
            <span className="truncate">{t('teacherPortal.tabs.classControl')}</span>
            <span
              className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse shrink-0"
              aria-hidden="true"
            />
          </button>

          <button
            onClick={() => setActiveTab('workshops')}
            className={`flex items-center justify-center sm:justify-start gap-2 rounded-xl px-3 sm:px-4 py-2 text-xs font-bold transition min-h-[44px] w-full sm:w-auto ${
              activeTab === 'workshops'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
          >
            <Sparkles className="h-4 w-4 shrink-0" />
            <span className="truncate">{t('teacherPortal.tabs.workshops', { count: myActivities.length })}</span>
          </button>

          <button
            onClick={() => setActiveTab('payout')}
            className={`flex items-center justify-center sm:justify-start gap-2 rounded-xl px-3 sm:px-4 py-2 text-xs font-bold transition min-h-[44px] w-full sm:w-auto ${
              activeTab === 'payout'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
          >
            <DollarSign className="h-4 w-4 shrink-0" />
            <span className="truncate">{t('teacherPortal.tabs.payout', { period: selectedPeriod })}</span>
          </button>

          <button
            onClick={() => {
              if (onNavigateToProfile) {
                onNavigateToProfile();
              } else {
                setActiveTab('profile');
              }
            }}
            className={`flex items-center justify-center sm:justify-start gap-2 rounded-xl px-3 sm:px-4 py-2 text-xs font-bold transition min-h-[44px] w-full sm:w-auto ${
              activeTab === 'profile'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
          >
            <Camera className="h-4 w-4 shrink-0" />
            <span className="truncate">{t('teacherPortal.tabs.profile')}</span>
          </button>
        </div>
      )}

      {/* =========================================================================
          PESTAÑA 1: CONTROL DE ASISTENCIA Y COBROS EN CLASE (HERRAMIENTA CLAVE)
          ========================================================================= */}
      {(currentRole === UserRole.Monitor || activeTab === 'class_control') && (
        <div className="space-y-4 sm:space-y-5">
          {unclosedPastSessions.length > 0 && (
            <div className="rounded-2xl border border-amber-500/35 bg-amber-50/75 dark:bg-amber-950/25 px-3.5 py-2.5 shadow-xs space-y-2">
              <button
                type="button"
                onClick={() => setIsUnclosedReminderOpen(prev => !prev)}
                aria-expanded={isUnclosedReminderOpen}
                className="w-full min-h-[44px] md:min-h-0 flex items-center justify-between gap-2 text-left rounded-lg hover:bg-amber-100/50 dark:hover:bg-amber-950/40 px-1 py-1 transition"
              >
                <span className="text-xs font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5 min-w-0">
                  <Lock className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span className="truncate">
                    {unclosedPastSessions.length === 1
                      ? t('teacherPortal.classControl.unclosedReminder.titleOne', {
                          count: unclosedPastSessions.length
                        })
                      : t('teacherPortal.classControl.unclosedReminder.titleMany', {
                          count: unclosedPastSessions.length
                        })}
                  </span>
                </span>
                {isUnclosedReminderOpen ? (
                  <ChevronUp className="h-4 w-4 text-amber-700 dark:text-amber-300 shrink-0" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-amber-700 dark:text-amber-300 shrink-0" />
                )}
              </button>

              {isUnclosedReminderOpen && (
                <div className="divide-y divide-amber-500/15 rounded-xl border border-amber-500/25 bg-white dark:bg-slate-900 overflow-hidden">
                  {unclosedPastSessions.slice(0, 6).map(item => (
                    <div
                      key={item.session.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 dark:text-white truncate">
                          {item.activity.name}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {item.dateStr} · {t('teacherPortal.payoutTab.attendeesCount', { count: item.session.attendeesCount })}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          manualClassChoiceRef.current = true;
                          lastDateAutoActivityRef.current = item.activity.id;
                          setSelectedClassActivityId(item.activity.id);
                          setSessionDate(item.dateStr);
                          setIsWorkshopAccordionOpen(true);
                          setIsCalendarOpen(false);
                          setIsUnclosedReminderOpen(false);
                        }}
                        className="min-h-[44px] md:min-h-[34px] inline-flex items-center justify-center rounded-xl bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700 transition shrink-0 active:scale-95 touch-manipulation"
                      >
                        {t('teacherPortal.classControl.unclosedReminder.reviewButton')}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Acordeón único de Selección de Taller/Clase, Fecha y Alumnos Inscritos */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
            {/* Cabecera con Selector de Taller (sin precio), Info modal y plegado */}
            <div className="px-3.5 sm:px-4 py-3 sm:py-3.5 space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <label
                  htmlFor="teacher-class-control-workshop-select"
                  className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                >
                  {t('teacherPortal.classControl.selectWorkshopLabel')}
                </label>
                {autoDetectedMatch &&
                  autoDetectedMatch.matchType !== 'fallback' &&
                  activeClassActivity?.id === autoDetectedMatch.activity.id && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                      <span aria-hidden="true">·</span>
                      <Clock className="h-3 w-3 shrink-0" />
                      <span>
                        {autoDetectedMatch.matchType === 'live'
                          ? t('teacherPortal.classControl.autoMatchLive')
                          : autoDetectedMatch.matchType === 'upcoming_today'
                          ? t('teacherPortal.classControl.autoMatchUpcomingToday')
                          : t('teacherPortal.classControl.autoMatchEarlierToday')}
                      </span>
                    </span>
                  )}
                {matchingClassSession?.isClosed && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                    <span aria-hidden="true">·</span>
                    <Lock className="h-3 w-3 shrink-0" />
                    <span>{t('teacherPortal.classControl.classClosedBadge')}</span>
                  </span>
                )}
                {sessionRoomOverride.trim() && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                    <MapPin className="h-2.5 w-2.5 shrink-0" />
                    <span>{sessionRoomOverride.trim()}</span>
                  </span>
                )}
                {sessionNotice.trim() && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300">
                    <Info className="h-2.5 w-2.5 shrink-0" />
                    <span className="truncate max-w-[160px]">{sessionNotice.trim()}</span>
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  {myActivities.length === 0 ? (
                    <p className="text-xs text-rose-500">{t('teacherPortal.classControl.noAssignedWorkshops')}</p>
                  ) : (
                    <select
                      id="teacher-class-control-workshop-select"
                      value={activeClassActivity?.id || ''}
                      onChange={e => {
                        manualClassChoiceRef.current = true;
                        setSelectedClassActivityId(e.target.value);
                      }}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm font-extrabold text-slate-900 dark:text-white focus:outline-indigo-500 min-h-[42px] md:min-h-[40px]"
                    >
                      {myActivities.map(a => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {activeClassActivity && (
                  <button
                    type="button"
                    onClick={() => setSelectedWorkshopDetail(activeClassActivity)}
                    aria-label={t('studentPortal.activityDataAria', { name: activeClassActivity.name })}
                    title={t('studentPortal.activityDataAria', { name: activeClassActivity.name })}
                    className="inline-flex items-center justify-center h-[42px] w-[42px] md:h-[40px] md:w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-950/50 dark:hover:text-indigo-300 transition shrink-0 touch-manipulation active:scale-95"
                  >
                    <Info className="h-4 w-4" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setIsWorkshopAccordionOpen(prev => !prev)}
                  aria-expanded={isWorkshopAccordionOpen}
                  aria-label={
                    isWorkshopAccordionOpen
                      ? t('teacherPortal.classControl.accordionToggleCollapse')
                      : t('teacherPortal.classControl.accordionToggleExpand')
                  }
                  className="inline-flex h-[42px] w-[42px] md:h-[40px] md:w-[40px] items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition shrink-0 touch-manipulation active:scale-95"
                >
                  {isWorkshopAccordionOpen ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Contenido del Acordeón: Fecha + Inscribir + Lista de Alumnos */}
            {isWorkshopAccordionOpen && (
              <div className="border-t border-slate-200 dark:border-slate-800 p-3.5 sm:p-4 space-y-3 sm:space-y-4">
                {/* Fila única: Selector de Fecha compacto + botón Calendario + Inscribir alumno */}
                <div className="relative" ref={calendarContainerRef}>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400 truncate">
                      {t('teacherPortal.classControl.classDateLabel')}
                    </label>
                    {isCurrentClassClosed && (
                      <span
                        title={t('teacherPortal.classControl.classClosedBadge')}
                        className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 dark:text-amber-300 shrink-0"
                      >
                        <Lock className="h-3 w-3 shrink-0" />
                        <span>{t('teacherPortal.classControl.classClosedBadge')}</span>
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    <select
                      value={isSelectedDateInClassDropdown ? sessionDate : '__unscheduled__'}
                      onChange={e => {
                        if (e.target.value && e.target.value !== '__unscheduled__') {
                          setSessionDate(e.target.value);
                          setIsCalendarOpen(false);
                        }
                      }}
                      className="w-[46%] sm:w-56 shrink-0 min-w-0 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 sm:px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white focus:outline-indigo-500 min-h-[42px] md:min-h-[40px] tabular-nums"
                    >
                      {!isSelectedDateInClassDropdown && (
                        <option value="__unscheduled__" disabled>
                          {t('teacherPortal.classControl.unscheduledDateOption', { date: sessionDate })}
                        </option>
                      )}
                      {classDateOptions.length === 0 ? (
                        <option value="" disabled>
                          {t('teacherPortal.classControl.classDatesDropdownEmpty')}
                        </option>
                      ) : (
                        classDateOptions.map(opt => (
                          <option key={opt.dateStr} value={opt.dateStr}>
                            {opt.dateLine}
                            {opt.timeLine ? ` · ${opt.timeLine}` : ''}
                            {opt.isToday ? ` · ${t('calendarView.backToToday')}` : ''}
                            {opt.isClosed ? ' · 🔒' : ''}
                          </option>
                        ))
                      )}
                    </select>

                    <button
                      type="button"
                      onClick={handleToggleCalendar}
                      aria-expanded={isCalendarOpen}
                      aria-label={t('teacherPortal.classControl.openCalendarAria')}
                      title={t('teacherPortal.classControl.openCalendarTooltip')}
                      className={`inline-flex h-[42px] w-[42px] md:h-[40px] md:w-[40px] shrink-0 items-center justify-center rounded-xl border transition touch-manipulation active:scale-95 ${
                        isCalendarOpen
                          ? 'border-indigo-600 bg-indigo-600 text-white shadow-xs'
                          : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      <Calendar className="h-4 w-4" />
                    </button>

                    {onOpenEnrollStudent && (
                      <button
                        type="button"
                        onClick={() => onOpenEnrollStudent(activeClassActivity?.id)}
                        title={t('teacherPortal.classControl.enrollInClassButton')}
                        className="flex-1 min-w-0 inline-flex items-center justify-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-50/50 dark:bg-emerald-950/20 px-2 sm:px-3.5 py-2 text-[11px] sm:text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 transition min-h-[42px] md:min-h-[40px]"
                      >
                        <UserPlus className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
                        <span className="truncate sm:hidden">
                          {t('teacherPortal.classControl.enrollInClassShort')}
                        </span>
                        <span className="hidden sm:inline truncate">
                          {t('teacherPortal.classControl.enrollInClassButton')}
                        </span>
                      </button>
                    )}
                  </div>

                      {/* Popover de Calendario con indicadores de clases programadas o pasadas */}
                      {isCalendarOpen && (
                        <div className="absolute left-0 right-0 sm:right-auto sm:w-80 top-full mt-2 z-40 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3.5 shadow-xl space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => shiftCalendarMonth(-1)}
                              aria-label={t('teacherPortal.classControl.calendarPrevMonthAria')}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                            >
                              <ChevronLeft className="h-4 w-4" />
                            </button>

                            <span className="text-xs font-extrabold capitalize text-slate-900 dark:text-white">
                              {calendarMonthLabel}
                            </span>

                            <button
                              type="button"
                              onClick={() => shiftCalendarMonth(1)}
                              aria-label={t('teacherPortal.classControl.calendarNextMonthAria')}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                            >
                              <ChevronRight className="h-4 w-4" />
                            </button>
                          </div>

                          <div className="grid grid-cols-7 gap-1 text-center">
                            {calendarWeekdayHeaders.map((wd, idx) => (
                              <span
                                key={`${wd}-${idx}`}
                                className="text-[10px] font-bold uppercase text-slate-400 py-1"
                              >
                                {wd}
                              </span>
                            ))}

                            {calendarGridCells.map((cell, idx) => {
                              if (!cell) {
                                return <div key={`empty-${idx}`} className="h-9" />;
                              }
                              const hasDot = cell.hasRecorded || cell.isScheduled || cell.isClosed;
                              const dotTitle = cell.isClosed
                                ? `${t('teacherPortal.classControl.classClosedBadge')} (${cell.dateStr})`
                                : cell.hasRecorded
                                ? t('teacherPortal.classControl.calendarDayRecordedTitle', { date: cell.dateStr })
                                : cell.isScheduled
                                ? t('teacherPortal.classControl.calendarDayScheduledTitle', { date: cell.dateStr })
                                : cell.dateStr;

                              return (
                                <button
                                  key={cell.key}
                                  type="button"
                                  title={dotTitle}
                                  onClick={() => {
                                    setSessionDate(cell.dateStr);
                                    setIsCalendarOpen(false);
                                  }}
                                  className={`relative h-9 rounded-lg text-xs tabular-nums flex flex-col items-center justify-center transition touch-manipulation ${
                                    cell.isSelected
                                      ? 'bg-indigo-600 text-white font-bold shadow-xs'
                                      : cell.isToday
                                      ? 'ring-1 ring-indigo-500/60 bg-indigo-50/60 dark:bg-indigo-950/30 font-bold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950/50'
                                      : cell.isPast
                                      ? 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium'
                                      : 'text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold'
                                  }`}
                                >
                                  <span className="leading-none">{cell.day}</span>
                                  {cell.isClosed ? (
                                    <Lock
                                      aria-hidden="true"
                                      className={`mt-0.5 h-2.5 w-2.5 ${
                                        cell.isSelected
                                          ? 'text-white'
                                          : 'text-amber-600 dark:text-amber-400'
                                      }`}
                                    />
                                  ) : (
                                    hasDot && (
                                      <span
                                        aria-hidden="true"
                                        className={`mt-1 h-1.5 w-1.5 rounded-full ${
                                          cell.isSelected
                                            ? 'bg-white'
                                            : cell.hasRecorded
                                            ? 'bg-emerald-500'
                                            : cell.isPast
                                            ? 'bg-amber-500'
                                            : 'bg-indigo-500'
                                        }`}
                                      />
                                    )
                                  )}
                                </button>
                              );
                            })}
                          </div>

                          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                            <div className="flex items-center gap-2.5 flex-wrap">
                              <span className="inline-flex items-center gap-1">
                                <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
                                <span>{t('teacherPortal.classControl.calendarLegendScheduled')}</span>
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                                <span>{t('teacherPortal.classControl.calendarLegendRecordedOrPast')}</span>
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                setSessionDate(nearestUpcomingClassDate);
                                setIsCalendarOpen(false);
                              }}
                              className="font-bold text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap shrink-0"
                            >
                              {t('teacherPortal.classControl.calendarGoToNextClass')}
                            </button>
                          </div>
                        </div>
                      )}
                </div>

                {/* Divisor entre selectores y lista de alumnos / registro de clase no programada */}
                <div className="@container border-t border-slate-200 dark:border-slate-800 pt-3 sm:pt-4 space-y-3">
                  {isUnscheduledSelectedDate && activeClassActivity ? (
                    <form
                      onSubmit={handleRegisterUnscheduledClass}
                      className="rounded-xl border border-amber-500/35 bg-amber-50/70 dark:bg-amber-950/20 p-4 space-y-3.5"
                    >
                      <div className="flex items-start gap-2.5">
                        <CalendarPlus className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <h4 className="text-sm font-extrabold text-amber-900 dark:text-amber-200">
                            {t('teacherPortal.classControl.unscheduledPromptTitle', { date: sessionDate })}
                          </h4>
                          <p className="text-xs text-amber-800/90 dark:text-amber-300/90 mt-0.5">
                            {t('teacherPortal.classControl.unscheduledPromptSubtitle', {
                              activity: activeClassActivity.name
                            })}
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                        <div className="sm:col-span-1">
                          <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-300 mb-1">
                            {t('teacherPortal.classControl.unscheduledDurationLabel')}
                          </label>
                          <input
                            type="number"
                            min={15}
                            step={5}
                            value={unscheduledDuration}
                            onChange={e => setUnscheduledDuration(Number(e.target.value))}
                            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-bold text-slate-900 dark:text-white focus:outline-indigo-500 min-h-[40px] tabular-nums"
                            required
                          />
                        </div>

                        <div className="sm:col-span-3">
                          <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-300 mb-1">
                            {t('teacherPortal.classControl.unscheduledTopicLabel')}
                          </label>
                          <input
                            type="text"
                            value={unscheduledTopic}
                            onChange={e => setUnscheduledTopic(e.target.value)}
                            placeholder={t('teacherPortal.classControl.unscheduledTopicPlaceholder')}
                            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-indigo-500 min-h-[40px]"
                            required
                          />
                        </div>
                      </div>

                      {enrolledStudentsInClass.length > 0 && (
                        <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={unscheduledPrefillPresent}
                            onChange={e => setUnscheduledPrefillPresent(e.target.checked)}
                            className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          <span>{t('teacherPortal.classControl.unscheduledPrefillPresentLabel')}</span>
                        </label>
                      )}

                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setSessionDate(nearestUpcomingClassDate)}
                          className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition min-h-[40px]"
                        >
                          {t('teacherPortal.classControl.unscheduledBackToNextClass')}
                        </button>
                        <button
                          type="submit"
                          disabled={isRegisteringUnscheduled || !unscheduledTopic.trim()}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 shadow-xs transition min-h-[40px] disabled:opacity-50"
                        >
                          {isRegisteringUnscheduled ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <CalendarPlus className="h-3.5 w-3.5" />
                          )}
                          <span>
                            {isRegisteringUnscheduled
                              ? t('teacherPortal.classControl.unscheduledSubmitting')
                              : t('teacherPortal.classControl.unscheduledSubmitButton')}
                          </span>
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div className="hidden @[760px]:flex @[760px]:items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2 flex-wrap text-xs font-bold text-slate-700 dark:text-slate-300">
                          <Users className="h-4 w-4 text-indigo-500 shrink-0" />
                          <span>{t('teacherPortal.classControl.enrolledStudentsHeader', { count: enrolledStudentsInClass.length })}</span>
                          {matchingClassSession?.isClosed && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                              <span aria-hidden="true">·</span>
                              <Lock className="h-3 w-3 shrink-0" />
                              <span>{t('teacherPortal.classControl.classClosedBadge')}</span>
                            </span>
                          )}
                        </div>

                        {enrolledStudentsInClass.length > 0 && (
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={
                                isCurrentClassClosed || isCollectingAllPresent || isMarkingAllPresent
                              }
                              onClick={requestBulkAttendanceConfirm}
                              title={
                                areAllStudentsPresent
                                  ? t('teacherPortal.classControl.unmarkAllPresentTitle')
                                  : t('teacherPortal.classControl.markAllPresentTitle')
                              }
                              aria-pressed={areAllStudentsPresent}
                              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition disabled:opacity-45 disabled:cursor-not-allowed ${
                                areAllStudentsPresent
                                  ? 'border-indigo-500/40 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/70'
                                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                              }`}
                            >
                              {isMarkingAllPresent ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500 shrink-0" />
                              ) : (
                                <UserCheck className="h-3.5 w-3.5 text-indigo-500 shrink-0" />
                              )}
                              <span>
                                {isMarkingAllPresent
                                  ? areAllStudentsPresent
                                    ? t('teacherPortal.classControl.unmarkingAllPresent')
                                    : t('teacherPortal.classControl.markingAllPresent')
                                  : areAllStudentsPresent
                                  ? t('teacherPortal.classControl.unmarkAllPresentButton')
                                  : t('teacherPortal.classControl.markAllPresentButton')}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={
                                isCurrentClassClosed || isCollectingAllPresent || isMarkingAllPresent
                              }
                              onClick={requestBulkCollectToggleConfirm}
                              title={
                                collectAllToggleState.shouldUncollect
                                  ? t('teacherPortal.classControl.uncollectAllPresentTitle')
                                  : t('teacherPortal.classControl.collectAllPresentTitle')
                              }
                              aria-pressed={collectAllToggleState.shouldUncollect}
                              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold shadow-xs transition disabled:opacity-45 disabled:cursor-not-allowed ${
                                collectAllToggleState.shouldUncollect
                                  ? 'border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/50'
                                  : 'bg-emerald-600 text-white hover:bg-emerald-700'
                              }`}
                            >
                              {isCollectingAllPresent ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                              ) : (
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                              )}
                              <span>
                                {isCollectingAllPresent
                                  ? collectAllToggleState.shouldUncollect
                                    ? t('teacherPortal.classControl.uncollectingAllPresent')
                                    : t('teacherPortal.classControl.collectingAllPresent')
                                  : collectAllToggleState.shouldUncollect
                                  ? t('teacherPortal.classControl.uncollectAllPresentButton')
                                  : t('teacherPortal.classControl.collectAllPresentButton')}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>

                      {isCurrentClassClosed && matchingClassSession && (() => {
                        const closedByVal = matchingClassSession.closedBy || 'profesor';
                        const closedByLabel = t(
                          `teacherPortal.classControl.closedBy.${closedByVal}` as
                            | 'teacherPortal.classControl.closedBy.profesor'
                            | 'teacherPortal.classControl.closedBy.automatica'
                            | 'teacherPortal.classControl.closedBy.administrador'
                        );
                        const closedAtFormatted = formatClosedTimestamp(matchingClassSession.closedAt);
                        const CloserIcon =
                          closedByVal === 'automatica'
                            ? Bot
                            : closedByVal === 'administrador'
                            ? ShieldCheck
                            : UserCheck;
                        return (
                          <div className="rounded-xl border border-amber-500/35 bg-amber-50/80 dark:bg-amber-950/25 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="flex items-start gap-2.5 min-w-0">
                              <Lock className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-xs font-extrabold text-amber-950 dark:text-amber-200">
                                    {t('teacherPortal.classControl.closedReadOnlyBannerTitle')}
                                  </span>
                                  <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                                    <CloserIcon className="h-3 w-3 shrink-0" />
                                    <span>{closedByLabel}</span>
                                  </span>
                                  {closedAtFormatted && (
                                    <span className="text-[11px] font-medium text-amber-800/80 dark:text-amber-300/80 tabular-nums">
                                      · {closedAtFormatted}
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-amber-900/90 dark:text-amber-200/85">
                                  {t('teacherPortal.classControl.closedReadOnlyBannerBody')}
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={openReopenClassModal}
                              className="inline-flex w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-amber-950/60 transition shrink-0 min-h-[44px] md:min-h-[36px]"
                            >
                              <Unlock className="h-3.5 w-3.5 shrink-0" />
                              <span>{t('teacherPortal.classControl.reopenClassButton')}</span>
                            </button>
                          </div>
                        );
                      })()}

                      {!isCurrentClassClosed && matchingClassSession?.reopenReason && (
                        <div className="rounded-xl border border-indigo-500/25 bg-indigo-50/70 dark:bg-indigo-950/25 px-3 py-2 text-[11px] font-medium text-indigo-800 dark:text-indigo-200 flex items-center gap-2">
                          <Unlock className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                          <span>
                            {t('teacherPortal.classControl.reopenHistoryBanner', {
                              by: t(
                                `teacherPortal.classControl.closedBy.${
                                  matchingClassSession.reopenedBy || 'profesor'
                                }` as
                                  | 'teacherPortal.classControl.closedBy.profesor'
                                  | 'teacherPortal.classControl.closedBy.administrador'
                              ),
                              reason: matchingClassSession.reopenReason
                            })}
                          </span>
                        </div>
                      )}

                      {reportedAbsencesByStudentId.size > 0 && (
                        <div className="rounded-xl bg-amber-50/90 dark:bg-amber-950/30 border border-amber-500/35 px-3 py-2 text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-2">
                          <CalendarX2 className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                          <span>
                            {t('teacherPortal.classControl.reportedAbsencesSummary', {
                              count: reportedAbsencesByStudentId.size
                            })}
                          </span>
                        </div>
                      )}

                      {enrolledStudentsInClass.length > 0 && (
                        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/35 p-2.5 sm:px-3.5 sm:py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                          <div className="grid grid-cols-3 gap-1.5 sm:flex sm:flex-wrap sm:items-center sm:gap-3">
                            <span className="inline-flex items-center justify-center sm:justify-start gap-1 rounded-lg bg-white/80 dark:bg-slate-900/60 px-2 py-1 text-[11px] font-extrabold text-indigo-700 dark:text-indigo-300 tabular-nums whitespace-nowrap min-w-0">
                              <UserCheck className="h-3.5 w-3.5 shrink-0" />
                              <span className="sm:hidden truncate">
                                {t('teacherPortal.classControl.summaryPresentShort', {
                                  present: classSessionStats.presentCount,
                                  total: classSessionStats.totalCount
                                })}
                              </span>
                              <span className="hidden sm:inline">
                                {t('teacherPortal.classControl.summaryPresent', {
                                  present: classSessionStats.presentCount,
                                  total: classSessionStats.totalCount
                                })}
                              </span>
                            </span>
                            <span className="inline-flex items-center justify-center sm:justify-start gap-1 rounded-lg bg-white/80 dark:bg-slate-900/60 px-2 py-1 text-[11px] font-extrabold text-emerald-700 dark:text-emerald-300 tabular-nums whitespace-nowrap min-w-0">
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                              <span className="sm:hidden truncate">
                                {t('teacherPortal.classControl.summaryPaidShort', {
                                  paid: classSessionStats.settledCount,
                                  total: classSessionStats.totalCount
                                })}
                              </span>
                              <span className="hidden sm:inline">
                                {t('teacherPortal.classControl.summaryPaid', {
                                  paid: classSessionStats.settledCount,
                                  total: classSessionStats.totalCount
                                })}
                              </span>
                            </span>
                            <span className="inline-flex items-center justify-center sm:justify-start gap-1 rounded-lg bg-white/80 dark:bg-slate-900/60 px-2 py-1 text-[11px] font-extrabold text-slate-800 dark:text-slate-100 tabular-nums whitespace-nowrap min-w-0">
                              <Banknote className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                              <span className="sm:hidden truncate">
                                {t('teacherPortal.classControl.summaryCollectedShort', {
                                  amount: Number.isInteger(classSessionStats.collectedAmount)
                                    ? classSessionStats.collectedAmount.toFixed(0)
                                    : classSessionStats.collectedAmount.toFixed(2)
                                })}
                              </span>
                              <span className="hidden sm:inline">
                                {t('teacherPortal.classControl.summaryCollected', {
                                  amount: Number.isInteger(classSessionStats.collectedAmount)
                                    ? classSessionStats.collectedAmount.toFixed(0)
                                    : classSessionStats.collectedAmount.toFixed(2)
                                })}
                              </span>
                            </span>
                          </div>

                          <div className="grid grid-cols-2 w-full sm:w-auto sm:inline-flex rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setShowOnlyUnpaidStudents(false)}
                              className={`min-h-[40px] md:min-h-[30px] rounded-lg px-2.5 py-1 text-[11px] font-bold transition touch-manipulation tabular-nums text-center ${
                                !showOnlyUnpaidStudents
                                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-2xs'
                                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              {t('teacherPortal.classControl.filterAll', {
                                count: classSessionStats.totalCount
                              })}
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowOnlyUnpaidStudents(true)}
                              className={`min-h-[40px] md:min-h-[30px] rounded-lg px-2.5 py-1 text-[11px] font-bold transition touch-manipulation tabular-nums text-center ${
                                showOnlyUnpaidStudents
                                  ? 'bg-amber-600 text-white shadow-2xs'
                                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              {t('teacherPortal.classControl.filterUnpaidOnly', {
                                count: classSessionStats.unpaidCount
                              })}
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Lista de Alumnos para Asistencia & Cobro */}
                      <div className="space-y-1.5 @[760px]:space-y-0 @[760px]:rounded-2xl @[760px]:border @[760px]:border-slate-200 @[760px]:dark:border-slate-800 @[760px]:bg-white @[760px]:dark:bg-slate-900 @[760px]:overflow-hidden @[760px]:shadow-xs">
                        {enrolledStudentsInClass.length === 0 ? (
                          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 @[760px]:border-0 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-400">
                            <Users className="h-8 w-8 mx-auto mb-2 text-slate-300 dark:text-slate-600" />
                            <p className="font-bold text-slate-600 dark:text-slate-300">
                              {t('teacherPortal.classControl.noEnrolledTitle')}
                            </p>
                            <p className="mt-1">{t('teacherPortal.classControl.noEnrolledHint')}</p>
                          </div>
                        ) : (
                          <>
                            {/* Cabecera compacta solo para móvil con acciones rápidas colectivas */}
                            <div className="@[760px]:hidden flex flex-wrap items-center justify-between gap-2 px-1 py-1">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                {t('teacherPortal.classControl.mobileStudentHeader', { count: visibleClassStudents.length })}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={
                                    isCurrentClassClosed ||
                                    isCollectingAllPresent ||
                                    isMarkingAllPresent
                                  }
                                  onClick={requestBulkAttendanceConfirm}
                                  title={
                                    areAllStudentsPresent
                                      ? t('teacherPortal.classControl.unmarkAllPresentTitle')
                                      : t('teacherPortal.classControl.markAllPresentTitle')
                                  }
                                  aria-label={
                                    areAllStudentsPresent
                                      ? t('teacherPortal.classControl.unmarkAllPresentTitle')
                                      : t('teacherPortal.classControl.markAllPresentTitle')
                                  }
                                  aria-pressed={areAllStudentsPresent}
                                  className={`min-h-[44px] rounded-xl border px-3 py-1.5 text-[11px] font-extrabold active:scale-95 transition inline-flex items-center justify-center gap-1.5 touch-manipulation disabled:opacity-45 disabled:cursor-not-allowed ${
                                    areAllStudentsPresent
                                      ? 'border-indigo-500/40 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300'
                                      : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                                  }`}
                                >
                                  {isMarkingAllPresent ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500 shrink-0" />
                                  ) : (
                                    <UserCheck className="h-3.5 w-3.5 text-indigo-500 shrink-0" />
                                  )}
                                  <span>
                                    {isMarkingAllPresent
                                      ? areAllStudentsPresent
                                        ? t('teacherPortal.classControl.unmarkingAllPresent')
                                        : t('teacherPortal.classControl.markingAllPresent')
                                      : areAllStudentsPresent
                                      ? t('teacherPortal.classControl.unmarkAllPresentShort')
                                      : t('teacherPortal.classControl.markAllPresentShort')}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  disabled={
                                    isCurrentClassClosed ||
                                    isCollectingAllPresent ||
                                    isMarkingAllPresent
                                  }
                                  onClick={requestBulkCollectToggleConfirm}
                                  title={
                                    collectAllToggleState.shouldUncollect
                                      ? t('teacherPortal.classControl.uncollectAllPresentTitle')
                                      : t('teacherPortal.classControl.collectAllPresentTitle')
                                  }
                                  aria-label={
                                    collectAllToggleState.shouldUncollect
                                      ? t('teacherPortal.classControl.uncollectAllPresentTitle')
                                      : t('teacherPortal.classControl.collectAllPresentTitle')
                                  }
                                  aria-pressed={collectAllToggleState.shouldUncollect}
                                  className={`min-h-[44px] rounded-xl border px-3 py-1.5 text-[11px] font-extrabold active:scale-95 transition shadow-xs inline-flex items-center justify-center gap-1.5 touch-manipulation disabled:opacity-45 disabled:cursor-not-allowed ${
                                    collectAllToggleState.shouldUncollect
                                      ? 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 hover:bg-rose-100'
                                      : 'border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700'
                                  }`}
                                >
                                  {isCollectingAllPresent ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                                  ) : (
                                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                  )}
                                  <span>
                                    {isCollectingAllPresent
                                      ? collectAllToggleState.shouldUncollect
                                        ? t('teacherPortal.classControl.uncollectingAllPresent')
                                        : t('teacherPortal.classControl.collectingAllPresent')
                                      : collectAllToggleState.shouldUncollect
                                      ? t('teacherPortal.classControl.uncollectAllPresentShort')
                                      : t('teacherPortal.classControl.collectAllPresentShort')}
                                  </span>
                                </button>
                              </div>
                            </div>

                            {visibleClassStudents.length === 0 ? (
                              <div className="rounded-2xl border border-emerald-500/25 bg-emerald-50/40 dark:bg-emerald-950/15 @[760px]:border-0 p-6 text-center space-y-2.5">
                                <CheckCircle2 className="h-7 w-7 mx-auto text-emerald-600 dark:text-emerald-400" />
                                <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                                  {t('teacherPortal.classControl.filterAllPaidEmpty')}
                                </p>
                                <button
                                  type="button"
                                  onClick={() => setShowOnlyUnpaidStudents(false)}
                                  className="min-h-[44px] md:min-h-[36px] inline-flex items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition"
                                >
                                  {t('teacherPortal.classControl.showAllStudentsButton')}
                                </button>
                              </div>
                            ) : (
                              <>
                                {/* Cabecera de columnas para escritorio/tablet */}
                                <div className="hidden @[760px]:grid @[760px]:grid-cols-[minmax(0,1.25fr)_minmax(0,0.9fr)_148px_minmax(0,1.4fr)_86px] items-center gap-3 px-4 py-2.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200/80 dark:border-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                                  <span>{t('common.columns.student')}</span>
                                  <span>{t('common.columns.notices')}</span>
                                  <span>{t('common.columns.attendance')}</span>
                                  <span>{t('common.columns.collection')}</span>
                                  <span className="text-right">{t('common.columns.action')}</span>
                                </div>

                                {visibleClassStudents.map(student => {
                              const enrollment = student.activities.find(a => a.activityId === activeClassActivity.id);
                              const studentFee = resolveEnrollmentFee(enrollment, activeClassActivity);

                              const payment = getStudentPaymentStatus(student.id);
                              const isPaid = payment?.status === 'paid';
                              const isPartialPaid = payment?.status === 'partial';
                              const remainingFee =
                                isPartialPaid && payment
                                  ? calculatePartialBalanceRemaining(studentFee, payment.amount)
                                  : studentFee;
                              const currentAttendance = attendanceMap[student.id] || 'present';
                              const isAbsent = currentAttendance === 'absent';

                              const mobilePaymentState: PaymentStatus =
                                optimisticMobilePayment[student.id] ||
                                payment?.status ||
                                'pending';
                              const mobilePaymentMeta = getMobilePaymentMeta(mobilePaymentState);

                              const reportedAbsence = reportedAbsencesByStudentId.get(student.id);
                              const pendingFeeMessage = pendingPaymentMessagesByStudentActivity.get(
                                `${student.id}::${activeClassActivity.id}`
                              );
                              const isPartialOpen = partialInputOpen[student.id] || false;
                              const partialAmt = partialAmountMap[student.id] ?? Math.round(studentFee / 2);
                              const selectedMethod = paymentMethodMap[student.id] || defaultClassMethod;

                              const mobilePartialPreviewAmt =
                                optimisticMobilePartialAmount[student.id] ?? payment?.amount;

                              return (
                                <React.Fragment key={student.id}>
                                  {/* MÓVIL / ESTRECHO (< 760px): Tarjeta directa sin colapsar, fila de 5 columnas (2/5 Asiste, 2/5 Pagado, 1/5 Cobro parcial/otros) */}
                                  {(() => {
                                    const feeText =
                                      mobilePaymentState === 'partial' &&
                                      mobilePartialPreviewAmt !== undefined &&
                                      mobilePartialPreviewAmt > 0
                                        ? ` (${Number.isInteger(mobilePartialPreviewAmt) ? mobilePartialPreviewAmt.toFixed(0) : mobilePartialPreviewAmt.toFixed(2)}€)`
                                        : studentFee > 0 &&
                                          (mobilePaymentState === 'pending' ||
                                            mobilePaymentState === 'overdue' ||
                                            mobilePaymentState === 'paid')
                                        ? ` · ${Number.isInteger(studentFee) ? studentFee.toFixed(0) : studentFee.toFixed(2)}€`
                                        : '';

                                    const canSendFeeReminder =
                                      (mobilePaymentState === 'pending' ||
                                        mobilePaymentState === 'overdue' ||
                                        mobilePaymentState === 'partial') &&
                                      Boolean(student.phone);
                                    const feeReminderAmount = (studentFee > 0 ? studentFee : 10).toFixed(2);
                                    const waReminderHref = canSendFeeReminder
                                      ? buildWhatsappHref(
                                          student.phone,
                                          t('teacherPortal.classControl.whatsappReminderMessage', {
                                            student: student.name,
                                            activity: activeClassActivity?.name || '',
                                            amount: feeReminderAmount
                                          })
                                        )
                                      : null;

                                    return (
                                      <div
                                        className={`@[760px]:hidden rounded-2xl border p-3 shadow-xs transition-colors ${
                                          isAbsent
                                            ? 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 opacity-80'
                                            : mobilePaymentMeta.rowClass
                                        }`}
                                      >
                                        {/* Fila 1: Nombre completo + avisos de ausencia/cuota + WhatsApp (sin reservar espacio vacío si no aplica) */}
                                        <div className="flex min-h-[40px] items-center justify-between gap-2">
                                          <div className="min-w-0 flex-1">
                                            <StudentNameButton
                                              name={student.name}
                                              phone={student.phone}
                                              email={student.email}
                                              subtitle={activeClassActivity?.name}
                                              className={`text-sm font-extrabold break-words line-clamp-2 text-left ${
                                                isAbsent
                                                  ? 'line-through text-slate-400 dark:text-slate-500'
                                                  : 'text-slate-900 dark:text-white'
                                              }`}
                                            />
                                          </div>

                                          {(reportedAbsence || pendingFeeMessage || waReminderHref) && (
                                            <div className="flex items-center gap-1.5 shrink-0">
                                              {reportedAbsence &&
                                                (reportedAbsence.status === 'approved' ? (
                                                  <span
                                                    title={
                                                      reportedAbsence.reason
                                                        ? `${t('teacherPortal.classControl.confirmedAbsenceTooltip')} · ${t(
                                                            'teacherPortal.classControl.reportedAbsenceReason',
                                                            { reason: reportedAbsence.reason }
                                                          )}`
                                                        : t('teacherPortal.classControl.confirmedAbsenceTooltip')
                                                    }
                                                    aria-label={t('teacherPortal.classControl.confirmedAbsenceBadge')}
                                                    className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-600 dark:text-emerald-400 shrink-0"
                                                  >
                                                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                                                  </span>
                                                ) : (
                                                  <button
                                                    type="button"
                                                    disabled={confirmingAbsenceId === reportedAbsence.id}
                                                    onClick={() =>
                                                      handleConfirmClassAbsence(
                                                        student.id,
                                                        student.name,
                                                        reportedAbsence.id
                                                      )
                                                    }
                                                    title={
                                                      reportedAbsence.reason
                                                        ? `${t('teacherPortal.classControl.confirmReportedAbsenceTooltip')} · ${t(
                                                            'teacherPortal.classControl.reportedAbsenceReason',
                                                            { reason: reportedAbsence.reason }
                                                          )}`
                                                        : t('teacherPortal.classControl.confirmReportedAbsenceTooltip')
                                                    }
                                                    aria-label={t('teacherPortal.classControl.confirmReportedAbsenceAria', {
                                                      student: student.name
                                                    })}
                                                    className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-600 dark:text-amber-400 hover:bg-amber-500/25 hover:border-amber-500/55 active:scale-95 transition cursor-pointer shrink-0 touch-manipulation disabled:opacity-60 disabled:cursor-wait"
                                                  >
                                                    {confirmingAbsenceId === reportedAbsence.id ? (
                                                      <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                                                    ) : (
                                                      <CalendarX2 className="h-4 w-4 shrink-0" />
                                                    )}
                                                  </button>
                                                ))}

                                              {pendingFeeMessage && (
                                                <button
                                                  type="button"
                                                  onClick={() => openEvaluatePaymentMessageModal(pendingFeeMessage)}
                                                  title={t('teacherPortal.paymentMessagesBanner.evaluateButton')}
                                                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/25 shrink-0 touch-manipulation"
                                                >
                                                  <MessageSquare className="h-4 w-4 shrink-0" />
                                                </button>
                                              )}

                                              {waReminderHref && (
                                                <a
                                                  href={waReminderHref}
                                                  target="_blank"
                                                  rel="noopener noreferrer"
                                                  title={t('teacherPortal.classControl.whatsappStudent', {
                                                    student: student.name
                                                  })}
                                                  aria-label={t('teacherPortal.classControl.whatsappStudent', {
                                                    student: student.name
                                                  })}
                                                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 transition active:scale-95 shrink-0 touch-manipulation"
                                                >
                                                  <MessageCircle className="h-4 w-4 shrink-0" />
                                                </a>
                                              )}
                                            </div>
                                          )}
                                        </div>

                                        {reportedAbsence?.reason && (
                                          <p className="mt-1 text-[11px] font-medium text-amber-700 dark:text-amber-300 italic break-words">
                                            {t('teacherPortal.classControl.reportedAbsenceReason', {
                                              reason: reportedAbsence.reason
                                            })}
                                          </p>
                                        )}

                                        {/* Fila 2: 5 espacios -> Asiste (2/5), Pagado (2/5), Cobro parcial / otros estados (1/5) */}
                                        <div className="mt-2 grid grid-cols-5 gap-1.5">
                                          <button
                                            type="button"
                                            disabled={isCurrentClassClosed}
                                            onClick={() => toggleMobileAttendance(student.id)}
                                            aria-label={t('teacherPortal.classControl.attendanceAria', {
                                              student: student.name,
                                              status: isAbsent
                                                ? t('teacherPortal.classControl.attendanceAbsentFull')
                                                : t('teacherPortal.classControl.attendancePresentFull')
                                            })}
                                            className={`col-span-2 min-h-[44px] w-full rounded-xl px-2 text-xs font-extrabold transition active:scale-[0.98] touch-manipulation select-none inline-flex items-center justify-center gap-1 border disabled:opacity-55 disabled:cursor-not-allowed ${
                                              isAbsent
                                                ? 'bg-rose-500 text-white border-rose-500 shadow-xs'
                                                : 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                                            }`}
                                          >
                                            {isAbsent ? (
                                              <X className="h-3.5 w-3.5 shrink-0" />
                                            ) : (
                                              <Check className="h-3.5 w-3.5 shrink-0" />
                                            )}
                                            <span className="truncate">
                                              {isAbsent
                                                ? t('teacherPortal.classControl.shortAbsent')
                                                : t('teacherPortal.classControl.shortPresent')}
                                            </span>
                                          </button>

                                          <button
                                            type="button"
                                            disabled={isCurrentClassClosed}
                                            onClick={() => handleToggleMobilePaid(student.id, student.name, studentFee)}
                                            title={t('teacherPortal.classControl.mobileTogglePaidTitle')}
                                            aria-label={t('teacherPortal.classControl.paymentAria', {
                                              student: student.name,
                                              status: mobilePaymentMeta.fullLabel
                                            })}
                                            className={`col-span-2 min-h-[44px] w-full rounded-xl px-2 text-xs font-extrabold transition active:scale-[0.98] touch-manipulation select-none inline-flex items-center justify-center border tabular-nums disabled:opacity-55 disabled:cursor-not-allowed ${mobilePaymentMeta.buttonClass}`}
                                          >
                                            <span className="truncate">
                                              {mobilePaymentMeta.code}
                                              {feeText}
                                            </span>
                                          </button>

                                          <button
                                            type="button"
                                            disabled={isCurrentClassClosed}
                                            onClick={() => openMobilePartialModal(student.id, student.name, studentFee)}
                                            title={t('teacherPortal.classControl.mobileMoreOptionsTitle')}
                                            aria-label={t('teacherPortal.classControl.mobileMoreOptionsAria', {
                                              student: student.name
                                            })}
                                            className="col-span-1 min-h-[44px] w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition active:scale-95 touch-manipulation select-none flex items-center justify-center disabled:opacity-55 disabled:cursor-not-allowed"
                                          >
                                            <SlidersHorizontal className="h-4 w-4 shrink-0" />
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })()}



                                  {/* ESCRITORIO / TABLET (>= 760px): Fila en columnas alineadas */}
                                  <div
                                    className={`hidden @[760px]:block px-4 py-3 border-b border-slate-100 dark:border-slate-800 last:border-b-0 transition-colors ${
                                      isAbsent
                                        ? 'bg-slate-50/70 dark:bg-slate-900/40 opacity-75'
                                        : isPaid
                                        ? 'bg-emerald-50/20 dark:bg-emerald-950/10'
                                        : isPartialPaid
                                        ? 'bg-amber-50/20 dark:bg-amber-950/10'
                                        : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/25'
                                    }`}
                                  >
                                    <div className="grid grid-cols-[minmax(0,1.25fr)_minmax(0,0.9fr)_148px_minmax(0,1.4fr)_86px] items-center gap-3">
                                      {/* COL 1: Avatar + Nombre */}
                                      <div className="flex items-center gap-2.5 min-w-0">
                                        <div className="h-9 w-9 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center font-bold text-sm shrink-0">
                                          {student.name.charAt(0)}
                                        </div>
                                        <h4 className="min-w-0 flex-1 flex items-center">
                                          <StudentNameButton
                                            name={student.name}
                                            phone={student.phone}
                                            email={student.email}
                                            subtitle={activeClassActivity?.name}
                                            className={`font-bold text-sm text-left break-words ${
                                              isAbsent
                                                ? 'line-through text-slate-400 dark:text-slate-500'
                                                : 'text-slate-900 dark:text-white'
                                            }`}
                                          />
                                        </h4>
                                      </div>

                                      {/* COL 2: Avisos de ausencia / mensajes de cuota */}
                                      <div className="min-w-0 space-y-1">
                                        {reportedAbsence ? (
                                          <>
                                            {reportedAbsence.status === 'approved' ? (
                                              <span
                                                title={
                                                  reportedAbsence.reason
                                                    ? `${t('teacherPortal.classControl.confirmedAbsenceTooltip')} · ${t(
                                                        'teacherPortal.classControl.reportedAbsenceReason',
                                                        { reason: reportedAbsence.reason }
                                                      )}`
                                                    : t('teacherPortal.classControl.confirmedAbsenceTooltip')
                                                }
                                                className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300"
                                              >
                                                <CheckCircle2 className="h-3 w-3 shrink-0" />
                                                <span>{t('teacherPortal.classControl.confirmedAbsenceBadge')}</span>
                                              </span>
                                            ) : (
                                              <button
                                                type="button"
                                                disabled={confirmingAbsenceId === reportedAbsence.id}
                                                onClick={() =>
                                                  handleConfirmClassAbsence(
                                                    student.id,
                                                    student.name,
                                                    reportedAbsence.id
                                                  )
                                                }
                                                title={
                                                  reportedAbsence.reason
                                                    ? `${t('teacherPortal.classControl.confirmReportedAbsenceTooltip')} · ${t(
                                                        'teacherPortal.classControl.reportedAbsenceReason',
                                                        { reason: reportedAbsence.reason }
                                                      )}`
                                                    : t('teacherPortal.classControl.confirmReportedAbsenceTooltip')
                                                }
                                                aria-label={t('teacherPortal.classControl.confirmReportedAbsenceAria', {
                                                  student: student.name
                                                })}
                                                className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 border border-amber-500/35 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 hover:border-amber-500/60 hover:text-amber-800 dark:hover:text-amber-200 active:scale-95 transition cursor-pointer disabled:opacity-60 disabled:cursor-wait"
                                              >
                                                {confirmingAbsenceId === reportedAbsence.id ? (
                                                  <Loader2 className="h-3 w-3 animate-spin shrink-0" />
                                                ) : (
                                                  <CalendarX2 className="h-3 w-3 shrink-0" />
                                                )}
                                                <span>{t('teacherPortal.classControl.reportedAbsenceBadge')}</span>
                                                <Check className="h-2.5 w-2.5 shrink-0 opacity-75" />
                                              </button>
                                            )}
                                            {reportedAbsence.reason && (
                                              <p className="text-[10px] font-medium text-amber-700 dark:text-amber-300 italic break-words">
                                                {t('teacherPortal.classControl.reportedAbsenceReason', {
                                                  reason: reportedAbsence.reason
                                                })}
                                              </p>
                                            )}
                                          </>
                                        ) : null}
                                        {pendingFeeMessage && (
                                          <button
                                            type="button"
                                            onClick={() => openEvaluatePaymentMessageModal(pendingFeeMessage)}
                                            title={t('teacherPortal.paymentMessagesBanner.evaluateButton')}
                                            className="inline-flex items-center gap-1 rounded-md bg-indigo-500/15 px-2 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/25"
                                          >
                                            <MessageSquare className="h-3 w-3 shrink-0" />
                                            <span>{t('teacherPortal.paymentMessagesBanner.evaluateButton')}</span>
                                          </button>
                                        )}
                                        {!reportedAbsence && !pendingFeeMessage && (
                                          <span className="text-[11px] text-slate-300 dark:text-slate-700">—</span>
                                        )}
                                      </div>

                                      {/* COL 3: Selector de Asistencia */}
                                      <div>
                                        <div className="inline-flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl shrink-0">
                                          <button
                                            type="button"
                                            disabled={isCurrentClassClosed}
                                            onClick={() => setStudentAttendance(student.id, 'present')}
                                            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition min-h-[36px] active:scale-95 disabled:opacity-55 disabled:cursor-not-allowed ${
                                              currentAttendance === 'present'
                                                ? 'bg-emerald-600 text-white shadow-xs'
                                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                            }`}
                                          >
                                            {t('teacherPortal.classControl.presentButton')}
                                          </button>
                                          <button
                                            type="button"
                                            disabled={isCurrentClassClosed}
                                            onClick={() => setStudentAttendance(student.id, 'absent')}
                                            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition min-h-[36px] active:scale-95 disabled:opacity-55 disabled:cursor-not-allowed ${
                                              currentAttendance === 'absent'
                                                ? 'bg-rose-500 text-white shadow-xs'
                                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                            }`}
                                          >
                                            {t('teacherPortal.classControl.absentButton')}
                                          </button>
                                        </div>
                                      </div>

                                      {/* COL 4: Estado de Cobro y Botones de Pago */}
                                      <div className="flex items-center gap-2 min-w-0">
                                        {isPaid && payment ? (
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <div className="flex items-center gap-2 rounded-xl bg-emerald-500/10 px-3 py-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 min-h-[38px]">
                                              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                                              <div className="text-left">
                                                <span>{t('teacherPortal.classControl.paidStatusLabel', { amount: payment.amount.toFixed(2) })}</span>
                                                <span className="block text-[10px] text-slate-500 dark:text-slate-400 font-normal">
                                                  {payment.paymentMethod === 'cash'
                                                    ? t('teacherPortal.classControl.cashMethodLabel')
                                                    : getPaymentMethodLabel(payment.paymentMethod, t)}{' '}
                                                  · {payment.paymentDate}
                                                </span>
                                              </div>
                                            </div>
                                            <button
                                              type="button"
                                              disabled={isCurrentClassClosed}
                                              onClick={() =>
                                                setConfirmDialog({
                                                  type: 'delete_payment',
                                                  paymentId: payment.id,
                                                  studentId: student.id,
                                                  studentName: student.name,
                                                  amount: payment.amount
                                                })
                                              }
                                              title={t('teacherPortal.classControl.unmarkPaymentTooltip')}
                                              className="inline-flex items-center gap-1 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/20 px-2.5 py-2 text-[11px] font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/50 transition min-h-[38px] active:scale-95 touch-manipulation whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
                                            >
                                              <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                                              <span>{t('teacherPortal.classControl.unmark')}</span>
                                            </button>
                                          </div>
                                        ) : isPartialPaid && payment ? (
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <div className="flex items-center gap-2 rounded-xl bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-800 dark:text-amber-300 border border-amber-500/30 min-h-[38px]">
                                              <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                                              <div className="text-left">
                                                <span>
                                                  {t('teacherPortal.classControl.partialPaidLabel', { amount: payment.amount.toFixed(2) })}
                                                  {remainingFee > 0
                                                    ? t('teacherPortal.classControl.partialRemainingSuffix', { amount: remainingFee.toFixed(2) })
                                                    : ''}
                                                </span>
                                                <span className="block text-[10px] text-amber-700/80 dark:text-amber-300/80 font-normal">
                                                  {payment.paymentMethod === 'cash'
                                                    ? t('teacherPortal.classControl.cashMethodLabel')
                                                    : getPaymentMethodLabel(payment.paymentMethod, t)}{' '}
                                                  · {payment.paymentDate}
                                                </span>
                                              </div>
                                            </div>
                                            {remainingFee > 0 && (
                                              <button
                                                type="button"
                                                disabled={isCurrentClassClosed || Boolean(busyPaymentKeys[payment.id])}
                                                onClick={() => void handleCompletePartialPayment(payment.id, studentFee)}
                                                className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-2.5 py-2 text-[11px] font-bold text-white hover:bg-emerald-700 transition min-h-[38px] active:scale-95 touch-manipulation whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
                                              >
                                                {busyPaymentKeys[payment.id] ? (
                                                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                                                ) : (
                                                  <Banknote className="h-3.5 w-3.5 shrink-0" />
                                                )}
                                                <span>{t('teacherPortal.classControl.completePaymentButton', { amount: remainingFee.toFixed(2) })}</span>
                                              </button>
                                            )}
                                            <button
                                              type="button"
                                              disabled={isCurrentClassClosed}
                                              onClick={() =>
                                                setConfirmDialog({
                                                  type: 'delete_payment',
                                                  paymentId: payment.id,
                                                  studentId: student.id,
                                                  studentName: student.name,
                                                  amount: payment.amount
                                                })
                                              }
                                              title={t('teacherPortal.classControl.unmarkPartialTooltip')}
                                              className="inline-flex items-center gap-1 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/20 px-2.5 py-2 text-[11px] font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/50 transition min-h-[38px] active:scale-95 touch-manipulation whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
                                            >
                                              <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                                              <span>{t('teacherPortal.classControl.unmark')}</span>
                                            </button>
                                          </div>
                                        ) : (
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            {payment && (payment.status === 'overdue' || payment.status === 'exempt' || payment.status === 'cancelled') && (
                                              <span
                                                className={`rounded-xl border px-2.5 py-2 text-[11px] font-bold min-h-[38px] inline-flex items-center ${mobilePaymentMeta.buttonClass}`}
                                                title={mobilePaymentMeta.fullLabel}
                                              >
                                                {mobilePaymentMeta.fullLabel}
                                              </span>
                                            )}
                                            <button
                                              type="button"
                                              disabled={isCurrentClassClosed || Boolean(busyPaymentKeys[student.id])}
                                              onClick={() => void handleCollectPayment(student.id, studentFee, false)}
                                              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 transition shadow-xs min-h-[38px] active:scale-95 touch-manipulation disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                                            >
                                              {busyPaymentKeys[student.id] ? (
                                                <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                                              ) : (
                                                <Banknote className="h-4 w-4 shrink-0" />
                                              )}
                                              <span>{t('teacherPortal.classControl.collectAmountButton', { amount: studentFee })}</span>
                                            </button>

                                            <button
                                              type="button"
                                              disabled={isCurrentClassClosed}
                                              onClick={() =>
                                                setPartialInputOpen(prev => ({
                                                  ...prev,
                                                  [student.id]: !prev[student.id]
                                                }))
                                              }
                                              className="rounded-xl border border-slate-300 dark:border-slate-700 px-2.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[38px] active:scale-95 touch-manipulation disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                                            >
                                              <span>{t('teacherPortal.classControl.partialEllipsis')}</span>
                                            </button>
                                          </div>
                                        )}
                                      </div>

                                      {/* COL 5: Botón Quitar */}
                                      <div className="flex items-center justify-end shrink-0">
                                        {activeClassActivity && (
                                          <button
                                            type="button"
                                            disabled={isCurrentClassClosed}
                                            onClick={() =>
                                              setConfirmDialog({
                                                type: 'remove_student',
                                                studentId: student.id,
                                                studentName: student.name,
                                                activityId: activeClassActivity.id,
                                                activityName: activeClassActivity.name
                                              })
                                            }
                                            title={t('teacherPortal.classControl.removeFromWorkshopTooltip', { student: student.name })}
                                            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:border-rose-300 hover:text-rose-600 dark:hover:text-rose-400 transition shrink-0 whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
                                          >
                                            <UserMinus className="h-3.5 w-3.5" />
                                            <span>{t('teacherPortal.classControl.remove')}</span>
                                          </button>
                                        )}
                                      </div>
                                    </div>

                                    {/* Desplegable para Cobro Parcial / Método */}
                                    {!isCurrentClassClosed && !isPaid && !isPartialPaid && isPartialOpen && (
                                      <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-3 rounded-xl flex flex-wrap items-center gap-3">
                                        <div className="flex items-center gap-2">
                                          <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                                            {t('teacherPortal.classControl.deliveredAmountLabel')}
                                          </label>
                                          <div className="relative">
                                            <input
                                              type="number"
                                              step="0.5"
                                              min="0.5"
                                              max={studentFee > 0 ? studentFee : undefined}
                                              value={partialAmt}
                                              onChange={e =>
                                                setPartialAmountMap(prev => ({
                                                  ...prev,
                                                  [student.id]: Number(e.target.value)
                                                }))
                                              }
                                              className="w-24 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs font-black text-right pr-6 min-h-[36px]"
                                            />
                                            <span className="absolute right-2 top-2 text-xs font-bold text-slate-400">€</span>
                                          </div>
                                        </div>

                                        <div className="flex items-center gap-2">
                                          <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                                            {t('teacherPortal.classControl.viaLabel')}
                                          </label>
                                          <select
                                            value={selectedMethod}
                                            onChange={e =>
                                              setPaymentMethodMap(prev => ({
                                                ...prev,
                                                [student.id]: e.target.value as PaymentMethod
                                              }))
                                            }
                                            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold min-h-[36px]"
                                          >
                                            <option value="cash">{t('teacherPortal.classControl.methodCash')}</option>
                                            <option value="bizum">{t('teacherPortal.classControl.methodBizum')}</option>
                                            <option value="transfer">{t('teacherPortal.classControl.methodTransfer')}</option>
                                          </select>
                                        </div>

                                        <button
                                          type="button"
                                          disabled={isCurrentClassClosed || Boolean(busyPaymentKeys[student.id])}
                                          onClick={() => void handleCollectPayment(student.id, studentFee, true)}
                                          className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 transition min-h-[36px] active:scale-95 touch-manipulation disabled:opacity-50"
                                        >
                                          {t('teacherPortal.classControl.confirmPartialPayment', { amount: partialAmt })}
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                </React.Fragment>
                                );
                              })}
                              </>
                            )}
                          </>
                        )}
                      </div>

                      {/* Notas de la Clase/Taller, cambios puntuales (aula/aviso) y acciones de sesión */}
                      {enrolledStudentsInClass.length > 0 && (
                        <>
                          <form
                            onSubmit={handleSaveClassSession}
                            className="space-y-2.5 pt-1"
                          >
                            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                              <input
                                type="text"
                                disabled={isCurrentClassClosed}
                                placeholder={t('teacherPortal.classControl.sessionNotesPlaceholder')}
                                value={sessionTopic}
                                onChange={e => {
                                  isSessionTopicDirtyRef.current = true;
                                  setSessionTopic(e.target.value);
                                }}
                                className="flex-1 min-w-[180px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-indigo-500 min-h-[44px] md:min-h-[40px] shadow-xs disabled:opacity-65 disabled:cursor-not-allowed"
                              />
                              <button
                                type="button"
                                onClick={() => setIsSessionChangesOpen(prev => !prev)}
                                aria-expanded={isSessionChangesOpen}
                                className={`min-h-[44px] md:min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition shrink-0 touch-manipulation ${
                                  sessionRoomOverride.trim() || sessionNotice.trim()
                                    ? 'border-amber-500/40 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
                                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                                }`}
                              >
                                <MapPin className="h-3.5 w-3.5 shrink-0" />
                                <span>{t('teacherPortal.classControl.sessionChangesToggle')}</span>
                                {isSessionChangesOpen ? (
                                  <ChevronUp className="h-3.5 w-3.5 shrink-0" />
                                ) : (
                                  <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                                )}
                              </button>
                              <div className="hidden md:flex items-center gap-2 shrink-0 justify-end">
                                {!isCurrentClassClosed && (
                                  <button
                                    type="submit"
                                    className="inline-flex items-center justify-center rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 shadow-xs transition min-h-[40px] shrink-0 active:scale-95 touch-manipulation"
                                  >
                                    {t('teacherPortal.classControl.save')}
                                  </button>
                                )}
                                {isCurrentClassClosed ? (
                                  <button
                                    type="button"
                                    onClick={openReopenClassModal}
                                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-50/70 dark:bg-amber-950/30 px-3.5 py-2 text-xs font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-950/50 shadow-xs transition min-h-[40px] shrink-0 active:scale-95 touch-manipulation"
                                  >
                                    <Unlock className="h-3.5 w-3.5 shrink-0" />
                                    <span>{t('teacherPortal.classControl.reopenClassButton')}</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isClosingClass}
                                    onClick={onRequestCloseClass}
                                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 shadow-xs transition min-h-[40px] shrink-0 active:scale-95 touch-manipulation disabled:opacity-50"
                                  >
                                    {isClosingClass ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                                    ) : (
                                      <Lock className="h-3.5 w-3.5 shrink-0" />
                                    )}
                                    <span>{t('teacherPortal.classControl.closeClassButton')}</span>
                                  </button>
                                )}
                              </div>
                            </div>

                            {isSessionChangesOpen && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/35 p-3">
                                <div>
                                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                    {t('teacherPortal.classControl.roomOverrideLabel')}
                                  </label>
                                  <input
                                    type="text"
                                    disabled={isCurrentClassClosed}
                                    value={sessionRoomOverride}
                                    onChange={e => {
                                      isSessionChangesDirtyRef.current = true;
                                      setSessionRoomOverride(e.target.value);
                                    }}
                                    placeholder={t('teacherPortal.classControl.roomOverridePlaceholder', {
                                      room: activeClassActivity?.room || t('studentPortal.noRoom')
                                    })}
                                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-indigo-500 min-h-[40px] disabled:opacity-65 disabled:cursor-not-allowed"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                    {t('teacherPortal.classControl.sessionNoticeLabel')}
                                  </label>
                                  <input
                                    type="text"
                                    disabled={isCurrentClassClosed}
                                    value={sessionNotice}
                                    onChange={e => {
                                      isSessionChangesDirtyRef.current = true;
                                      setSessionNotice(e.target.value);
                                    }}
                                    placeholder={t('teacherPortal.classControl.sessionNoticePlaceholder')}
                                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-indigo-500 min-h-[40px] disabled:opacity-65 disabled:cursor-not-allowed"
                                  />
                                </div>
                              </div>
                            )}
                          </form>

                          {/* Barra móvil fija de acciones de sesión (Guardar / Cerrar / Reabrir) siempre al alcance del pulgar */}
                          <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom)+0.35rem)] z-20 md:hidden w-fit max-w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md p-1.5 shadow-lg inline-flex items-center gap-1.5">
                            {!isCurrentClassClosed && (
                              <button
                                type="button"
                                onClick={() => void saveClassSession()}
                                className="min-h-[42px] inline-flex items-center justify-center gap-1 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-indigo-700 shadow-xs transition active:scale-95 touch-manipulation"
                              >
                                <Save className="h-3.5 w-3.5 shrink-0" />
                                <span>{t('teacherPortal.classControl.saveShort')}</span>
                              </button>
                            )}
                            {isCurrentClassClosed ? (
                              <button
                                type="button"
                                onClick={openReopenClassModal}
                                className="min-h-[42px] inline-flex items-center justify-center gap-1 rounded-xl border border-amber-500/40 bg-amber-50/90 dark:bg-amber-950/50 px-3.5 py-2 text-xs font-bold text-amber-800 dark:text-amber-200 shadow-xs transition active:scale-95 touch-manipulation"
                              >
                                <Unlock className="h-3.5 w-3.5 shrink-0" />
                                <span>{t('teacherPortal.classControl.reopenShort')}</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isClosingClass}
                                onClick={onRequestCloseClass}
                                className="min-h-[42px] inline-flex items-center justify-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 shadow-xs transition active:scale-95 touch-manipulation disabled:opacity-50"
                              >
                                {isClosingClass ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                                ) : (
                                  <Lock className="h-3.5 w-3.5 shrink-0" />
                                )}
                                <span>{t('teacherPortal.classControl.closeShort')}</span>
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          <NewsCarouselSection compact />
        </div>
      )}

      {/* =========================================================================
          PESTAÑA 2: MIS TALLERES & GESTIÓN DE ALUMNOS (PERMISOS COMPLETOS)
          ========================================================================= */}
      {currentRole !== UserRole.Monitor && activeTab === 'workshops' && (
        <TeacherWorkshopsSection
          onOpenAddActivity={onOpenAddActivity}
          onOpenAddStudent={onOpenAddStudent}
          onOpenEnrollStudent={onOpenEnrollStudent}
          onOpenClassControl={(activityId, date) => {
            manualClassChoiceRef.current = true;
            lastDateAutoActivityRef.current = activityId;
            setSelectedClassActivityId(activityId);
            if (date) {
              setSessionDate(date);
            }
            setIsWorkshopAccordionOpen(true);
            setIsCalendarOpen(false);
            setActiveTab('class_control');
          }}
        />
      )}

      {/* =========================================================================
          PESTAÑA 3: LIQUIDACIÓN Y FINANZAS DEL MONITOR
          ========================================================================= */}
      {activeTab === 'payout' && (
        <div className="space-y-4 sm:space-y-5">
          {/* Tarjetas KPI de Liquidación (2x2 en móvil, 4 columnas en escritorio) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 sm:p-4 shadow-xs">
              <span className="text-[11px] sm:text-xs font-semibold uppercase text-slate-400 tracking-wider block">
                {t('teacherPortal.payoutTab.totalDueTitle')}
              </span>
              <div className="mt-1.5 sm:mt-2">
                <span className="text-xl sm:text-2xl font-black tabular-nums text-slate-900 dark:text-white">
                  {teacherSummary?.calculatedDue.toFixed(2)} €
                </span>
                <p className="text-[11px] sm:text-xs text-indigo-500 font-medium mt-0.5 tabular-nums">
                  {currentTeacher?.paymentScheme === 'per_class' &&
                    t('teacherPortal.payoutTab.schemePerClass', { rate: currentTeacher.ratePerClass ?? 0 })}
                  {currentTeacher?.paymentScheme === 'monthly_fixed' &&
                    t('teacherPortal.payoutTab.schemeMonthlyFixed', { rate: currentTeacher.fixedMonthlyRate ?? 0 })}
                  {currentTeacher?.paymentScheme === 'revenue_share' &&
                    t('teacherPortal.payoutTab.schemeRevenueShare', { percent: currentTeacher.revenueSharePercent ?? 0 })}
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 sm:p-4 shadow-xs">
              <span className="text-[11px] sm:text-xs font-semibold uppercase text-slate-400 tracking-wider block">
                {t('teacherPortal.payoutTab.collectedInHandTitle')}
              </span>
              <div className="mt-1.5 sm:mt-2">
                <span className="text-xl sm:text-2xl font-black tabular-nums text-amber-600 dark:text-amber-400">
                  {teacherSummary?.collectedInHand.toFixed(2)} €
                </span>
                <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">
                  {t('teacherPortal.payoutTab.collectedInHandSubtitle')}
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 sm:p-4 shadow-xs">
              <span className="text-[11px] sm:text-xs font-semibold uppercase text-slate-400 tracking-wider block">
                {t('teacherPortal.payoutTab.transferredTitle')}
              </span>
              <div className="mt-1.5 sm:mt-2">
                <span className="text-xl sm:text-2xl font-black tabular-nums text-emerald-600 dark:text-emerald-400">
                  {teacherSummary?.alreadySettled.toFixed(2)} €
                </span>
                <p className="text-[11px] sm:text-xs text-emerald-500 mt-0.5">
                  {t('teacherPortal.payoutTab.transferredSubtitle')}
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-50/40 dark:bg-emerald-950/20 p-3 sm:p-4 shadow-xs">
              <span className="text-[11px] sm:text-xs font-semibold uppercase text-emerald-800 dark:text-emerald-300 tracking-wider block">
                {t('teacherPortal.payoutTab.balanceToPayTitle')}
              </span>
              <div className="mt-1.5 sm:mt-2">
                <span className="text-xl sm:text-2xl font-black tabular-nums text-emerald-700 dark:text-emerald-400">
                  {teacherSummary?.balanceToPay.toFixed(2)} €
                </span>
                <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {teacherSummary?.balanceToPay === 0
                    ? t('teacherPortal.payoutTab.balanceSettled')
                    : t('teacherPortal.payoutTab.balancePending')}
                </p>
              </div>
            </div>
          </div>

          {/* Historial de Sesiones Registradas este mes (superficie única plana sin cajas anidadas) */}
          <div className="@container rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
            <div className="px-4 py-3.5 border-b border-slate-200/80 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {t('teacherPortal.payoutTab.recordedClassesTitle', { period: selectedPeriod })}
              </h3>
            </div>
            <div className="hidden @[720px]:grid @[720px]:grid-cols-[96px_minmax(0,1.2fr)_minmax(0,1.3fr)_82px_96px_165px] items-center gap-3 px-4 py-2 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200/80 dark:border-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              <span>{t('common.columns.date')}</span>
              <span>{t('common.columns.workshop')}</span>
              <span>{t('common.columns.topic')}</span>
              <span>{t('common.columns.duration')}</span>
              <span className="text-right">{t('common.columns.attendees')}</span>
              <span className="text-right">{t('common.columns.status')}</span>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {sessions
                .filter(s => s.teacherId === currentTeacher?.id && s.date.startsWith(selectedPeriod))
                .map(ses => {
                  const act = activities.find(a => a.id === ses.activityId);
                  const closedByRole = ses.closedBy || 'profesor';
                  const closerLabel = t(
                    `teacherPortal.classControl.closedBy.${closedByRole}` as
                      | 'teacherPortal.classControl.closedBy.profesor'
                      | 'teacherPortal.classControl.closedBy.automatica'
                      | 'teacherPortal.classControl.closedBy.administrador'
                  );
                  return (
                    <button
                      key={ses.id}
                      type="button"
                      disabled={!act}
                      onClick={() => {
                        if (!act) return;
                        setQuickPayoutSessionTarget({
                          activity: act,
                          date: (ses.date || '').slice(0, 10)
                        });
                      }}
                      title={act ? t('teacherPayouts.manageSessionTooltip') : undefined}
                      className={`w-full min-h-[52px] md:min-h-0 text-left px-4 py-2.5 grid grid-cols-1 @[720px]:grid-cols-[96px_minmax(0,1.2fr)_minmax(0,1.3fr)_82px_96px_165px] items-start @[720px]:items-center gap-1 @[720px]:gap-3 transition ${
                        act
                          ? 'cursor-pointer hover:bg-indigo-50/40 dark:hover:bg-indigo-950/25'
                          : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 w-full @[720px]:contents">
                        <span
                          className={`font-mono text-[11px] font-bold tabular-nums whitespace-nowrap shrink-0 ${
                            act
                              ? 'text-indigo-700 dark:text-indigo-300 underline decoration-indigo-400/50 underline-offset-2'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {ses.date}
                        </span>
                        <span className="font-bold text-slate-900 dark:text-white break-words min-w-0 flex-1 @[720px]:flex-none">
                          {act?.name || t('teacherPortal.payoutTab.defaultClassLabel')}
                        </span>
                      </div>
                      <p className="@[720px]:hidden text-[11px] text-slate-500 dark:text-slate-400 break-words tabular-nums">
                        <span>{ses.topic || t('teacherPortal.payoutTab.noTopic')}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{t('teacherPortal.payoutTab.durationUnit', { minutes: ses.durationMinutes })}</span>
                        <span aria-hidden="true"> · </span>
                        <span className="font-bold text-emerald-600 dark:text-emerald-400">
                          {t('teacherPortal.payoutTab.attendeesCount', { count: ses.attendeesCount })}
                        </span>
                        {ses.isClosed && (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span className="font-semibold text-amber-700 dark:text-amber-300">
                              {t('teacherPortal.payoutTab.closedTag', { by: closerLabel })}
                            </span>
                          </>
                        )}
                      </p>
                      <span className="hidden @[720px]:inline text-slate-500 dark:text-slate-400 text-[11px] break-words min-w-0">
                        {ses.topic || t('teacherPortal.payoutTab.noTopic')}
                      </span>
                      <span className="hidden @[720px]:inline text-slate-500 dark:text-slate-400 text-[11px] tabular-nums whitespace-nowrap">
                        {t('teacherPortal.payoutTab.durationUnit', { minutes: ses.durationMinutes })}
                      </span>
                      <div className="hidden @[720px]:block @[720px]:text-right">
                        <span className="font-bold text-emerald-600 dark:text-emerald-400 tabular-nums whitespace-nowrap">
                          {t('teacherPortal.payoutTab.attendeesCount', { count: ses.attendeesCount })}
                        </span>
                      </div>
                      <div className="hidden @[720px]:flex items-center @[720px]:justify-end gap-1.5">
                        {ses.isClosed ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 dark:text-amber-300 whitespace-nowrap">
                            <Lock className="h-3 w-3 shrink-0" />
                            <span>{t('teacherPortal.payoutTab.closedTag', { by: closerLabel })}</span>
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-400 dark:text-slate-500">
                            {t('studentPortal.historyPanel.sessionOpenLabel')}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          PESTAÑA 4: PERFIL UNIVERSAL (Datos Personales y Preferencias Personales y Seguridad)
          ========================================================================= */}
      {activeTab === 'profile' && <ProfileView />}

      {/* Diálogo AlertDialog de confirmación para acciones masivas de asistencia y pagos */}
      <AlertDialog
        open={Boolean(bulkConfirmDialog)}
        isBusy={isMarkingAllPresent || isCollectingAllPresent}
        onOpenChange={open => {
          if (!open && !isMarkingAllPresent && !isCollectingAllPresent) {
            setBulkConfirmDialog(null);
          }
        }}
      >
        {bulkConfirmDialog && (() => {
          const isAttendanceMark = bulkConfirmDialog.type === 'bulk_mark_present';
          const isAttendanceUnmark = bulkConfirmDialog.type === 'bulk_unmark_present';
          const isPaymentCollect = bulkConfirmDialog.type === 'bulk_collect_all';
          const isBusy = isMarkingAllPresent || isCollectingAllPresent;

          const iconToneClass = isAttendanceMark
            ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400'
            : isAttendanceUnmark
            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
            : isPaymentCollect
            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
            : 'bg-rose-500/15 text-rose-600 dark:text-rose-400';

          const actionTone: 'indigo' | 'emerald' | 'amber' | 'rose' = isAttendanceMark
            ? 'indigo'
            : isAttendanceUnmark
            ? 'amber'
            : isPaymentCollect
            ? 'emerald'
            : 'rose';

          const titleText =
            bulkConfirmDialog.type === 'bulk_mark_present'
              ? t('teacherPortal.confirmDialog.bulkMarkPresentTitle')
              : bulkConfirmDialog.type === 'bulk_unmark_present'
              ? t('teacherPortal.confirmDialog.bulkUnmarkPresentTitle')
              : bulkConfirmDialog.type === 'bulk_collect_all'
              ? t('teacherPortal.confirmDialog.bulkCollectAllTitle')
              : t('teacherPortal.confirmDialog.bulkUncollectAllTitle');

          let descriptionText = '';
          switch (bulkConfirmDialog.type) {
            case 'bulk_mark_present':
              descriptionText = t('teacherPortal.confirmDialog.bulkMarkPresentBody', {
                count: bulkConfirmDialog.count,
                activity: bulkConfirmDialog.activityName,
                date: bulkConfirmDialog.date
              });
              break;
            case 'bulk_unmark_present':
              descriptionText = t('teacherPortal.confirmDialog.bulkUnmarkPresentBody', {
                count: bulkConfirmDialog.count,
                activity: bulkConfirmDialog.activityName,
                date: bulkConfirmDialog.date
              });
              break;
            case 'bulk_collect_all':
              descriptionText = t('teacherPortal.confirmDialog.bulkCollectAllBody', {
                count: bulkConfirmDialog.count,
                amount: bulkConfirmDialog.totalAmount.toFixed(2),
                method: bulkConfirmDialog.methodLabel,
                activity: bulkConfirmDialog.activityName,
                date: bulkConfirmDialog.date
              });
              break;
            case 'bulk_uncollect_all':
              descriptionText = t('teacherPortal.confirmDialog.bulkUncollectAllBody', {
                count: bulkConfirmDialog.count,
                amount: bulkConfirmDialog.totalAmount.toFixed(2),
                activity: bulkConfirmDialog.activityName,
                date: bulkConfirmDialog.date
              });
              break;
          }

          const confirmLabel =
            bulkConfirmDialog.type === 'bulk_mark_present'
              ? t('teacherPortal.confirmDialog.bulkMarkPresentConfirm')
              : bulkConfirmDialog.type === 'bulk_unmark_present'
              ? t('teacherPortal.confirmDialog.bulkUnmarkPresentConfirm')
              : bulkConfirmDialog.type === 'bulk_collect_all'
              ? t('teacherPortal.confirmDialog.bulkCollectAllConfirm', {
                  count: bulkConfirmDialog.count
                })
              : t('teacherPortal.confirmDialog.bulkUncollectAllConfirm', {
                  count: bulkConfirmDialog.count
                });

          const loadingLabel =
            bulkConfirmDialog.type === 'bulk_mark_present'
              ? t('teacherPortal.classControl.markingAllPresent')
              : bulkConfirmDialog.type === 'bulk_unmark_present'
              ? t('teacherPortal.classControl.unmarkingAllPresent')
              : bulkConfirmDialog.type === 'bulk_collect_all'
              ? t('teacherPortal.classControl.collectingAllPresent')
              : t('teacherPortal.classControl.uncollectingAllPresent');

          return (
            <AlertDialogContent>
              <AlertDialogHeader>
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconToneClass}`}
                >
                  {isAttendanceMark ? (
                    <UserCheck className="h-5 w-5" />
                  ) : isPaymentCollect ? (
                    <CheckCircle2 className="h-5 w-5" />
                  ) : (
                    <AlertTriangle className="h-5 w-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <AlertDialogTitle>{titleText}</AlertDialogTitle>
                  <AlertDialogDescription>{descriptionText}</AlertDialogDescription>
                </div>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('teacherPortal.confirmDialog.cancel')}</AlertDialogCancel>
                <AlertDialogAction
                  tone={actionTone}
                  isLoading={isBusy}
                  loadingLabel={loadingLabel}
                  onClick={() => void handleConfirmBulkDialog()}
                >
                  {confirmLabel}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          );
        })()}
      </AlertDialog>

      {/* Notificación fija inferior (portal) para mensajes de éxito/error sin desplazar el layout */}
      {(saveSuccessMsg || classActionError) &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-[calc(8.75rem+env(safe-area-inset-bottom))] left-4 right-4 md:bottom-6 md:left-6 md:right-auto md:max-w-md z-[70] pointer-events-none flex flex-col gap-2"
          >
            {classActionError && (
              <div className="pointer-events-auto rounded-2xl bg-rose-50/95 dark:bg-rose-950/95 border border-rose-500/40 px-3.5 py-2.5 text-xs font-bold text-rose-800 dark:text-rose-200 shadow-xl backdrop-blur-md flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span className="break-words">{classActionError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setClassActionError(null)}
                  aria-label={t('app.close')}
                  className="shrink-0 rounded-lg p-1 text-rose-700/70 dark:text-rose-300/70 hover:bg-rose-500/15 transition"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            {saveSuccessMsg && (
              <div className="pointer-events-auto rounded-2xl bg-emerald-50/95 dark:bg-emerald-950/95 border border-emerald-500/40 px-3.5 py-2.5 text-xs font-bold text-emerald-800 dark:text-emerald-200 shadow-xl backdrop-blur-md flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="break-words">{saveSuccessMsg}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSaveSuccessMsg(null)}
                  aria-label={t('app.close')}
                  className="shrink-0 rounded-lg p-1 text-emerald-700/70 dark:text-emerald-300/70 hover:bg-emerald-500/15 transition"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>,
          document.body
        )}

      {/* Modal AlertDialog de Confirmación para desmarcar pago o quitar alumno de un taller */}
      <AlertDialog
        open={Boolean(confirmDialog)}
        isBusy={isConfirmBusy}
        onOpenChange={open => {
          if (!open && !isConfirmBusy) {
            setConfirmDialog(null);
          }
        }}
      >
        {confirmDialog && (
          <AlertDialogContent className="max-w-sm">
            <AlertDialogHeader>
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 shrink-0">
                {confirmDialog.type === 'delete_payment' ? (
                  <Trash2 className="h-5 w-5" />
                ) : (
                  <UserMinus className="h-5 w-5" />
                )}
              </div>
              <div className="min-w-0">
                <AlertDialogTitle>
                  {confirmDialog.type === 'delete_payment'
                    ? t('teacherPortal.confirmDialog.deletePaymentTitle')
                    : t('teacherPortal.confirmDialog.removeStudentTitle')}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {confirmDialog.type === 'delete_payment' ? (
                    <>
                      {t('teacherPortal.confirmDialog.deletePaymentPrefix')}
                      <strong>{confirmDialog.studentName}</strong>
                      {t('teacherPortal.confirmDialog.deletePaymentMiddle')}
                      <strong>{confirmDialog.amount.toFixed(2)} €</strong>
                      {t('teacherPortal.confirmDialog.deletePaymentSuffix')}
                    </>
                  ) : (
                    <>
                      {t('teacherPortal.confirmDialog.removeStudentPrefix')}
                      <strong>{confirmDialog.studentName}</strong>
                      {t('teacherPortal.confirmDialog.removeStudentMiddle')}
                      <strong>{confirmDialog.activityName}</strong>
                      {t('teacherPortal.confirmDialog.removeStudentSuffix')}
                    </>
                  )}
                </AlertDialogDescription>
              </div>
            </AlertDialogHeader>

            <AlertDialogFooter>
              <AlertDialogCancel>{t('teacherPortal.confirmDialog.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                tone="rose"
                isLoading={isConfirmBusy}
                loadingLabel={t('teacherPortal.confirmDialog.processing')}
                onClick={() => void handleConfirmDialogAction()}
              >
                {confirmDialog.type === 'delete_payment'
                  ? t('teacherPortal.confirmDialog.confirmDeletePayment')
                  : t('teacherPortal.confirmDialog.confirmRemoveStudent')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>

      {/* Modal de moderación de baja desde el banner del monitor */}
      <DropModerationModal
        target={portalDropTarget}
        isProcessing={isPortalDropModerating}
        onClose={() => setPortalDropTarget(null)}
        onReject={async (target, notes) => {
          setIsPortalDropModerating(true);
          setPortalRequestError(null);
          try {
            const res = await rejectActivityUnenrollment(
              target.studentId,
              target.activityId,
              notes?.trim() || undefined
            );
            if (res.success) {
              setPortalDropTarget(null);
            } else if (res.error) {
              setPortalRequestError(res.error);
            }
          } finally {
            setIsPortalDropModerating(false);
          }
        }}
        onApprove={async (target, checklist) => {
          setIsPortalDropModerating(true);
          setPortalRequestError(null);
          try {
            const res = await approveActivityUnenrollment(
              target.studentId,
              target.activityId,
              checklist
            );
            if (res.success) {
              setPortalDropTarget(null);
            } else if (res.error) {
              setPortalRequestError(res.error);
            }
          } finally {
            setIsPortalDropModerating(false);
          }
        }}
      />

      {/* Modal para Reabrir Clase Cerrada (motivo/explicación obligatorio) */}
      {isReopenModalOpen && matchingClassSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleConfirmReopenClass}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0">
                  <Unlock className="h-5 w-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    {t('teacherPortal.classControl.reopenModal.title')}
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {t('teacherPortal.classControl.reopenModal.subtitle', {
                      activity: activeClassActivity?.name || '',
                      date: sessionDate
                    })}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isReopeningClass}
                onClick={() => setIsReopenModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {matchingClassSession.closedBy && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 px-3 py-2 text-xs text-slate-600 dark:text-slate-300">
                {t('teacherPortal.classControl.reopenModal.closedByLabel', {
                  by: t(
                    `teacherPortal.classControl.closedBy.${matchingClassSession.closedBy}` as
                      | 'teacherPortal.classControl.closedBy.profesor'
                      | 'teacherPortal.classControl.closedBy.automatica'
                      | 'teacherPortal.classControl.closedBy.administrador'
                  )
                })}
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                {t('teacherPortal.classControl.reopenModal.reasonLabel')}
              </label>
              <textarea
                rows={3}
                required
                value={reopenReasonInput}
                onChange={e => {
                  setReopenReasonInput(e.target.value);
                  if (reopenReasonError) setReopenReasonError(null);
                }}
                placeholder={t('teacherPortal.classControl.reopenModal.reasonPlaceholder')}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs text-slate-900 dark:text-white focus:outline-indigo-500"
              />
              {reopenReasonError && (
                <p className="mt-1.5 text-[11px] font-bold text-rose-600 dark:text-rose-400">
                  {reopenReasonError}
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isReopeningClass}
                onClick={() => setIsReopenModalOpen(false)}
                className="rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                {t('teacherPortal.classControl.reopenModal.cancel')}
              </button>
              <button
                type="submit"
                disabled={isReopeningClass || !reopenReasonInput.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-bold text-white hover:bg-amber-700 transition disabled:opacity-50"
              >
                {isReopeningClass && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>
                  {isReopeningClass
                    ? t('teacherPortal.classControl.reopenModal.confirming')
                    : t('teacherPortal.classControl.reopenModal.confirm')}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal / Bottom-sheet móvil de Cobro Parcial (PC) */}
      {mobilePartialModal && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => {
            setMobilePartialModal(null);
            setMobilePartialError(null);
          }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 p-0 sm:p-4 backdrop-blur-xs"
        >
          <form
            onClick={e => e.stopPropagation()}
            onSubmit={handleConfirmMobilePartialModal}
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4"
          >
            <div className="mx-auto h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-700 sm:hidden" />

            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                {(() => {
                  const activeMeta = getMobilePaymentMeta(mobilePartialModal.currentStatus);
                  return (
                    <div
                      className={`flex h-10 w-10 items-center justify-center rounded-xl border shrink-0 font-black text-xs ${activeMeta.buttonClass}`}
                    >
                      {activeMeta.code}
                    </div>
                  );
                })()}
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    {t('teacherPortal.classControl.mobilePartialModal.title')}
                  </h4>
                  {(() => {
                    const modalStudent = students.find(s => s.id === mobilePartialModal.studentId);
                    return (
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                        <StudentNameButton
                          name={modalStudent?.name || mobilePartialModal.studentName}
                          phone={modalStudent?.phone}
                          email={modalStudent?.email}
                          subtitle={activeClassActivity?.name}
                          className="font-bold text-slate-800 dark:text-slate-200"
                        />
                        {activeClassActivity?.name && (
                          <span className="truncate">· {activeClassActivity.name}</span>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobilePartialModal(null);
                  setMobilePartialError(null);
                }}
                aria-label={t('teacherPortal.classControl.mobilePartialModal.cancel')}
                className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 touch-manipulation active:scale-95 transition shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {t('teacherPortal.classControl.mobilePartialModal.quickSwitchLabel')}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {(['pending', 'paid', 'overdue', 'exempt', 'cancelled'] as PaymentStatus[]).map(st => {
                  const meta = getMobilePaymentMeta(st);
                  const isActive = mobilePartialModal.currentStatus === st;
                  return (
                    <button
                      key={st}
                      type="button"
                      disabled={isCurrentClassClosed}
                      onClick={() => {
                        applyMobilePaymentStatus(
                          mobilePartialModal.studentId,
                          mobilePartialModal.fullFee,
                          st,
                          undefined,
                          mobilePartialMethodInput
                        );
                        setMobilePartialModal(null);
                        setMobilePartialError(null);
                      }}
                      title={meta.fullLabel}
                      className={`flex-1 min-w-[calc(33%-0.25rem)] min-h-[44px] px-2.5 rounded-xl text-xs font-extrabold border transition touch-manipulation active:scale-95 disabled:opacity-50 ${
                        meta.buttonClass
                      } ${
                        isActive
                          ? 'ring-2 ring-indigo-500 ring-offset-1 dark:ring-offset-slate-900'
                          : ''
                      }`}
                    >
                      {meta.code}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-2.5 text-center">
              <div>
                <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  {t('teacherPortal.classControl.mobilePartialModal.feeLabel')}
                </span>
                <span className="text-xs font-extrabold text-slate-900 dark:text-white">
                  {mobilePartialModal.fullFee.toFixed(2)} €
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  {t('teacherPortal.classControl.mobilePartialModal.alreadyPaidLabel')}
                </span>
                <span className="text-xs font-extrabold text-amber-700 dark:text-amber-300">
                  {mobilePartialModal.alreadyPaid.toFixed(2)} €
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  {t('teacherPortal.classControl.mobilePartialModal.remainingLabel')}
                </span>
                <span className="text-xs font-extrabold text-slate-900 dark:text-white">
                  {Math.max(0, mobilePartialModal.fullFee - mobilePartialModal.alreadyPaid).toFixed(2)} €
                </span>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
                    {t('teacherPortal.classControl.mobilePartialModal.amountLabel')}
                  </label>
                  <div className="flex items-center gap-1.5">
                    {(() => {
                      const halfVal =
                        mobilePartialModal.fullFee > 1
                          ? Math.round((mobilePartialModal.fullFee / 2) * 100) / 100
                          : mobilePartialModal.fullFee;
                      const remVal =
                        mobilePartialModal.alreadyPaid > 0
                          ? Math.max(
                              0,
                              Math.round(
                                (mobilePartialModal.fullFee - mobilePartialModal.alreadyPaid) * 100
                              ) / 100
                            )
                          : 0;
                      return (
                        <>
                          <button
                            type="button"
                            disabled={isCurrentClassClosed}
                            onClick={() => {
                              setMobilePartialAmountInput(String(halfVal));
                              setMobilePartialError(null);
                            }}
                            className="min-h-[36px] rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-1 text-[11px] font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 touch-manipulation active:scale-95 transition disabled:opacity-50"
                          >
                            {t('teacherPortal.classControl.mobilePartialModal.useHalfButton', {
                              amount: halfVal.toFixed(2)
                            })}
                          </button>
                          {remVal > 0 && Math.abs(remVal - halfVal) > 0.01 && (
                            <button
                              type="button"
                              disabled={isCurrentClassClosed}
                              onClick={() => {
                                setMobilePartialAmountInput(String(remVal));
                                setMobilePartialError(null);
                              }}
                              className="min-h-[36px] rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 touch-manipulation active:scale-95 transition disabled:opacity-50"
                            >
                              {t('teacherPortal.classControl.mobilePartialModal.useRemainingButton', {
                                amount: remVal.toFixed(2)
                              })}
                            </button>
                          )}
                        </>
                      );
                    })()}
                  </div>
                </div>
                <div className="relative">
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0.01"
                    disabled={isCurrentClassClosed}
                    required
                    value={mobilePartialAmountInput}
                    onChange={e => {
                      setMobilePartialAmountInput(e.target.value);
                      if (mobilePartialError) setMobilePartialError(null);
                    }}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-4 pr-9 py-2.5 text-base font-black text-right text-slate-900 dark:text-white focus:outline-amber-500 disabled:opacity-60"
                  />
                  <span className="absolute right-3.5 top-3 text-sm font-bold text-slate-400 pointer-events-none">
                    €
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  {t('teacherPortal.classControl.mobilePartialModal.fullAmountHint', {
                    fee: mobilePartialModal.fullFee.toFixed(2)
                  })}
                </p>
                {mobilePartialError && (
                  <p className="mt-1 text-[11px] font-bold text-rose-600 dark:text-rose-400">
                    {mobilePartialError}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                  {t('teacherPortal.classControl.mobilePartialModal.methodLabel')}
                </label>
                <select
                  disabled={isCurrentClassClosed}
                  value={mobilePartialMethodInput}
                  onChange={e => setMobilePartialMethodInput(e.target.value as PaymentMethod)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-base sm:text-sm font-semibold text-slate-900 dark:text-white focus:outline-amber-500 disabled:opacity-60"
                >
                  <option value="cash">{t('teacherPortal.classControl.methodCash')}</option>
                  <option value="bizum">{t('teacherPortal.classControl.methodBizum')}</option>
                  <option value="transfer">{t('teacherPortal.classControl.methodTransfer')}</option>
                  <option value="card">{t('common.paymentMethods.cardDebitCredit')}</option>
                </select>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setMobilePartialModal(null);
                  setMobilePartialError(null);
                }}
                className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition touch-manipulation active:scale-95"
              >
                {t('teacherPortal.classControl.mobilePartialModal.cancel')}
              </button>
              <button
                type="submit"
                disabled={isCurrentClassClosed}
                className="min-h-[44px] rounded-xl bg-amber-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-amber-700 transition shadow-xs touch-manipulation active:scale-95 disabled:opacity-50"
              >
                {t('teacherPortal.classControl.mobilePartialModal.confirm')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal de valoración de mensaje de cuota del alumno */}
      {evaluatingPaymentMessage && (() => {
        const linkedPayment = payments.find(p => p.id === evaluatingPaymentMessage.paymentId);
        const isAlreadyPaid = linkedPayment?.status === 'paid';
        const methodLabel = evaluatingPaymentMessage.paymentMethod
          ? getPaymentMethodLabel(evaluatingPaymentMessage.paymentMethod, t)
          : '';

        return (
          <div
            role="dialog"
            aria-modal="true"
            onClick={() => !isEvaluatingPaymentMsg && setEvaluatingPaymentMessage(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
          >
            <div
              onClick={e => e.stopPropagation()}
              className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 shrink-0">
                    <ClipboardCheck className="h-5 w-5" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                      {t('teacherPortal.paymentMessageEvalModal.title')}
                    </h4>
                    <p className="text-xs text-slate-600 dark:text-slate-300 font-semibold mt-0.5">
                      {evaluatingPaymentMessage.studentName}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {evaluatingPaymentMessage.activityName} · {evaluatingPaymentMessage.periodMonth}
                      {evaluatingPaymentMessage.amount !== undefined
                        ? ` · ${evaluatingPaymentMessage.amount.toFixed(2)} €`
                        : ''}
                      {evaluatingPaymentMessage.receiptNumber
                        ? ` (${evaluatingPaymentMessage.receiptNumber})`
                        : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isEvaluatingPaymentMsg}
                  onClick={() => setEvaluatingPaymentMessage(null)}
                  className="min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:p-1.5 inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition shrink-0"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-3 space-y-1.5 text-xs">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                      evaluatingPaymentMessage.reportedPaid
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                    }`}
                  >
                    {evaluatingPaymentMessage.reportedPaid
                      ? t('teacherPortal.paymentMessagesBanner.reportedPaidBadge')
                      : t('teacherPortal.paymentMessagesBanner.inquiryBadge')}
                  </span>
                  {linkedPayment && (
                    <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                      {t('teacherPortal.paymentMessageEvalModal.currentFeeStatusLabel', {
                        status:
                          linkedPayment.status === 'paid'
                            ? t('studentPortal.statusPaid')
                            : linkedPayment.status === 'partial'
                            ? t('studentPortal.statusPartial')
                            : t('studentPortal.statusPending')
                      })}
                    </span>
                  )}
                </div>

                {evaluatingPaymentMessage.reportedPaid && evaluatingPaymentMessage.paidToName && (
                  <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                    {t('teacherPortal.paymentMessagesBanner.paidToLine', {
                      recipient: evaluatingPaymentMessage.paidToName,
                      method: methodLabel ? ` (${methodLabel})` : ''
                    })}
                  </p>
                )}

                {evaluatingPaymentMessage.message && (
                  <p className="text-xs text-slate-700 dark:text-slate-200 italic">
                    "{evaluatingPaymentMessage.message}"
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200">
                  {t('teacherPortal.paymentMessageEvalModal.evaluationLabel')}
                </label>
                <textarea
                  rows={3}
                  value={evalTeacherNote}
                  onChange={e => setEvalTeacherNote(e.target.value)}
                  placeholder={t('teacherPortal.paymentMessageEvalModal.evaluationPlaceholder')}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-indigo-500 resize-none"
                />
              </div>

              {!isAlreadyPaid && (
                <div className="rounded-xl border border-emerald-500/25 bg-emerald-50/40 dark:bg-emerald-950/20 p-3 space-y-2.5 text-xs">
                  <label className="flex items-start gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={evalMarkAsPaid}
                      onChange={e => setEvalMarkAsPaid(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {t('teacherPortal.paymentMessageEvalModal.markAsPaidCheckbox')}
                    </span>
                  </label>

                  {evalMarkAsPaid && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                          {t('teacherPortal.classControl.mobilePartialModal.methodLabel')}
                        </label>
                        <select
                          value={evalPaymentMethod}
                          onChange={e => setEvalPaymentMethod(e.target.value as PaymentMethod)}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-semibold text-slate-900 dark:text-white"
                        >
                          <option value="cash">{t('common.paymentMethods.cash')}</option>
                          <option value="bizum">{t('common.paymentMethods.bizum')}</option>
                          <option value="transfer">{t('common.paymentMethods.transfer')}</option>
                          <option value="card">{t('common.paymentMethods.cardDebitCredit')}</option>
                        </select>
                      </div>
                      <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-700 dark:text-slate-300 pt-4 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={evalCollectedByTeacher}
                          onChange={e => setEvalCollectedByTeacher(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                        />
                        <span>{t('teacherPortal.paymentMessageEvalModal.collectedByTeacherLabel')}</span>
                      </label>
                    </div>
                  )}
                </div>
              )}

              {evalPaymentMsgError && (
                <p className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                  {evalPaymentMsgError}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={isEvaluatingPaymentMsg}
                  onClick={() => setEvaluatingPaymentMessage(null)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  {t('teacherPortal.paymentMessageEvalModal.cancel')}
                </button>
                <button
                  type="button"
                  disabled={isEvaluatingPaymentMsg}
                  onClick={() => void handleEvaluatePaymentMessage('rejected')}
                  className="inline-flex items-center gap-1 rounded-xl border border-rose-500/40 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/60 disabled:opacity-50"
                >
                  {isEvaluatingPaymentMsg && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{t('teacherPortal.paymentMessageEvalModal.rejectButton')}</span>
                </button>
                <button
                  type="button"
                  disabled={isEvaluatingPaymentMsg}
                  onClick={() => void handleEvaluatePaymentMessage('approved')}
                  className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {isEvaluatingPaymentMsg && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{t('teacherPortal.paymentMessageEvalModal.approveButton')}</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      {isCloseConfirmModalOpen && activeClassActivity && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => !isClosingClass && !isCollectingAllPresent && setIsCloseConfirmModalOpen(false)}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 p-0 sm:p-4 backdrop-blur-xs"
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    {t('teacherPortal.classControl.closeConfirmModal.title')}
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    {t('teacherPortal.classControl.closeConfirmModal.subtitle', {
                      activity: activeClassActivity.name,
                      date: sessionDate
                    })}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isClosingClass || isCollectingAllPresent}
                onClick={() => setIsCloseConfirmModalOpen(false)}
                className="min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:p-1.5 inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl border border-amber-500/30 bg-amber-50/70 dark:bg-amber-950/25 px-3.5 py-2.5 text-xs font-semibold text-amber-900 dark:text-amber-200 tabular-nums">
              {t('teacherPortal.classControl.closeConfirmModal.unpaidPresentSummary', {
                present: classSessionStats.presentCount,
                total: classSessionStats.totalCount,
                unpaid: classSessionStats.unpaidPresentCount
              })}
            </div>

            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={isClosingClass || isCollectingAllPresent}
                onClick={() => void handleCollectPresentAndCloseClass()}
                className="min-h-[44px] w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 transition shadow-xs active:scale-[0.99] touch-manipulation disabled:opacity-50"
              >
                {(isCollectingAllPresent || isClosingClass) && (
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                )}
                <span>
                  {t('teacherPortal.classControl.closeConfirmModal.collectAndClose', {
                    count: classSessionStats.unpaidPresentCount
                  })}
                </span>
              </button>

              <button
                type="button"
                disabled={isClosingClass || isCollectingAllPresent}
                onClick={() => {
                  setIsCloseConfirmModalOpen(false);
                  void handleCloseClass();
                }}
                className="min-h-[44px] w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2.5 text-xs font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition active:scale-[0.99] touch-manipulation disabled:opacity-50"
              >
                <Lock className="h-3.5 w-3.5 shrink-0" />
                <span>{t('teacherPortal.classControl.closeConfirmModal.closeAnyway')}</span>
              </button>

              <button
                type="button"
                disabled={isClosingClass || isCollectingAllPresent}
                onClick={() => setIsCloseConfirmModalOpen(false)}
                className="min-h-[44px] w-full inline-flex items-center justify-center rounded-xl px-4 py-2 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition touch-manipulation"
              >
                {t('teacherPortal.classControl.closeConfirmModal.cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      <QuickSessionModal
        isOpen={Boolean(quickPayoutSessionTarget)}
        onClose={() => setQuickPayoutSessionTarget(null)}
        activity={quickPayoutSessionTarget?.activity || null}
        initialDate={quickPayoutSessionTarget?.date}
        onOpenClassControl={(activityId, date) => {
          manualClassChoiceRef.current = true;
          lastDateAutoActivityRef.current = activityId;
          setSelectedClassActivityId(activityId);
          if (date) {
            setSessionDate(date);
          }
          setIsWorkshopAccordionOpen(true);
          setIsCalendarOpen(false);
          setActiveTab('class_control');
        }}
      />

      <ActivityDetailModal
        activity={selectedWorkshopDetail}
        onClose={() => setSelectedWorkshopDetail(null)}
      />
    </div>
  );
};