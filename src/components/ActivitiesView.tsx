import React, { useMemo, useState, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { useAcademyData } from '../context/AcademyDataContext';
import { useFinance } from '../context/FinanceContext';
import { useModeration } from '../context/ModerationContext';
import { createTranslator } from '../lib/i18n';
import { buildWhatsappHref } from '../lib/phone';
import {
  getStudentUnpaidPayments,
  isSettledOrPartialIncomeStatus,
  sumPaymentAmounts
} from '../lib/billing';
import { Activity, UserRole } from '../types';
import {
  Plus,
  Users,
  Clock,
  Edit2,
  Trash2,
  CheckCircle2,
  Send,
  GraduationCap,
  MessageCircle,
  UserMinus,
  AlertTriangle,
  X,
  Check,
  Loader2,
  MapPin,
  ChevronDown
} from 'lucide-react';
import { TeacherWorkshopsSection } from './TeacherPortalView';
import { ActivityHistoryDropdown } from './ActivityHistoryDropdown';
import { StudentNameButton } from './ContactQuickActions';
import { ActivityDetailModal } from './ActivityDetailModal';
import { DropModerationModal, DropModerationTarget } from './DropModerationModal';
import { QuickSessionModal } from './QuickSessionModal';
import { resolveCurrentTeacher } from '../lib/teacherUtils';

interface ActivitiesViewProps {
  onOpenAddActivity: (activity?: Activity) => void;
  onOpenAddStudent: () => void;
  onOpenEnrollStudent?: (activityId?: string) => void;
  onOpenClassControl?: (activityId: string, date: string) => void;
}

export type EnrollmentButtonStatus =
  | null
  | 'pending_enrollment'
  | 'approved'
  | 'pending_withdrawal';

interface EnrollmentButtonLabels {
  requestEnrollment: string;
  pendingEnrollment: string;
  requestWithdrawal: string;
  pendingWithdrawal: string;
  pendingEnrollmentTitle?: string;
  requestWithdrawalTitle?: string;
  pendingWithdrawalTitle?: string;
}

interface EnrollmentButtonProps {
  status: EnrollmentButtonStatus;
  isLoading: boolean;
  onClick: () => void | Promise<void>;
  fullWidth?: boolean;
  responsiveFullWidth?: boolean;
  labels: EnrollmentButtonLabels;
}

const AMBER_PENDING_BUTTON_CLASSES =
  'border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20';

const EnrollmentButton: React.FC<EnrollmentButtonProps> = ({
  status,
  isLoading,
  onClick,
  fullWidth = false,
  responsiveFullWidth = false,
  labels
}) => {
  const buttonConfig: {
    text: string;
    title?: string;
    icon: React.ReactNode;
    styleClasses: string;
  } = (() => {
    switch (status) {
      case 'pending_enrollment':
        return {
          text: labels.pendingEnrollment,
          title: labels.pendingEnrollmentTitle,
          icon: <Clock className="h-3.5 w-3.5 shrink-0" />,
          styleClasses: AMBER_PENDING_BUTTON_CLASSES
        };
      case 'approved':
        return {
          text: labels.requestWithdrawal,
          title: labels.requestWithdrawalTitle,
          icon: <UserMinus className="h-3.5 w-3.5 shrink-0" />,
          styleClasses:
            'border border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 hover:bg-rose-600 hover:text-white dark:hover:bg-rose-600 dark:hover:text-white'
        };
      case 'pending_withdrawal':
        return {
          text: labels.pendingWithdrawal,
          title: labels.pendingWithdrawalTitle,
          icon: <Clock className="h-3.5 w-3.5 shrink-0" />,
          styleClasses: AMBER_PENDING_BUTTON_CLASSES
        };
      default:
        return {
          text: labels.requestEnrollment,
          icon: <Send className="h-3.5 w-3.5 shrink-0" />,
          styleClasses:
            'border border-transparent bg-emerald-600 text-white hover:bg-emerald-700'
        };
    }
  })();

  return (
    <button
      type="button"
      disabled={isLoading}
      onClick={onClick}
      title={buttonConfig.title}
      aria-busy={isLoading}
      className={`min-h-[44px] md:min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition shadow-xs whitespace-nowrap active:scale-[0.99] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
        fullWidth ? 'w-full' : responsiveFullWidth ? 'sm:w-full' : ''
      } ${buttonConfig.styleClasses}`}
    >
      {isLoading ? (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
      ) : (
        buttonConfig.icon
      )}
      <span>{buttonConfig.text}</span>
    </button>
  );
};

export const ActivitiesView: React.FC<ActivitiesViewProps> = ({
  onOpenAddActivity,
  onOpenAddStudent,
  onOpenEnrollStudent,
  onOpenClassControl
}) => {
  const { currentRole, currentTeacherId, currentStudentId, currentUser, language } = useAuth();
  const {
    activities,
    teachers,
    students,
    deleteActivity,
    unenrollStudentFromActivity
  } = useAcademyData();
  const { payments, periodPayments } = useFinance();
  const {
    requestActivityEnrollment,
    cancelActivityEnrollmentRequest,
    confirmActivityEnrollment,
    rejectActivityEnrollment,
    requestActivityUnenrollment,
    cancelActivityUnenrollmentRequest,
    approveActivityUnenrollment,
    rejectActivityUnenrollment
  } = useModeration();
  const t = createTranslator(language);

  const currentTeacher = resolveCurrentTeacher({
    currentRole,
    currentUser,
    currentTeacherId,
    teachers
  });

  const currentStudent = useMemo(() => {
    const emailNorm = (currentUser?.email || '').trim().toLowerCase();
    return (
      students.find(
        s =>
          (currentUser?.studentId && s.id === currentUser.studentId) ||
          (currentUser?.id && s.profileId === currentUser.id) ||
          (emailNorm && s.email.trim().toLowerCase() === emailNorm)
      ) ||
      students.find(s => s.id === currentStudentId) ||
      undefined
    );
  }, [students, currentUser, currentStudentId]);

  const isAdmin = currentRole === UserRole.Admin;
  const isTeacher = currentRole === UserRole.Monitor;
  const isStudent = currentRole === UserRole.Alumno;
  const isSocio = currentRole === UserRole.Socio;
  const isUnion = currentRole === UserRole.Hibrido;

  // Filtro interno para monitor-alumno (unión de asignadas + disponibles para solicitar)
  const [unionFilter, setUnionFilter] = useState<'all' | 'assigned' | 'request'>('all');

  const storageKey = `triskell_activity_requests_${currentUser?.id || currentStudentId || 'guest'}`;
  const [legacyRequestedIds, setLegacyRequestedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyActivityKey, setBusyActivityKey] = useState<string | null>(null);
  const [loadingByActivity, setLoadingByActivity] = useState<Record<string, boolean>>({});
  const [statusOverrideByActivity, setStatusOverrideByActivity] = useState<
    Record<string, EnrollmentButtonStatus>
  >({});
  const resolvedStudentIdsRef = useRef<Record<string, string>>({});
  const currentStudentRef = useRef(currentStudent);
  currentStudentRef.current = currentStudent;
  const [pendingRemoval, setPendingRemoval] = useState<{
    studentId: string;
    studentName: string;
    activityId: string;
    activityName: string;
  } | null>(null);
  const [pendingActivityDelete, setPendingActivityDelete] = useState<Activity | null>(null);
  const [selectedActivityForModal, setSelectedActivityForModal] = useState<Activity | null>(null);
  const [quickSessionTarget, setQuickSessionTarget] = useState<{
    activity: Activity;
    scheduleLabel: string;
  } | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);
  const [isDeletingActivity, setIsDeletingActivity] = useState(false);
  const [expandedPendingByActivity, setExpandedPendingByActivity] = useState<
    Record<string, boolean>
  >({});
  const [expandedDropsByActivity, setExpandedDropsByActivity] = useState<
    Record<string, boolean>
  >({});
  const [expandedStudentsByActivity, setExpandedStudentsByActivity] = useState<
    Record<string, boolean>
  >({});
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      timersRef.current.forEach(id => window.clearTimeout(id));
      timersRef.current = [];
    };
  }, []);

  const scheduleFeedbackClear = (ms: number) => {
    const id = window.setTimeout(() => {
      setFeedbackMsg(null);
      timersRef.current = timersRef.current.filter(tId => tId !== id);
    }, ms);
    timersRef.current.push(id);
  };

  const [dropModerationTarget, setDropModerationTarget] = useState<DropModerationTarget | null>(null);
  const [isModeratingDrop, setIsModeratingDrop] = useState(false);

  const removeLegacyRequestId = (actId: string) => {
    setLegacyRequestedIds(prev => {
      const next = prev.filter(id => id !== actId);
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Ignorar
      }
      return next;
    });
  };

  const handleConfirmUnenroll = async () => {
    if (!pendingRemoval) return;
    setIsRemoving(true);
    setErrorMsg(null);
    const removalSnapshot = pendingRemoval;
    try {
      const res = await unenrollStudentFromActivity(
        removalSnapshot.studentId,
        removalSnapshot.activityId
      );
      if (res.success) {
        setFeedbackMsg(
          t('activitiesView.removeSuccess', {
            name: removalSnapshot.studentName,
            activity: removalSnapshot.activityName
          })
        );
        scheduleFeedbackClear(4000);
      } else {
        setErrorMsg(res.error || t('activitiesView.removeErrorFallback'));
      }
      setPendingRemoval(null);
    } finally {
      setIsRemoving(false);
    }
  };

  const openDropModerationModal = (target: DropModerationTarget) => {
    setDropModerationTarget(target);
  };

  const handleApproveDrop = async (
    target: DropModerationTarget,
    checklist: { debtsChecked: boolean; materialsChecked: boolean; notes?: string }
  ) => {
    if (!checklist.debtsChecked || !checklist.materialsChecked) return;
    setIsModeratingDrop(true);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const res = await approveActivityUnenrollment(target.studentId, target.activityId, {
        debtsChecked: checklist.debtsChecked,
        materialsChecked: checklist.materialsChecked,
        notes: checklist.notes
      });
      if (res.success) {
        setDropModerationTarget(null);
        setFeedbackMsg(
          t('activitiesView.dropApprovedSuccess', {
            name: target.studentName,
            activity: target.activityName
          })
        );
        scheduleFeedbackClear(4500);
      } else {
        setErrorMsg(res.error || t('activitiesView.dropApproveError'));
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
    setBusyActivityKey(`rejectDrop:${studentId}:${activityId}`);
    setIsModeratingDrop(true);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const res = await rejectActivityUnenrollment(
        studentId,
        activityId,
        notes?.trim() || undefined
      );
      if (res.success) {
        if (
          dropModerationTarget?.studentId === studentId &&
          dropModerationTarget?.activityId === activityId
        ) {
          setDropModerationTarget(null);
        }
        setFeedbackMsg(
          t('activitiesView.dropRejectedSuccess', {
            name: studentName,
            activity: activityName
          })
        );
        scheduleFeedbackClear(4500);
      } else {
        setErrorMsg(res.error || t('activitiesView.dropRejectError'));
      }
    } finally {
      setBusyActivityKey(null);
      setIsModeratingDrop(false);
    }
  };

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      setLegacyRequestedIds(raw ? JSON.parse(raw) : []);
    } catch {
      setLegacyRequestedIds([]);
    }
  }, [storageKey]);

  useEffect(() => {
    setStatusOverrideByActivity(prev => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      let changed = false;
      const next = { ...prev };
      for (const actId of keys) {
        if (loadingByActivity[actId]) continue;
        const myEnrollment = currentStudent?.activities.find(a => a.activityId === actId);
        const myPending = (currentStudent?.pendingEnrollments || []).find(
          a => a.activityId === actId
        );
        const derived: EnrollmentButtonStatus = myEnrollment
          ? myEnrollment.status === 'pending_unenroll' ||
            myEnrollment.status === 'pending_withdrawal'
            ? 'pending_withdrawal'
            : 'approved'
          : myPending || legacyRequestedIds.includes(actId)
          ? 'pending_enrollment'
          : null;
        if (derived === prev[actId]) {
          delete next[actId];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [currentStudent, legacyRequestedIds, loadingByActivity]);

  const handleEnrollmentButtonAction = async (
    act: Activity,
    currentStatus: EnrollmentButtonStatus
  ): Promise<void> => {
    if (loadingByActivity[act.id]) return;

    setLoadingByActivity(prev => ({ ...prev, [act.id]: true }));
    setErrorMsg(null);
    setFeedbackMsg(null);

    try {
      const latestStudent = currentStudentRef.current;
      const targetStudentId =
        latestStudent?.id || currentStudentId || resolvedStudentIdsRef.current[act.id];

      if (currentStatus === null) {
        const res = await requestActivityEnrollment(act.id, latestStudent?.id);
        if (res.studentId) {
          resolvedStudentIdsRef.current[act.id] = res.studentId;
        }
        if (res.success) {
          removeLegacyRequestId(act.id);
          setStatusOverrideByActivity(prev => ({ ...prev, [act.id]: 'pending_enrollment' }));
          setFeedbackMsg(t('activitiesView.requestSentSuccess', { activity: act.name }));
          scheduleFeedbackClear(5000);
        } else {
          setErrorMsg(res.error || t('activitiesView.requestSentError', { activity: act.name }));
        }
        return;
      }

      if (currentStatus === 'pending_enrollment') {
        const hasDbPending = Boolean(
          (latestStudent?.pendingEnrollments || []).some(e => e.activityId === act.id) ||
            resolvedStudentIdsRef.current[act.id]
        );
        if (targetStudentId && hasDbPending) {
          const res = await cancelActivityEnrollmentRequest(targetStudentId, act.id);
          if (!res.success) {
            setErrorMsg(res.error || t('activitiesView.cancelRequestError'));
            return;
          }
        }
        removeLegacyRequestId(act.id);
        setStatusOverrideByActivity(prev => ({ ...prev, [act.id]: null }));
        setFeedbackMsg(t('activitiesView.cancelRequestSuccess', { activity: act.name }));
        scheduleFeedbackClear(4000);
        return;
      }

      if (currentStatus === 'approved') {
        if (!targetStudentId) {
          setErrorMsg(t('activitiesView.dropRequestError'));
          return;
        }
        const res = await requestActivityUnenrollment(targetStudentId, act.id);
        if (res.success) {
          setStatusOverrideByActivity(prev => ({ ...prev, [act.id]: 'pending_withdrawal' }));
          setFeedbackMsg(t('activitiesView.dropRequestSentSuccess', { activity: act.name }));
          scheduleFeedbackClear(5000);
        } else {
          setErrorMsg(res.error || t('activitiesView.dropRequestError'));
        }
        return;
      }

      if (currentStatus === 'pending_withdrawal') {
        if (!targetStudentId) {
          setErrorMsg(t('activitiesView.dropRequestError'));
          return;
        }
        const res = await cancelActivityUnenrollmentRequest(targetStudentId, act.id);
        if (res.success) {
          setStatusOverrideByActivity(prev => ({ ...prev, [act.id]: 'approved' }));
          setFeedbackMsg(
            t('activitiesView.dropRequestCancelledSuccess', { activity: act.name })
          );
          scheduleFeedbackClear(4500);
        } else {
          setErrorMsg(res.error || t('activitiesView.dropRequestError'));
        }
      }
    } finally {
      setLoadingByActivity(prev => ({ ...prev, [act.id]: false }));
    }
  };

  const handleConfirmPendingEnrollment = async (
    studentId: string,
    studentName: string,
    act: Activity
  ) => {
    setBusyActivityKey(`confirm:${studentId}:${act.id}`);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const res = await confirmActivityEnrollment(studentId, act.id);
      if (res.success) {
        setFeedbackMsg(t('activitiesView.confirmSuccess', { name: studentName, activity: act.name }));
        scheduleFeedbackClear(4000);
      } else {
        setErrorMsg(res.error || t('activitiesView.confirmError'));
      }
    } finally {
      setBusyActivityKey(null);
    }
  };

  const handleRejectPendingEnrollment = async (
    studentId: string,
    studentName: string,
    act: Activity
  ) => {
    setBusyActivityKey(`reject:${studentId}:${act.id}`);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const res = await rejectActivityEnrollment(studentId, act.id);
      if (res.success) {
        setFeedbackMsg(t('activitiesView.rejectSuccess', { name: studentName, activity: act.name }));
        scheduleFeedbackClear(4000);
      } else {
        setErrorMsg(res.error || t('activitiesView.rejectError'));
      }
    } finally {
      setBusyActivityKey(null);
    }
  };

  // Filtrado de actividades según rol
  const visibleActivities = useMemo(() => {
    if (isAdmin) return activities;
    if (isTeacher) {
      return activities.filter(act => act.teacherId === currentTeacher?.id);
    }
    if (isStudent || isSocio) {
      return activities.filter(act => act.active !== false);
    }
    // teacher_student (unión)
    if (unionFilter === 'assigned') {
      return activities.filter(act => act.teacherId === currentTeacher?.id);
    }
    if (unionFilter === 'request') {
      return activities.filter(act => act.active !== false && act.teacherId !== currentTeacher?.id);
    }
    return activities.filter(act => act.active !== false || act.teacherId === currentTeacher?.id);
  }, [activities, isAdmin, isTeacher, isStudent, isSocio, isUnion, unionFilter, currentTeacher?.id]);

  const headerSubtitle = useMemo(() => {
    if (isAdmin) return t('activitiesView.subtitles.admin');
    if (isTeacher) return t('activitiesView.subtitles.teacher');
    if (isStudent || isSocio) return t('activitiesView.subtitles.student');
    return t('activitiesView.subtitles.union');
  }, [isAdmin, isTeacher, isStudent, isSocio, t]);

  // Vista dedicada para el Monitor ("Mis talleres & Alumnos")
  if (isTeacher) {
    return (
      <TeacherWorkshopsSection
        onOpenAddActivity={(act) => onOpenAddActivity(act)}
        onOpenAddStudent={onOpenAddStudent}
        onOpenEnrollStudent={onOpenEnrollStudent}
        onOpenClassControl={onOpenClassControl}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Cabecera */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-xs">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white tabular-nums">
            {t('activitiesView.title', { count: visibleActivities.length })}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {headerSubtitle}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full sm:w-auto">
          {isUnion && (
            <div className="grid grid-cols-3 sm:inline-flex items-center rounded-xl bg-slate-100 dark:bg-slate-800 p-1 text-xs font-semibold w-full sm:w-auto">
              {[
                { id: 'all', label: t('activitiesView.unionFilters.all') },
                { id: 'assigned', label: t('activitiesView.unionFilters.assigned') },
                { id: 'request', label: t('activitiesView.unionFilters.request') }
              ].map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setUnionFilter(opt.id as 'all' | 'assigned' | 'request')}
                  className={`min-h-[40px] md:min-h-[32px] rounded-lg px-2.5 py-1 transition whitespace-nowrap truncate ${
                    unionFilter === opt.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs font-bold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          {isAdmin && (
            <button
              onClick={() => onOpenAddActivity()}
              className="w-full sm:w-auto min-h-[44px] md:min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 transition shadow-xs whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              <span>{t('activitiesView.createActivityButton')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Confirmación / Error */}
      {feedbackMsg && (
        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-50/80 dark:bg-emerald-950/30 p-3.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          <span>{feedbackMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-50/80 dark:bg-rose-950/30 p-3.5 text-xs font-semibold text-rose-800 dark:text-rose-200 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Estado vacío */}
      {visibleActivities.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center text-xs text-slate-500 dark:text-slate-400">
          {isTeacher
            ? t('activitiesView.emptyTeacher')
            : t('activitiesView.emptyDefault')}
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,440px),1fr))] items-start gap-5">
          {visibleActivities.map(act => {
            const teacher = teachers.find(item => item.id === act.teacherId);
            const isAssignedToMe = act.teacherId === currentTeacher?.id;
            const myEnrollment = currentStudent?.activities.find(a => a.activityId === act.id);
            const myPendingEnrollment = (currentStudent?.pendingEnrollments || []).find(
              a => a.activityId === act.id
            );
            const derivedButtonStatus: EnrollmentButtonStatus = myEnrollment
              ? myEnrollment.status === 'pending_unenroll' ||
                myEnrollment.status === 'pending_withdrawal'
                ? 'pending_withdrawal'
                : 'approved'
              : myPendingEnrollment || legacyRequestedIds.includes(act.id)
              ? 'pending_enrollment'
              : null;
            const enrollmentButtonStatus: EnrollmentButtonStatus =
              act.id in statusOverrideByActivity
                ? statusOverrideByActivity[act.id]
                : derivedButtonStatus;
            const isButtonLoading = Boolean(loadingByActivity[act.id]);

            const enrolledStudents = students.filter(s =>
              s.activities.some(a => a.activityId === act.id)
            );
            const pendingRequestsForActivity = students.filter(s =>
              (s.pendingEnrollments || []).some(p => p.activityId === act.id)
            );
            const pendingDropsForActivity = students.filter(s =>
              s.activities.some(
                a =>
                  a.activityId === act.id &&
                  (a.status === 'pending_unenroll' || a.status === 'pending_withdrawal')
              )
            );

            // Recaudación mensual visible solo para administración
            const activityRevenue = sumPaymentAmounts(
              periodPayments.filter(
                p => p.activityId === act.id && isSettledOrPartialIncomeStatus(p.status)
              )
            );

            const showRosterAndManagement = isAdmin || ((isTeacher || isUnion) && isAssignedToMe);
            const showRequestAction = isStudent || isSocio || (isUnion && !isAssignedToMe);
            const buttonLabels: EnrollmentButtonLabels = {
              requestEnrollment: t('activitiesView.requestEnrollment'),
              pendingEnrollment: t('activitiesView.requestPending'),
              requestWithdrawal: t('activitiesView.selfUnenrollButton'),
              pendingWithdrawal: t('activitiesView.withdrawalPending'),
              pendingEnrollmentTitle: t('activitiesView.cancelRequestButton'),
              requestWithdrawalTitle: t('activitiesView.selfUnenrollTooltip', {
                activity: act.name
              }),
              pendingWithdrawalTitle: t('activitiesView.cancelDropTooltip')
            };

            const isPendingRequestsOpen = Boolean(expandedPendingByActivity[act.id]);
            const isDropsOpen = Boolean(expandedDropsByActivity[act.id]);
            const isStudentsOpen = Boolean(expandedStudentsByActivity[act.id]);

            return (
              <div
                key={act.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-xs flex flex-col"
              >
                <div>
                  {/* Encabezado limpio: Título interactivo + acciones Admin/Monitor en una sola fila superior */}
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="min-w-0 flex-1 pt-0.5">
                      <button
                        type="button"
                        onClick={() => setSelectedActivityForModal(act)}
                        title={t('studentPortal.activityDataAria', { name: act.name })}
                        aria-label={t('studentPortal.activityDataAria', { name: act.name })}
                        className="inline-flex items-start min-w-0 max-w-full text-left text-base font-bold text-slate-900 dark:text-white leading-tight break-words hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline decoration-indigo-400/60 underline-offset-2 transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 rounded-sm"
                      >
                        {act.name}
                      </button>
                    </h3>

                    {(isAdmin || ((isTeacher || isUnion) && isAssignedToMe)) && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onOpenAddActivity(act)}
                          title={t('activitiesView.editTooltip')}
                          className="inline-flex h-10 w-10 md:h-8 md:w-8 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                        >
                          <Edit2 className="h-4 w-4" />
                        </button>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => setPendingActivityDelete(act)}
                            title={t('activitiesView.deleteTooltip')}
                            className="inline-flex h-10 w-10 md:h-8 md:w-8 items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-slate-800 transition"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Metadatos unificados en texto limpio sin cajas ni pila de etiquetas */}
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <span className="text-emerald-700 dark:text-emerald-300 font-bold uppercase tracking-wider text-[10px]">
                      {act.category}
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                    <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300">
                      <MapPin className="h-3 w-3 text-slate-400 shrink-0" />
                      <span>{act.room || t('studentPortal.noRoom')}</span>
                    </span>
                    {showRequestAction && enrollmentButtonStatus === 'approved' && (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-bold">
                          <CheckCircle2 className="h-3 w-3 shrink-0" />
                          <span>{t('activitiesView.alreadyEnrolled')}</span>
                        </span>
                      </>
                    )}
                    {(isTeacher || isUnion) && isAssignedToMe && (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                        <span className="inline-flex items-center gap-1 text-indigo-700 dark:text-indigo-300 font-bold">
                          <GraduationCap className="h-3 w-3 shrink-0" />
                          <span>{t('activitiesView.assignedBadge')}</span>
                        </span>
                      </>
                    )}
                    {showRosterAndManagement && pendingRequestsForActivity.length > 0 && (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                        <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300 font-bold tabular-nums">
                          <Clock className="h-3 w-3 shrink-0" />
                          <span>
                            {pendingRequestsForActivity.length === 1
                              ? t('activitiesView.requestSingular', { count: pendingRequestsForActivity.length })
                              : t('activitiesView.requestPlural', { count: pendingRequestsForActivity.length })}
                          </span>
                        </span>
                      </>
                    )}
                  </div>

                  {/* Horarios */}
                  <div className="mt-2 flex items-start gap-1.5 min-w-0 text-xs text-slate-600 dark:text-slate-300">
                    <Clock className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    {act.schedule.length === 0 ? (
                      <span className="text-slate-400 dark:text-slate-500">
                        {t('studentPortal.noSchedule')}
                      </span>
                    ) : isAdmin || ((isTeacher || isUnion) && isAssignedToMe) ? (
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        {act.schedule.map((sch, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() =>
                              setQuickSessionTarget({ activity: act, scheduleLabel: sch })
                            }
                            title={t('quickSessionModal.scheduleChipTooltip')}
                            className="inline-flex items-center gap-1 min-h-[34px] md:min-h-0 rounded-md bg-slate-100 dark:bg-slate-800/80 px-2 py-1 md:py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-indigo-100 hover:text-indigo-700 dark:hover:bg-indigo-950/60 dark:hover:text-indigo-300 border border-transparent hover:border-indigo-300 dark:hover:border-indigo-700 transition cursor-pointer tabular-nums"
                          >
                            {sch}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <span className="text-[11px] sm:text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums break-words">
                        {act.schedule.join(' · ')}
                      </span>
                    )}
                  </div>
                </div>

                {/* Pie de acción según rol */}
                {showRequestAction ? (
                  <div className="mt-3.5 border-t border-slate-100 dark:border-slate-800/80 pt-3 flex items-center justify-end gap-1.5">
                    <div className="flex-1 min-w-0">
                      <EnrollmentButton
                        status={enrollmentButtonStatus}
                        isLoading={isButtonLoading}
                        onClick={() =>
                          handleEnrollmentButtonAction(act, enrollmentButtonStatus)
                        }
                        fullWidth
                        labels={buttonLabels}
                      />
                    </div>
                    {enrollmentButtonStatus === 'pending_enrollment' && teacher?.phone && (
                      <a
                        href={
                          buildWhatsappHref(
                            teacher.phone,
                            t('activitiesView.whatsappMessage', {
                              teacher: teacher.name,
                              activity: act.name
                            })
                          ) || undefined
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        title={t('activitiesView.whatsappTooltip')}
                        className="min-h-[44px] md:min-h-[38px] min-w-[44px] inline-flex items-center justify-center gap-1 rounded-xl border border-emerald-500/30 bg-emerald-50 dark:bg-emerald-950/30 p-2.5 sm:px-3 sm:py-2 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 transition whitespace-nowrap shrink-0"
                      >
                        <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                        <span className="hidden sm:inline">{t('activitiesView.whatsapp')}</span>
                      </a>
                    )}
                  </div>
                ) : (
                  isAdmin && (
                    <div className="mt-3.5 border-t border-slate-100 dark:border-slate-800/80 pt-3 flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-400 text-[11px]">{t('activitiesView.collectedThisMonth')}</span>
                      <span className="font-black tabular-nums text-emerald-600 dark:text-emerald-400">
                        {activityRevenue.toFixed(2)} €
                      </span>
                    </div>
                  )
                )}

                {/* Pie de tarjeta según rol (secciones colapsadas por defecto para altura uniforme) */}
                {showRosterAndManagement && (
                  <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800/80 space-y-2">
                    {/* Solicitudes pendientes de confirmación (colapsadas por defecto) */}
                    <div
                      className={`@container rounded-xl border overflow-hidden transition-colors ${
                        pendingRequestsForActivity.length > 0
                          ? 'border-amber-500/35 bg-amber-50/50 dark:bg-amber-950/20'
                          : 'border-slate-200/80 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-800/50'
                      }`}
                    >
                      <button
                        type="button"
                        disabled={pendingRequestsForActivity.length === 0}
                        onClick={() =>
                          setExpandedPendingByActivity(prev => ({
                            ...prev,
                            [act.id]: !prev[act.id]
                          }))
                        }
                        aria-expanded={pendingRequestsForActivity.length > 0 ? isPendingRequestsOpen : undefined}
                        className={`w-full min-h-[44px] md:min-h-[38px] flex items-center justify-between gap-2 px-3 py-2 text-xs font-bold transition touch-manipulation ${
                          pendingRequestsForActivity.length > 0
                            ? 'text-amber-800 dark:text-amber-300 hover:bg-amber-100/60 dark:hover:bg-amber-950/35 cursor-pointer'
                            : 'text-slate-500 dark:text-slate-400 cursor-default'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 min-w-0 text-left tabular-nums">
                          <Clock
                            className={`h-3.5 w-3.5 shrink-0 ${
                              pendingRequestsForActivity.length > 0
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-400 dark:text-slate-500'
                            }`}
                          />
                          <span className="truncate">
                            {t('activitiesView.pendingRequestsTitle', {
                              count: pendingRequestsForActivity.length
                            })}
                          </span>
                        </span>
                        {pendingRequestsForActivity.length > 0 && (
                          <ChevronDown
                            className={`h-4 w-4 text-amber-600/80 dark:text-amber-400 transition-transform duration-200 shrink-0 ${
                              isPendingRequestsOpen ? 'rotate-180' : ''
                            }`}
                          />
                        )}
                      </button>

                      {isPendingRequestsOpen && pendingRequestsForActivity.length > 0 && (
                        <div className="border-t border-amber-500/20 divide-y divide-amber-500/20 max-h-64 overflow-y-auto">
                          {pendingRequestsForActivity.map(st => {
                            const confirmKey = `confirm:${st.id}:${act.id}`;
                            const rejectKey = `reject:${st.id}:${act.id}`;
                            const isBusy = busyActivityKey === confirmKey || busyActivityKey === rejectKey;
                            return (
                              <div
                                key={st.id}
                                className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                              >
                                <div className="min-w-0 flex-1">
                                  <StudentNameButton
                                    name={st.name}
                                    phone={st.phone}
                                    email={st.email}
                                    subtitle={act.name}
                                    canViewContact={isAdmin || ((isTeacher || isUnion) && isAssignedToMe)}
                                    className="font-bold text-slate-900 dark:text-white break-words text-left block"
                                  />
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleConfirmPendingEnrollment(st.id, st.name, act)}
                                    title={t('activitiesView.confirmTooltip')}
                                    aria-label={t('activitiesView.confirmTooltip')}
                                    className="inline-flex h-10 min-w-[40px] w-10 @[400px]:w-auto md:h-auto md:min-w-0 items-center justify-center @[400px]:gap-1 rounded-lg bg-emerald-600 @[400px]:px-2.5 md:px-2 @[400px]:py-1 text-[11px] font-bold text-white hover:bg-emerald-700 transition disabled:opacity-50 whitespace-nowrap"
                                  >
                                    {busyActivityKey === confirmKey ? (
                                      <Loader2 className="h-3.5 w-3.5 @[400px]:h-3 @[400px]:w-3 animate-spin" />
                                    ) : (
                                      <Check className="h-3.5 w-3.5 @[400px]:h-3 @[400px]:w-3" />
                                    )}
                                    <span className="hidden @[400px]:inline">{t('activitiesView.confirmButton')}</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleRejectPendingEnrollment(st.id, st.name, act)}
                                    title={t('activitiesView.rejectTooltip')}
                                    aria-label={t('activitiesView.rejectAria', { name: st.name })}
                                    className="inline-flex h-10 w-10 md:h-7 md:w-7 items-center justify-center rounded-lg border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition disabled:opacity-50"
                                  >
                                    {busyActivityKey === rejectKey ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                      <X className="h-3.5 w-3.5" />
                                    )}
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Solicitudes de baja pendientes de revisión (colapsadas por defecto) */}
                    {pendingDropsForActivity.length > 0 && (
                      <div className="@container rounded-xl border border-rose-500/35 bg-rose-50/40 dark:bg-rose-950/20 overflow-hidden">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedDropsByActivity(prev => ({
                              ...prev,
                              [act.id]: !prev[act.id]
                            }))
                          }
                          aria-expanded={isDropsOpen}
                          className="w-full min-h-[44px] md:min-h-[38px] flex items-center justify-between gap-2 px-3 py-2 text-xs font-bold text-rose-800 dark:text-rose-300 hover:bg-rose-100/50 dark:hover:bg-rose-950/35 transition touch-manipulation cursor-pointer"
                        >
                          <span className="flex items-center gap-1.5 min-w-0 text-left tabular-nums">
                            <AlertTriangle className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                            <span className="truncate">
                              {t('activitiesView.pendingDropsTitle', {
                                count: pendingDropsForActivity.length
                              })}
                            </span>
                          </span>
                          <ChevronDown
                            className={`h-4 w-4 text-rose-500 transition-transform duration-200 shrink-0 ${
                              isDropsOpen ? 'rotate-180' : ''
                            }`}
                          />
                        </button>
                        {isDropsOpen && (
                          <div className="border-t border-rose-500/20 divide-y divide-rose-500/20 max-h-64 overflow-y-auto">
                            {pendingDropsForActivity.map(st => {
                              const dropEnr = st.activities.find(a => a.activityId === act.id);
                              const rejectDropKey = `rejectDrop:${st.id}:${act.id}`;
                              const isBusy = busyActivityKey === rejectDropKey || isModeratingDrop;
                              const unpaidCount = getStudentUnpaidPayments(
                                payments,
                                st.id,
                                act.id
                              ).length;
                              return (
                                <div
                                  key={st.id}
                                  className="flex flex-wrap @[460px]:flex-nowrap items-center justify-between gap-2 px-3 py-2 text-xs"
                                >
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <StudentNameButton
                                      name={st.name}
                                      phone={st.phone}
                                      email={st.email}
                                      subtitle={act.name}
                                      canViewContact={isAdmin || ((isTeacher || isUnion) && isAssignedToMe)}
                                      className="font-bold text-slate-900 dark:text-white break-words text-left block"
                                    />
                                    {(unpaidCount > 0 || dropEnr?.dropReason) && (
                                      <p className="text-[11px] text-slate-500 dark:text-slate-400 break-words tabular-nums">
                                        {unpaidCount > 0 && (
                                          <span className="font-bold text-amber-700 dark:text-amber-300">
                                            ! {unpaidCount}
                                          </span>
                                        )}
                                        {unpaidCount > 0 && dropEnr?.dropReason && (
                                          <span aria-hidden="true"> · </span>
                                        )}
                                        {dropEnr?.dropReason && <span>{dropEnr.dropReason}</span>}
                                      </p>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        openDropModerationModal({
                                          studentId: st.id,
                                          studentName: st.name,
                                          activityId: act.id,
                                          activityName: act.name,
                                          dropRequestedAt: dropEnr?.dropRequestedAt,
                                          dropReason: dropEnr?.dropReason
                                        })
                                      }
                                      className="inline-flex min-h-[40px] md:min-h-0 items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 md:px-2.5 md:py-1 text-[11px] font-bold text-white hover:bg-amber-700 transition disabled:opacity-50 whitespace-nowrap"
                                    >
                                      <AlertTriangle className="h-3 w-3" />
                                      <span>{t('activitiesView.reviewDropButton')}</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleRejectDrop(st.id, st.name, act.id, act.name)}
                                      className="inline-flex min-h-[40px] md:min-h-0 items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 md:px-2 md:py-1 text-[11px] font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-50 whitespace-nowrap"
                                    >
                                      {busyActivityKey === rejectDropKey ? (
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                      ) : (
                                        <X className="h-3 w-3" />
                                      )}
                                      <span>{t('activitiesView.rejectDropButton')}</span>
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Alumnos inscritos (colapsados por defecto) */}
                    <div className="@container rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-800/50 overflow-hidden">
                      <div className="flex items-center justify-between gap-2 px-3 py-1 min-h-[44px] md:min-h-[38px]">
                        <button
                          type="button"
                          disabled={enrolledStudents.length === 0}
                          onClick={() =>
                            setExpandedStudentsByActivity(prev => ({
                              ...prev,
                              [act.id]: !prev[act.id]
                            }))
                          }
                          aria-expanded={enrolledStudents.length > 0 ? isStudentsOpen : undefined}
                          className={`flex-1 min-w-0 min-h-[36px] md:min-h-[30px] flex items-center gap-1.5 text-left text-xs font-bold tabular-nums transition touch-manipulation ${
                            enrolledStudents.length > 0
                              ? 'text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white cursor-pointer'
                              : 'text-slate-500 dark:text-slate-400 cursor-default'
                          }`}
                        >
                          <Users
                            className={`h-3.5 w-3.5 shrink-0 ${
                              enrolledStudents.length > 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-400 dark:text-slate-500'
                            }`}
                          />
                          <span className="truncate">
                            {t('activitiesView.enrolledCount', { count: enrolledStudents.length })}
                          </span>
                          {enrolledStudents.length > 0 && (
                            <ChevronDown
                              className={`h-4 w-4 text-slate-400 transition-transform duration-200 shrink-0 ml-auto ${
                                isStudentsOpen ? 'rotate-180' : ''
                              }`}
                            />
                          )}
                        </button>
                        {(isAdmin || ((isTeacher || isUnion) && isAssignedToMe)) && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenEnrollStudent
                                ? onOpenEnrollStudent(act.id)
                                : onOpenAddStudent()
                            }
                            className="min-h-[36px] md:min-h-[28px] inline-flex items-center text-[11px] font-bold text-emerald-600 dark:text-emerald-400 hover:underline pl-2.5 pr-0.5 border-l border-slate-200/80 dark:border-slate-700/80 shrink-0 touch-manipulation cursor-pointer whitespace-nowrap"
                          >
                            {t('activitiesView.enrollShortButton')}
                          </button>
                        )}
                      </div>

                      {isStudentsOpen && enrolledStudents.length > 0 && (
                        <div className="border-t border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900">
                          <div className="hidden @[520px]:grid @[520px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_52px] items-center gap-3 px-3 py-1.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200/80 dark:border-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                            <span>{t('common.columns.student')}</span>
                            <span>{t('common.columns.status')}</span>
                            <span className="text-right">{t('common.columns.action')}</span>
                          </div>
                          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
                            {enrolledStudents.map(st => {
                              const isPending =
                                st.status === 'pending_validation' || st.validationStatus === 'pending';
                              const enrItem = st.activities.find(a => a.activityId === act.id);
                              const isDropPending =
                                enrItem?.status === 'pending_unenroll' ||
                                enrItem?.status === 'pending_withdrawal';
                              return (
                                <div
                                  key={st.id}
                                  className="px-3 py-2 grid grid-cols-[minmax(0,1fr)_auto] @[520px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_52px] items-center gap-2 @[520px]:gap-3 text-xs hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition"
                                >
                                  <div className="min-w-0">
                                    <StudentNameButton
                                      name={st.name}
                                      phone={st.phone}
                                      email={st.email}
                                      subtitle={act.name}
                                      canViewContact={isAdmin || ((isTeacher || isUnion) && isAssignedToMe)}
                                      className="font-semibold text-slate-800 dark:text-slate-200 break-words text-left"
                                    />
                                    {(isPending || isDropPending) && (
                                      <p className="text-[11px] font-bold mt-0.5 @[520px]:hidden">
                                        {isPending ? (
                                          <span className="text-amber-700 dark:text-amber-300">
                                            {t('activitiesView.pendingDotBadge')}
                                          </span>
                                        ) : (
                                          <span className="text-rose-700 dark:text-rose-300">
                                            {t('activitiesView.dropPendingTag')}
                                          </span>
                                        )}
                                      </p>
                                    )}
                                  </div>

                                  <div className="hidden @[520px]:flex items-center gap-1.5 min-w-0">
                                    {isPending ? (
                                      <span className="text-[11px] font-bold text-amber-700 dark:text-amber-300">
                                        {t('activitiesView.pendingDotBadge')}
                                      </span>
                                    ) : isDropPending ? (
                                      <span className="text-[11px] font-bold text-rose-700 dark:text-rose-300">
                                        {t('activitiesView.dropPendingTag')}
                                      </span>
                                    ) : (
                                      <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                                        {t('adminUsers.studentStatus.active')}
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex items-center justify-end gap-1.5 shrink-0">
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
                                      title={t('activitiesView.removeStudentTooltip', { name: st.name, activity: act.name })}
                                      className="inline-flex h-10 w-10 md:h-8 md:w-8 items-center justify-center rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/60 dark:bg-rose-950/20 text-rose-500 dark:text-rose-400 hover:text-rose-600 hover:bg-rose-100 dark:hover:bg-rose-950/50 transition"
                                    >
                                      <UserMinus className="h-3.5 w-3.5" />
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
                )}

              </div>
            );
          })}
        </div>
      )}

      {pendingRemoval && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl shrink-0 bg-rose-500/10 text-rose-600 dark:text-rose-400">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  {t('activitiesView.removalModal.title')}
                </h4>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t('activitiesView.removalModal.bodyBefore')} <strong>{pendingRemoval.studentName}</strong>{' '}
                  {t('activitiesView.removalModal.bodyMiddle')}{' '}
                  <strong>{pendingRemoval.activityName}</strong>
                  {t('activitiesView.removalModal.bodyAfter')}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isRemoving}
                onClick={() => setPendingRemoval(null)}
                className="min-h-[44px] md:min-h-0 rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                {t('activitiesView.removalModal.cancel')}
              </button>
              <button
                type="button"
                disabled={isRemoving}
                onClick={handleConfirmUnenroll}
                className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white transition disabled:opacity-60 bg-rose-600 hover:bg-rose-700"
              >
                {isRemoving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>
                  {isRemoving
                    ? t('activitiesView.removalModal.removing')
                    : t('activitiesView.removalModal.confirm')}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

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

      {pendingActivityDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 shrink-0">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  {t('activitiesView.deleteModal.title')}
                </h4>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t('activitiesView.deleteModal.bodyBefore')}{' '}
                  <strong>{pendingActivityDelete.name}</strong>{t('activitiesView.deleteModal.bodyAfter')}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isDeletingActivity}
                onClick={() => setPendingActivityDelete(null)}
                className="min-h-[44px] md:min-h-0 rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-50"
              >
                {t('activitiesView.deleteModal.cancel')}
              </button>
              <button
                type="button"
                disabled={isDeletingActivity}
                onClick={async () => {
                  const idToDelete = pendingActivityDelete.id;
                  setIsDeletingActivity(true);
                  setErrorMsg(null);
                  try {
                    const res = await deleteActivity(idToDelete);
                    setPendingActivityDelete(null);
                    if (!res.success) {
                      setErrorMsg(res.error || t('activitiesView.deleteErrorFallback'));
                    }
                  } finally {
                    setIsDeletingActivity(false);
                  }
                }}
                className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 transition disabled:opacity-60"
              >
                {isDeletingActivity && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{t('activitiesView.deleteModal.confirm')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
      <ActivityDetailModal
        activity={selectedActivityForModal}
        onClose={() => setSelectedActivityForModal(null)}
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

