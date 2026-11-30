import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { useAcademyData } from '../context/AcademyDataContext';
import { useFinance } from '../context/FinanceContext';
import { useModeration } from '../context/ModerationContext';
import { isPendingDebtStatus, isUnpaidPaymentStatus } from '../lib/billing';
import { createTranslator } from '../lib/i18n';
import { getMadridDateIso } from '../lib/date';
import { parseOfficialBizumConfig } from '../lib/bizumConfig';
import { getPaymentMethodLabel } from '../lib/paymentMethods';
import {
  Clock,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  ChevronDown,
  ChevronUp,
  MapPin,
  Copy,
  Check,
  X,
  AlertTriangle,
  Loader2,
  CalendarX2,
  Calendar,
  Camera,
  Lock,
  ClipboardList,
  Filter,
  IdCard,
  MessageSquare,
  Send,
  Trash2,
  CreditCard,
  ArrowRight,
  Info
} from 'lucide-react';
import {
  Activity,
  PaymentMethod,
  PaymentPaidToType,
  PaymentRecord,
  StudentAbsence,
  StudentPaymentMessage,
  UserRole
} from '../types';
import { NewsCarouselSection } from './NewsCarouselSection';
import { ActivityDetailModal } from './ActivityDetailModal';
import { ClassParticipantsTrigger } from './ClassParticipantsTrigger';
import { formatSocioNumberPadded } from '../lib/memberNumber';
import {
  canStudentCancelAbsence,
  findSessionForActivityDate,
  formatIsoDateLocal,
  getActivitySessionDates,
  isClassSessionClosed,
  isClassSessionClosedOrPast,
  parseIsoDateLocal,
  parseScheduleTimeRange,
  SessionDateOption
} from '../lib/absences';

interface StudentPortalViewProps {
  onNavigateToProfile?: () => void;
}

export const StudentPortalView: React.FC<StudentPortalViewProps> = ({
  onNavigateToProfile
}) => {
  const {
    profiles,
    currentStudentId,
    setCurrentStudentId,
    currentRole,
    currentUser,
    appConfigs,
    language
  } = useAuth();
  const { students, activities, teachers, sessions, studentAbsences } = useAcademyData();
  const { payments, selectedPeriod } = useFinance();
  const {
    cancelActivityEnrollmentRequest,
    reportStudentAbsence,
    cancelStudentAbsence,
    studentPaymentMessages,
    sendStudentPaymentMessage,
    cancelStudentPaymentMessage
  } = useModeration();
  const t = createTranslator(language);
  const officialBizum = useMemo(() => parseOfficialBizumConfig(appConfigs), [appConfigs]);

  // Estado de los acordeones: Tus Actividades abierto por defecto; Mis Cuotas se autoabre si hay deuda pendiente
  const [isActivitiesOpen, setIsActivitiesOpen] = useState(true);
  const [isCuotasOpen, setIsCuotasOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const cuotasSectionRef = useRef<HTMLDivElement | null>(null);
  const [historyActivityFilter, setHistoryActivityFilter] = useState<string>('all');
  const [historyTypeFilter, setHistoryTypeFilter] = useState<'all' | 'attendance' | 'absence' | 'pending'>('all');
  const [cancellingActivityId, setCancellingActivityId] = useState<string | null>(null);
  const [absenceActivity, setAbsenceActivity] = useState<Activity | null>(null);
  const [absenceDate, setAbsenceDate] = useState<string>(() => getMadridDateIso());
  const [absenceReason, setAbsenceReason] = useState('');
  const [isReportingAbsence, setIsReportingAbsence] = useState(false);
  const [cancellingAbsenceId, setCancellingAbsenceId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Modal / Detalle de "Datos actividad"
  const [selectedActivityForModal, setSelectedActivityForModal] = useState<Activity | null>(null);
  const [copiedBizum, setCopiedBizum] = useState(false);

  const handleJumpToCuotas = () => {
    setIsCuotasOpen(true);
    requestAnimationFrame(() => {
      cuotasSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const handleOpenPaymentFromActivity = (activityId: string) => {
    const unpaid =
      myPeriodPayments.find(p => p.activityId === activityId && isUnpaidPaymentStatus(p.status)) ||
      myAllPayments.find(p => p.activityId === activityId && isUnpaidPaymentStatus(p.status));
    if (unpaid) {
      openPaymentMessageModal(unpaid);
    } else {
      handleJumpToCuotas();
    }
  };

  // Mensajes al profesor sobre cuotas
  const [paymentMessageTarget, setPaymentMessageTarget] = useState<{
    payment: PaymentRecord;
    teacherId?: string;
    teacherName?: string;
  } | null>(null);
  const [msgReportedPaid, setMsgReportedPaid] = useState(true);
  const [msgPaidToType, setMsgPaidToType] = useState<PaymentPaidToType>('teacher');
  const [msgPaidToCustomName, setMsgPaidToCustomName] = useState('');
  const [msgPaymentMethod, setMsgPaymentMethod] = useState<PaymentMethod>('cash');
  const [msgBody, setMsgBody] = useState('');
  const [isSendingPaymentMsg, setIsSendingPaymentMsg] = useState(false);
  const [cancellingPaymentMsgId, setCancellingPaymentMsgId] = useState<string | null>(null);
  const [paymentMessageModalError, setPaymentMessageModalError] = useState<string | null>(null);
  const [cuotasFeedback, setCuotasFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const currentStudent =
    (currentRole !== UserRole.Admin && currentUser
      ? students.find(
          s =>
            (currentUser.studentId && s.id === currentUser.studentId) ||
            s.profileId === currentUser.id ||
            (currentUser.email &&
              s.email.trim().toLowerCase() === currentUser.email.trim().toLowerCase())
        )
      : undefined) ||
    (currentRole === UserRole.Admin
      ? students.find(s => s.id === currentStudentId)
      : undefined);

  const matchedStudentProfile = currentStudent
    ? profiles.find(
        p =>
          (currentStudent.profileId && p.id === currentStudent.profileId) ||
          (currentStudent.email &&
            p.email.trim().toLowerCase() === currentStudent.email.trim().toLowerCase())
      )
    : undefined;
  const matchedTeacherForStudent = currentStudent?.email
    ? teachers.find(
        tc => tc.email.trim().toLowerCase() === currentStudent.email.trim().toLowerCase()
      )
    : undefined;
  const isOwnStudentView =
    currentRole !== UserRole.Admin ||
    (Boolean(currentUser?.id) && matchedStudentProfile?.id === currentUser?.id);
  const studentAvatar =
    (isOwnStudentView ? currentUser?.photoURL : undefined) ||
    matchedStudentProfile?.photoURL ||
    matchedTeacherForStudent?.avatarUrl ||
    matchedTeacherForStudent?.avatar ||
    '';
  const formattedMemberNumber = formatSocioNumberPadded(
    currentStudent?.memberNumber ||
      matchedStudentProfile?.memberNumber ||
      matchedTeacherForStudent?.memberNumber ||
      (isOwnStudentView ? currentUser?.memberNumber : undefined)
  );

  // Actividades en las que está matriculado este alumno
  const enrolledActivities = activities.filter(act =>
    currentStudent?.activities.some(enroll => enroll.activityId === act.id)
  );

  // Solicitudes de inscripción pendientes enviadas por este alumno
  const pendingRequestedActivities = (currentStudent?.pendingEnrollments || [])
    .map(enr => ({
      enrollment: enr,
      activity: activities.find(a => a.id === enr.activityId)
    }))
    .filter(item => Boolean(item.activity));

  // Pagos del alumno en todos los períodos y en el período actual
  const myAllPayments = payments.filter(p => p.studentId === currentStudent?.id);
  const myPeriodPayments = myAllPayments.filter(p => p.periodMonth === selectedPeriod);
  const globalPendingCount = myAllPayments.filter(p => isPendingDebtStatus(p.status)).length;
  const globalPartialCount = myAllPayments.filter(p => p.status === 'partial').length;

  const pendingCount = globalPendingCount;
  const partialCount = globalPartialCount;
  const autoOpenedCuotasStudentRef = useRef<string | null>(null);
  useEffect(() => {
    if (!currentStudent?.id) return;
    if (autoOpenedCuotasStudentRef.current === currentStudent.id) return;
    if (pendingCount > 0 || partialCount > 0) {
      autoOpenedCuotasStudentRef.current = currentStudent.id;
      setIsCuotasOpen(true);
    }
  }, [currentStudent?.id, pendingCount, partialCount]);

  const otherPeriodUnsettled = myAllPayments.filter(
    p => p.periodMonth !== selectedPeriod && isUnpaidPaymentStatus(p.status)
  );

  // Historial completo de recibos liquidados
  const myAllPaidPayments = myAllPayments.filter(p => p.status === 'paid');

  // Mensajes de cuotas del alumno actual
  const myPaymentMessages = useMemo(
    () =>
      currentStudent
        ? studentPaymentMessages.filter(m => m.studentId === currentStudent.id)
        : [],
    [studentPaymentMessages, currentStudent?.id]
  );
  const pendingPaymentMessagesCount = myPaymentMessages.filter(m => m.status === 'pending').length;
  const evaluatedPaymentMessagesCount = myPaymentMessages.filter(m => m.status !== 'pending').length;
  const messagesByPaymentId = useMemo(() => {
    const map = new Map<string, StudentPaymentMessage[]>();
    for (const m of myPaymentMessages) {
      const arr = map.get(m.paymentId) || [];
      arr.push(m);
      map.set(m.paymentId, arr);
    }
    return map;
  }, [myPaymentMessages]);

  // Ausencias y solicitudes comunicadas por este alumno (no canceladas)
  const todayStr = getMadridDateIso();
  const myUpcomingAbsences = (studentAbsences || [])
    .filter(
      abs =>
        abs.studentId === currentStudent?.id &&
        abs.status !== 'cancelled'
    )
    .sort((a, b) => b.sessionDate.localeCompare(a.sessionDate));

  const myActiveAbsencesCount = myUpcomingAbsences.filter(abs => {
    if (abs.status !== 'reported' && abs.status !== 'pending') return false;
    const absDate = abs.sessionDate?.slice(0, 10) || '';
    const attendedInSession = sessions.some(
      ses =>
        ses.activityId === abs.activityId &&
        ses.date?.slice(0, 10) === absDate &&
        ses.attendanceRecords?.some(
          r =>
            r.studentId === currentStudent?.id &&
            (r.attendance === 'present' || r.attendance === 'partial')
        )
    );
    return !attendedInSession;
  }).length;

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
    [language]
  );

  const tomorrowStr = useMemo(() => {
    const parsed = parseIsoDateLocal(todayStr);
    if (!parsed) return '';
    parsed.setDate(parsed.getDate() + 1);
    return formatIsoDateLocal(parsed);
  }, [todayStr]);

  const nextSessionExceptionsByActivityId = useMemo(() => {
    const map = new Map<
      string,
      {
        option: SessionDateOption;
        sortTime: string;
        substituteTeacherName?: string;
        roomOverride?: string;
        sessionNotice?: string;
        activeAbsence?: StudentAbsence;
      }
    >();
    if (!currentStudent || enrolledActivities.length === 0) return map;
    const now = new Date();

    for (const act of enrolledActivities) {
      const actSessions = sessions.filter(s => s.activityId === act.id);
      const opts = getActivitySessionDates({
        activity: act,
        startDateCandidates: [act.startDate, act.createdAt],
        recordedSessions: actSessions,
        dayNamesShort,
        todayStr,
        pastDays: 0,
        futureDays: 21
      });

      const nextOpt = opts.find(
        opt =>
          opt.dateStr >= todayStr &&
          !isClassSessionClosedOrPast({
            activity: act,
            sessionDate: opt.dateStr,
            sessions: actSessions,
            now
          })
      );
      if (!nextOpt) continue;

      const matchedSession = findSessionForActivityDate(actSessions, act.id, nextOpt.dateStr);
      const hasTeacherChange = Boolean(
        matchedSession?.teacherId &&
          act.teacherId &&
          matchedSession.teacherId !== act.teacherId
      );
      const substituteTeacherName = hasTeacherChange
        ? teachers.find(tc => tc.id === matchedSession?.teacherId)?.name || t('studentPortal.noTeacher')
        : undefined;
      const trimmedRoomOverride = matchedSession?.roomOverride?.trim() || '';
      const roomOverride =
        trimmedRoomOverride &&
        trimmedRoomOverride.toLowerCase() !== (act.room || '').trim().toLowerCase()
          ? trimmedRoomOverride
          : undefined;
      const sessionNotice = matchedSession?.sessionNotice?.trim() || undefined;

      const activeAbsence = studentAbsences.find(
        abs =>
          abs.studentId === currentStudent.id &&
          abs.activityId === act.id &&
          abs.sessionDate?.slice(0, 10) === nextOpt.dateStr &&
          abs.status !== 'cancelled' &&
          abs.status !== 'rejected'
      );
      const range = parseScheduleTimeRange(nextOpt.timeLine || '');

      map.set(act.id, {
        option: nextOpt,
        sortTime: range?.startTime || '23:59',
        substituteTeacherName,
        roomOverride,
        sessionNotice,
        activeAbsence
      });
    }

    return map;
  }, [
    currentStudent?.id,
    enrolledActivities,
    sessions,
    dayNamesShort,
    todayStr,
    teachers,
    studentAbsences,
    language
  ]);

  const nextUpcomingClass = useMemo(() => {
    if (!currentStudent || enrolledActivities.length === 0) return null;
    const candidates: Array<{
      activity: Activity;
      option: SessionDateOption;
      sortTime: string;
      substituteTeacherName?: string;
      roomOverride?: string;
      sessionNotice?: string;
      activeAbsence?: StudentAbsence;
    }> = [];

    for (const act of enrolledActivities) {
      const info = nextSessionExceptionsByActivityId.get(act.id);
      if (!info) continue;
      candidates.push({
        activity: act,
        option: info.option,
        sortTime: info.sortTime,
        substituteTeacherName: info.substituteTeacherName,
        roomOverride: info.roomOverride,
        sessionNotice: info.sessionNotice,
        activeAbsence: info.activeAbsence
      });
    }

    candidates.sort((a, b) => {
      const byDate = a.option.dateStr.localeCompare(b.option.dateStr);
      if (byDate !== 0) return byDate;
      return a.sortTime.localeCompare(b.sortTime);
    });

    return candidates[0] || null;
  }, [currentStudent?.id, enrolledActivities, nextSessionExceptionsByActivityId]);

  // Cursos/Talleres disponibles para filtrar en el Historial de Asistencias y Ausencias
  const historyFilterActivities = useMemo(() => {
    const ids = new Set<string>();
    enrolledActivities.forEach(a => ids.add(a.id));
    if (currentStudent) {
      sessions.forEach(ses => {
        if (ses.attendanceRecords?.some(r => r.studentId === currentStudent.id)) {
          ids.add(ses.activityId);
        }
      });
      studentAbsences.forEach(abs => {
        if (abs.studentId === currentStudent.id && abs.status !== 'cancelled') {
          ids.add(abs.activityId);
        }
      });
    }
    return activities
      .filter(a => ids.has(a.id))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [activities, enrolledActivities, sessions, studentAbsences, currentStudent?.id]);

  // Historial unificado de Asistencias y Ausencias del alumno actual
  type HistoryEntryStatus =
    | 'present'
    | 'partial'
    | 'absent'
    | 'absence_reported'
    | 'absence_pending'
    | 'absence_approved'
    | 'absence_rejected';

  interface HistoryEntry {
    key: string;
    activityId: string;
    activityName: string;
    date: string;
    status: HistoryEntryStatus;
    kind: 'attendance' | 'absence';
    topic?: string;
    reason?: string;
    isClosed: boolean;
    absenceRecord?: StudentAbsence;
  }

  const allStudentHistoryEntries = useMemo<HistoryEntry[]>(() => {
    if (!currentStudent) return [];

    const absenceByKey = new Map<string, StudentAbsence>();
    for (const abs of studentAbsences) {
      if (abs.studentId !== currentStudent.id || abs.status === 'cancelled') continue;
      const absDateStr = abs.sessionDate?.slice(0, 10) || '';
      absenceByKey.set(`${abs.activityId}::${absDateStr}`, abs);
    }

    const entriesMap = new Map<string, HistoryEntry>();

    // 1. Entradas desde sesiones registradas (asistencias y faltas)
    for (const ses of sessions) {
      const rec = ses.attendanceRecords?.find(r => r.studentId === currentStudent.id);
      if (!rec) continue;
      const dateStr = ses.date?.slice(0, 10) || '';
      const key = `${ses.activityId}::${dateStr}`;
      const act = activities.find(a => a.id === ses.activityId);
      const matchedAbs = absenceByKey.get(key);

      let entryStatus: HistoryEntryStatus;
      let kind: 'attendance' | 'absence';

      if (matchedAbs?.status === 'pending') {
        entryStatus = 'absence_pending';
        kind = 'absence';
      } else if (rec.attendance === 'present') {
        entryStatus = 'present';
        kind = 'attendance';
      } else if (rec.attendance === 'partial') {
        entryStatus = 'partial';
        kind = 'attendance';
      } else if (matchedAbs?.status === 'approved') {
        entryStatus = 'absence_approved';
        kind = 'absence';
      } else if (matchedAbs?.status === 'reported') {
        entryStatus = 'absence_reported';
        kind = 'absence';
      } else if (matchedAbs?.status === 'rejected') {
        entryStatus = 'absence_rejected';
        kind = 'absence';
      } else {
        entryStatus = 'absent';
        kind = 'absence';
      }

      entriesMap.set(key, {
        key,
        activityId: ses.activityId,
        activityName: act?.name || t('studentPortal.absenceUnknownWorkshop'),
        date: dateStr,
        status: entryStatus,
        kind,
        topic: ses.topic?.trim() || undefined,
        reason: matchedAbs?.reason,
        isClosed: Boolean(ses.isClosed),
        absenceRecord: matchedAbs
      });
    }

    // 2. Avisos/solicitudes de ausencia sin registro todavía en session_attendances
    for (const abs of studentAbsences) {
      if (abs.studentId !== currentStudent.id || abs.status === 'cancelled') continue;
      const dateStr = abs.sessionDate?.slice(0, 10) || '';
      const key = `${abs.activityId}::${dateStr}`;
      if (entriesMap.has(key)) continue;
      const act = activities.find(a => a.id === abs.activityId);
      const entryStatus: HistoryEntryStatus =
        abs.status === 'pending'
          ? 'absence_pending'
          : abs.status === 'approved'
          ? 'absence_approved'
          : abs.status === 'rejected'
          ? 'absence_rejected'
          : 'absence_reported';

      entriesMap.set(key, {
        key,
        activityId: abs.activityId,
        activityName: act?.name || t('studentPortal.absenceUnknownWorkshop'),
        date: dateStr,
        status: entryStatus,
        kind: 'absence',
        reason: abs.reason,
        isClosed: isClassSessionClosed(sessions, abs.activityId, dateStr),
        absenceRecord: abs
      });
    }

    return Array.from(entriesMap.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [currentStudent, sessions, studentAbsences, activities, language]);

  const historyByActivity = useMemo(() => {
    if (historyActivityFilter === 'all') return allStudentHistoryEntries;
    return allStudentHistoryEntries.filter(item => item.activityId === historyActivityFilter);
  }, [allStudentHistoryEntries, historyActivityFilter]);

  const filteredHistoryEntries = useMemo(() => {
    if (historyTypeFilter === 'all') return historyByActivity;
    if (historyTypeFilter === 'pending') {
      return historyByActivity.filter(
        item => item.status === 'absence_pending' || item.status === 'absence_reported'
      );
    }
    return historyByActivity.filter(item => item.kind === historyTypeFilter);
  }, [historyByActivity, historyTypeFilter]);

  const historySummaryStats = useMemo(() => {
    const attendancesCount = historyByActivity.filter(item => item.kind === 'attendance').length;
    const absencesCount = historyByActivity.filter(
      item => item.kind === 'absence' && item.status !== 'absence_pending' && item.status !== 'absence_rejected'
    ).length;
    const pendingCount = historyByActivity.filter(
      item => item.status === 'absence_pending' || item.status === 'absence_reported'
    ).length;
    const totalRecorded = attendancesCount + absencesCount;
    const rate = totalRecorded > 0 ? Math.round((attendancesCount / totalRecorded) * 100) : null;
    return {
      attendancesCount,
      absencesCount,
      pendingCount,
      rate
    };
  }, [historyByActivity]);

  const buildSessionsForActivity = (act: Activity): SessionDateOption[] => {
    const actRecordedSessions = sessions.filter(s => s.activityId === act.id);
    const enrollmentDates = students
      .flatMap(st => st.activities)
      .filter(enr => enr.activityId === act.id)
      .map(enr => enr.enrolledSince?.split('T')[0]);
    const sessionDates = actRecordedSessions.map(s => s.date?.split('T')[0]);
    return getActivitySessionDates({
      activity: act,
      startDateCandidates: [
        act.startDate,
        act.createdAt,
        ...sessionDates,
        ...enrollmentDates
      ],
      recordedSessions: actRecordedSessions,
      dayNamesShort,
      todayStr
    });
  };

  const absenceModalSessions = useMemo(() => {
    if (!absenceActivity) return [];
    return buildSessionsForActivity(absenceActivity);
  }, [absenceActivity, sessions, students, dayNamesShort, todayStr]);

  const isTargetAbsenceClosedOrPast = useMemo(() => {
    if (!absenceActivity || !absenceDate) return false;
    return isClassSessionClosedOrPast({
      activity: absenceActivity,
      sessionDate: absenceDate,
      sessions
    });
  }, [absenceActivity, absenceDate, sessions]);

  const selectedSessionBtnRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!absenceActivity) return;
    const raf = requestAnimationFrame(() => {
      selectedSessionBtnRef.current?.scrollIntoView({
        block: 'center',
        behavior: 'auto'
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [absenceActivity?.id]);

  const openReportAbsenceModal = (act: Activity, preferredDate?: string) => {
    const allSessions = buildSessionsForActivity(act);
    const nextUpcoming = allSessions.find(item => item.dateStr >= todayStr);
    const fallbackDate =
      preferredDate || nextUpcoming?.dateStr || allSessions[allSessions.length - 1]?.dateStr || todayStr;
    setAbsenceDate(fallbackDate);
    setAbsenceReason('');
    setAbsenceActivity(act);
  };

  const handleConfirmReportAbsence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentStudent || !absenceActivity || !absenceDate) return;
    setIsReportingAbsence(true);
    setActionFeedback(null);
    const targetAct = absenceActivity;
    const chosenDate = absenceDate;
    const sendAsRequest = isClassSessionClosedOrPast({
      activity: targetAct,
      sessionDate: chosenDate,
      sessions
    });
    try {
      const res = await reportStudentAbsence({
        studentId: currentStudent.id,
        activityId: targetAct.id,
        sessionDate: chosenDate,
        reason: absenceReason.trim() || undefined,
        asRequest: sendAsRequest
      });
      setAbsenceActivity(null);
      setAbsenceReason('');
      if (res.success) {
        const isPendingRequest = res.status === 'pending' || sendAsRequest;
        setActionFeedback({
          type: 'success',
          message: isPendingRequest
            ? t('studentPortal.absenceRequestSubmittedSuccess', {
                activity: targetAct.name,
                date: chosenDate
              })
            : t('studentPortal.absenceReportedSuccess', {
                activity: targetAct.name,
                date: chosenDate
              })
        });
        setTimeout(() => setActionFeedback(null), 5500);
      } else {
        setActionFeedback({
          type: 'error',
          message: res.error || t('studentPortal.absenceReportError')
        });
      }
    } finally {
      setIsReportingAbsence(false);
    }
  };

  const handleCancelAbsenceNotice = async (absenceId: string, actName: string) => {
    setCancellingAbsenceId(absenceId);
    setActionFeedback(null);
    try {
      const res = await cancelStudentAbsence(absenceId);
      if (res.success) {
        setActionFeedback({
          type: 'success',
          message: t('studentPortal.absenceCancelledSuccess', { activity: actName })
        });
        setTimeout(() => setActionFeedback(null), 4500);
      } else {
        setActionFeedback({
          type: 'error',
          message: res.error || t('studentPortal.absenceReportError')
        });
      }
    } finally {
      setCancellingAbsenceId(null);
    }
  };

  const handleCopyBizum = (phone: string) => {
    navigator.clipboard?.writeText(phone);
    setCopiedBizum(true);
    setTimeout(() => setCopiedBizum(false), 2000);
  };

  const openPaymentMessageModal = (p: PaymentRecord) => {
    const act = activities.find(a => a.id === p.activityId);
    const resolvedTeacherId = act?.teacherId || p.collectedByTeacherId;
    const resolvedTeacher = teachers.find(tch => tch.id === resolvedTeacherId);
    setPaymentMessageTarget({
      payment: p,
      teacherId: resolvedTeacher?.id || resolvedTeacherId,
      teacherName: resolvedTeacher?.name
    });
    setMsgReportedPaid(p.status !== 'paid');
    setMsgPaidToType('teacher');
    setMsgPaidToCustomName('');
    setMsgPaymentMethod(p.paymentMethod || 'cash');
    setMsgBody('');
    setPaymentMessageModalError(null);
  };

  const handleSubmitPaymentMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentStudent || !paymentMessageTarget) return;
    setPaymentMessageModalError(null);

    if (msgReportedPaid && msgPaidToType === 'other' && !msgPaidToCustomName.trim()) {
      setPaymentMessageModalError(t('studentPortal.paymentMessageModal.otherRecipientRequired'));
      return;
    }

    if (!msgReportedPaid && !msgBody.trim()) {
      setPaymentMessageModalError(t('studentPortal.paymentMessageModal.messageRequired'));
      return;
    }

    const paidToName = msgReportedPaid
      ? msgPaidToType === 'teacher'
        ? paymentMessageTarget.teacherName || t('studentPortal.paymentMessageModal.paidToTeacherFallback')
        : msgPaidToType === 'association'
        ? t('studentPortal.paymentMessageModal.paidToAssociation')
        : msgPaidToCustomName.trim()
      : undefined;

    setIsSendingPaymentMsg(true);
    try {
      const res = await sendStudentPaymentMessage({
        paymentId: paymentMessageTarget.payment.id,
        studentId: currentStudent.id,
        studentName: currentStudent.name,
        activityId: paymentMessageTarget.payment.activityId,
        activityName: paymentMessageTarget.payment.activityName,
        teacherId: paymentMessageTarget.teacherId,
        teacherName: paymentMessageTarget.teacherName,
        periodMonth: paymentMessageTarget.payment.periodMonth,
        receiptNumber: paymentMessageTarget.payment.receiptNumber,
        amount: paymentMessageTarget.payment.amount,
        reportedPaid: msgReportedPaid,
        paidToType: msgReportedPaid ? msgPaidToType : undefined,
        paidToName,
        paymentMethod: msgReportedPaid ? msgPaymentMethod : undefined,
        message: msgBody.trim()
      });

      if (res.success) {
        setPaymentMessageTarget(null);
        setMsgBody('');
        setCuotasFeedback({
          type: 'success',
          message: t('studentPortal.paymentMessages.sendSuccess')
        });
        setTimeout(() => setCuotasFeedback(null), 5000);
      } else {
        setPaymentMessageModalError(res.error || t('studentPortal.paymentMessages.sendError'));
      }
    } finally {
      setIsSendingPaymentMsg(false);
    }
  };

  const handleCancelPaymentMsg = async (messageId: string) => {
    setCancellingPaymentMsgId(messageId);
    setCuotasFeedback(null);
    try {
      const res = await cancelStudentPaymentMessage(messageId);
      if (res.success) {
        setCuotasFeedback({
          type: 'success',
          message: t('studentPortal.paymentMessages.cancelSuccess')
        });
        setTimeout(() => setCuotasFeedback(null), 4000);
      } else {
        setCuotasFeedback({
          type: 'error',
          message: res.error || t('studentPortal.paymentMessages.cancelError')
        });
      }
    } finally {
      setCancellingPaymentMsgId(null);
    }
  };

  const renderPaymentMessagesThread = (paymentId: string) => {
    const msgs = messagesByPaymentId.get(paymentId) || [];
    if (msgs.length === 0) return null;

    return (
      <div className="mt-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-700/60 divide-y divide-slate-200/60 dark:divide-slate-800">
        {msgs.map(msg => {
          const isApproved = msg.status === 'approved';
          const isRejected = msg.status === 'rejected';
          const methodLabel = msg.paymentMethod
            ? getPaymentMethodLabel(msg.paymentMethod, t)
            : '';

          return (
            <div key={msg.id} className="py-2 first:pt-0 last:pb-0 text-[11px] space-y-1">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                  <span
                    className={`font-bold ${
                      isApproved
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : isRejected
                        ? 'text-rose-700 dark:text-rose-300'
                        : 'text-indigo-700 dark:text-indigo-300'
                    }`}
                  >
                    {isApproved
                      ? t('studentPortal.paymentMessages.statusApproved')
                      : isRejected
                      ? t('studentPortal.paymentMessages.statusRejected')
                      : t('studentPortal.paymentMessages.statusPending')}
                  </span>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                  <span className="text-[10px] text-slate-400 tabular-nums">
                    {new Date(msg.createdAt).toLocaleDateString()}
                  </span>
                </div>

                {msg.status === 'pending' && (
                  <button
                    type="button"
                    disabled={cancellingPaymentMsgId === msg.id}
                    onClick={() => handleCancelPaymentMsg(msg.id)}
                    className="min-h-[36px] sm:min-h-0 inline-flex items-center gap-1 px-1.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline disabled:opacity-50"
                    title={t('studentPortal.paymentMessages.cancelTooltip')}
                  >
                    <Trash2 className="h-3 w-3 shrink-0" />
                    <span>
                      {cancellingPaymentMsgId === msg.id
                        ? '...'
                        : t('studentPortal.paymentMessages.cancelButton')}
                    </span>
                  </button>
                )}
              </div>

              {msg.reportedPaid && (
                <p className="text-[11px] text-slate-700 dark:text-slate-200">
                  <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                    {t('studentPortal.paymentMessages.reportedPaidTag')}
                  </span>
                  {msg.paidToName && (
                    <>
                      {' · '}
                      {t('studentPortal.paymentMessages.paidToPrefix')} <strong>{msg.paidToName}</strong>
                    </>
                  )}
                  {methodLabel && (
                    <span className="text-slate-500 dark:text-slate-400"> ({methodLabel})</span>
                  )}
                </p>
              )}

              {msg.message && (
                <p className="text-slate-700 dark:text-slate-300 leading-snug">
                  "{msg.message}"
                </p>
              )}

              {msg.teacherEvaluation && (
                <div className="pt-1 text-[11px] text-slate-700 dark:text-slate-300">
                  <span className="font-bold text-slate-600 dark:text-slate-200">
                    {t('studentPortal.paymentMessages.teacherEvaluationLabel', {
                      teacher: msg.teacherName || t('studentPortal.paymentMessageModal.paidToTeacherFallback')
                    })}:
                  </span>{' '}
                  <span>{msg.teacherEvaluation}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const getActivityPaymentBadge = (activityId: string) => {
    const actPayments = myPeriodPayments.filter(p => p.activityId === activityId);
    if (actPayments.some(p => p.status === 'overdue')) {
      return {
        label: t('studentPortal.badges.overdue'),
        className: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
        icon: 'alert' as const
      };
    }
    if (actPayments.some(p => p.status === 'partial')) {
      return {
        label: t('studentPortal.badges.partial'),
        className: 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30',
        icon: 'partial' as const
      };
    }
    if (actPayments.some(p => p.status === 'pending')) {
      return {
        label: t('studentPortal.badges.pending'),
        className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
        icon: 'clock' as const
      };
    }
    if (actPayments.some(p => p.status === 'paid')) {
      return {
        label: t('studentPortal.badges.paid'),
        className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
        icon: 'paid' as const
      };
    }
    return {
      label: t('studentPortal.badges.none'),
      className: 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-300/60 dark:border-slate-700',
      icon: 'none' as const
    };
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Banner de Bienvenida del Alumno */}
      <div className="rounded-2xl border border-emerald-500/20 bg-gradient-to-r from-emerald-950/20 via-slate-900/40 to-emerald-900/10 p-3.5 sm:p-5 shadow-xs backdrop-blur-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3.5 min-w-0 flex-1">
            <div className="relative group shrink-0">
              {studentAvatar ? (
                <img
                  src={studentAvatar}
                  alt={currentStudent?.name || currentUser?.name || ''}
                  className="h-14 w-14 rounded-2xl object-cover border-2 border-emerald-500/40 shadow-md group-hover:border-emerald-400 transition bg-white dark:bg-slate-900"
                />
              ) : (
                <div className="h-14 w-14 rounded-2xl bg-emerald-600/20 border-2 border-emerald-500/40 flex items-center justify-center text-emerald-600 dark:text-emerald-400 font-extrabold text-xl shadow-md group-hover:border-emerald-400 transition">
                  {(currentStudent?.name || currentUser?.name || 'A').charAt(0).toUpperCase()}
                </div>
              )}
              {onNavigateToProfile && (
                <button
                  type="button"
                  onClick={onNavigateToProfile}
                  title={t('studentPortal.changeAvatarTooltip')}
                  className="absolute -bottom-1 -right-1 h-6 w-6 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow-xs hover:bg-emerald-700 transition"
                >
                  <Camera className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="min-w-0 flex-1">
              {/* Fila superior: Título del portal a la izquierda + Número de socio a la derecha */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] uppercase font-bold text-emerald-600 dark:text-emerald-400 tracking-wider truncate">
                  {t('studentPortal.portalTitle')}
                </span>

                {formattedMemberNumber && (
                  <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-white/85 dark:bg-slate-900/75 px-2 py-0.5 text-[10px] sm:text-[11px] font-mono font-bold text-emerald-800 dark:text-emerald-200 shadow-2xs whitespace-nowrap shrink-0">
                    <IdCard className="h-3 w-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>{t('common.socioNumberBadge', { number: formattedMemberNumber })}</span>
                  </span>
                )}
              </div>

              <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white truncate mt-1">
                {t('studentPortal.greeting', { name: currentStudent?.name || '' })}
              </h2>
              <p className="hidden sm:block text-xs text-slate-500 dark:text-slate-400">
                {t('studentPortal.greetingSubtitle')}
              </p>
            </div>
          </div>

          {/* Selector de alumno para simulación rápida (solo Administrador) */}
          {currentRole === UserRole.Admin && (
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <span className="text-xs text-slate-500 dark:text-slate-400 font-medium shrink-0">{t('studentPortal.viewAs')}</span>
              <select
                value={currentStudentId}
                onChange={e => setCurrentStudentId(e.target.value)}
                className="flex-1 sm:flex-initial min-h-[40px] md:min-h-0 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-200 focus:outline-emerald-500"
              >
                {students.map(s => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Tarjeta rápida de acción inmediata: Tu próxima clase + acceso directo a cuotas pendientes */}
      {currentStudent &&
        (nextUpcomingClass ||
          pendingCount > 0 ||
          partialCount > 0 ||
          (evaluatedPaymentMessagesCount > 0 && !isCuotasOpen)) && (
        <div className="space-y-2.5">
          {nextUpcomingClass && (() => {
            const {
              activity: nextAct,
              option: nextOpt,
              substituteTeacherName,
              roomOverride,
              sessionNotice,
              activeAbsence
            } = nextUpcomingClass;
            const isToday = nextOpt.dateStr === todayStr;
            const isTomorrow = Boolean(tomorrowStr && nextOpt.dateStr === tomorrowStr);
            const dateBadgeLabel = isToday
              ? t('studentPortal.nextClass.todayTag')
              : isTomorrow
              ? t('studentPortal.nextClass.tomorrowTag')
              : nextOpt.dateLine;
            const canCancelSpotlightAbsence =
              activeAbsence && canStudentCancelAbsence(activeAbsence, sessions);
            const nextActUnpaidPayment =
              myPeriodPayments.find(p => p.activityId === nextAct.id && isUnpaidPaymentStatus(p.status)) ||
              myAllPayments.find(p => p.activityId === nextAct.id && isUnpaidPaymentStatus(p.status));
            const hasSessionExceptions = Boolean(
              substituteTeacherName || roomOverride || sessionNotice
            );

            return (
              <div className="rounded-2xl border border-emerald-500/30 bg-white dark:bg-slate-900 p-3.5 sm:p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap text-xs">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                      {t('studentPortal.nextClass.label')}
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                    <span
                      className={`inline-flex items-center gap-1 font-bold whitespace-nowrap ${
                        isToday
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : isTomorrow
                          ? 'text-sky-700 dark:text-sky-300'
                          : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <Calendar className="h-3 w-3 shrink-0" />
                      <span>{dateBadgeLabel}</span>
                    </span>
                    {nextOpt.timeLine && (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                        <span className="inline-flex items-center gap-1 font-bold text-slate-700 dark:text-slate-200 tabular-nums whitespace-nowrap">
                          <Clock className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          <span>{nextOpt.timeLine}</span>
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-baseline gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setSelectedActivityForModal(nextAct)}
                      className="text-left text-base font-black text-slate-900 dark:text-white hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline underline-offset-2 transition truncate"
                    >
                      {nextAct.name}
                    </button>
                  </div>

                  {hasSessionExceptions && (
                    <div className="flex items-center gap-x-3 gap-y-1 flex-wrap pt-0.5 text-[11px]">
                      {substituteTeacherName && (
                        <span className="inline-flex items-center gap-1 font-bold text-amber-700 dark:text-amber-300">
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          <span>
                            {t('studentPortal.nextClass.teacherChangeBadge', {
                              teacher: substituteTeacherName
                            })}
                          </span>
                        </span>
                      )}
                      {roomOverride && (
                        <span className="inline-flex items-center gap-1 font-bold text-amber-700 dark:text-amber-300">
                          <MapPin className="h-3 w-3 shrink-0" />
                          <span>
                            {t('studentPortal.nextClass.roomChangeBadge', {
                              room: roomOverride
                            })}
                          </span>
                        </span>
                      )}
                      {sessionNotice && (
                        <span className="inline-flex items-center gap-1 font-semibold text-indigo-700 dark:text-indigo-300">
                          <Info className="h-3 w-3 shrink-0" />
                          <span>
                            {t('studentPortal.nextClass.sessionNoticeBadge', {
                              notice: sessionNotice
                            })}
                          </span>
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
                  <ClassParticipantsTrigger
                    activity={nextAct}
                    sessionDate={nextOpt.dateStr}
                    currentStudentId={currentStudent.id}
                    variant="modal"
                    className="min-h-[44px] md:min-h-[38px]"
                  />

                  {nextActUnpaidPayment && (
                    <button
                      type="button"
                      onClick={() => openPaymentMessageModal(nextActUnpaidPayment)}
                      className="min-h-[44px] md:min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-50/80 dark:bg-amber-950/30 px-3 py-2 text-xs font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-950/50 transition active:scale-[0.98]"
                    >
                      <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                      <span>{t('studentPortal.nextClass.pendingFeeShortcut')}</span>
                    </button>
                  )}

                  {activeAbsence ? (
                    <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-between sm:justify-end">
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-bold ${
                          activeAbsence.status === 'approved'
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : 'text-sky-700 dark:text-sky-300'
                        }`}
                      >
                        <CalendarX2 className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          {activeAbsence.status === 'approved'
                            ? t('studentPortal.nextClass.absenceConfirmedTag')
                            : t('studentPortal.nextClass.absenceReportedTag')}
                        </span>
                      </span>
                      {canCancelSpotlightAbsence && (
                        <button
                          type="button"
                          disabled={cancellingAbsenceId === activeAbsence.id}
                          onClick={() => handleCancelAbsenceNotice(activeAbsence.id, nextAct.name)}
                          className="min-h-[44px] md:min-h-[38px] inline-flex items-center justify-center gap-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-300 transition active:scale-95 disabled:opacity-50"
                        >
                          {cancellingAbsenceId === activeAbsence.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <X className="h-3.5 w-3.5" />
                          )}
                          <span>{t('studentPortal.cancelAbsenceButton')}</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openReportAbsenceModal(nextAct, nextOpt.dateStr)}
                      className="flex-1 sm:flex-initial min-h-[44px] md:min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-200 dark:border-sky-800/80 bg-sky-50/80 dark:bg-sky-950/30 px-3.5 py-2 text-xs font-bold text-sky-700 dark:text-sky-300 hover:bg-sky-600 hover:text-white dark:hover:bg-sky-600 dark:hover:text-white transition active:scale-[0.98]"
                    >
                      <CalendarX2 className="h-4 w-4 shrink-0" />
                      <span>{t('studentPortal.reportAbsenceButton')}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

          {(pendingCount > 0 || partialCount > 0) && (() => {
            const totalDebtItems = pendingCount + partialCount;
            return (
              <div className="rounded-2xl border border-amber-500/35 bg-amber-50/80 dark:bg-amber-950/25 px-3.5 py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <CreditCard className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span className="text-xs font-bold text-amber-900 dark:text-amber-200 truncate">
                    {totalDebtItems === 1
                      ? t('studentPortal.nextClass.pendingFeesAlertOne', { count: totalDebtItems })
                      : t('studentPortal.nextClass.pendingFeesAlertMany', { count: totalDebtItems })}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleJumpToCuotas}
                  className="min-h-[44px] md:min-h-[34px] inline-flex items-center gap-1 rounded-xl bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700 transition shrink-0 active:scale-95"
                >
                  <span>{t('studentPortal.nextClass.goToFeesButton')}</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                </button>
              </div>
            );
          })()}

          {evaluatedPaymentMessagesCount > 0 &&
            !isCuotasOpen &&
            pendingCount === 0 &&
            partialCount === 0 && (
              <button
                type="button"
                onClick={handleJumpToCuotas}
                className="w-full min-h-[44px] rounded-2xl border border-indigo-500/30 bg-indigo-50/75 dark:bg-indigo-950/25 px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-indigo-100/70 dark:hover:bg-indigo-950/40 transition active:scale-[0.99]"
              >
                <span className="flex items-center gap-2 min-w-0 text-xs font-bold text-indigo-900 dark:text-indigo-200">
                  <MessageSquare className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span className="truncate">
                    {evaluatedPaymentMessagesCount === 1
                      ? t('studentPortal.nextClass.evaluatedMessagesAlertOne', {
                          count: evaluatedPaymentMessagesCount
                        })
                      : t('studentPortal.nextClass.evaluatedMessagesAlertMany', {
                          count: evaluatedPaymentMessagesCount
                        })}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-bold text-indigo-700 dark:text-indigo-300 shrink-0">
                  <span>{t('studentPortal.nextClass.goToFeesButton')}</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                </span>
              </button>
            )}
        </div>
      )}

      {/* SECCIÓN 1: Acordeón "Tus Actividades" */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
        <button
          type="button"
          onClick={() => setIsActivitiesOpen(prev => !prev)}
          aria-expanded={isActivitiesOpen}
          aria-label={
            isActivitiesOpen
              ? t('studentPortal.activitiesAccordionCollapseAria')
              : t('studentPortal.activitiesAccordionExpandAria')
          }
          className="w-full p-3 sm:p-4 text-left flex items-center justify-between gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition"
        >
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
            <div className="h-8 w-8 sm:h-9 sm:w-9 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1 space-y-0.5">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                <span>{t('studentPortal.yourActivitiesTitle')}</span>
                <span className="hidden sm:inline font-semibold text-slate-500 dark:text-slate-400">
                  {' '}{t('studentPortal.yourActivitiesSchedules')}
                </span>
              </h3>
              <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap text-[11px] font-semibold tabular-nums">
                <span className="text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                  {enrolledActivities.length === 1
                    ? t('studentPortal.workshopSingular', { count: enrolledActivities.length })
                    : t('studentPortal.workshopPlural', { count: enrolledActivities.length })}
                </span>
                {pendingRequestedActivities.length > 0 && (
                  <>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                    <span className="text-amber-700 dark:text-amber-300 whitespace-nowrap">
                      <span className="sm:hidden">
                        {pendingRequestedActivities.length === 1
                          ? t('studentPortal.pendingCountMobileOne', { count: pendingRequestedActivities.length })
                          : t('studentPortal.pendingCountMobileMany', { count: pendingRequestedActivities.length })}
                      </span>
                      <span className="hidden sm:inline">
                        {pendingRequestedActivities.length === 1
                          ? t('studentPortal.pendingCountDesktopOne', { count: pendingRequestedActivities.length })
                          : t('studentPortal.pendingCountDesktopMany', { count: pendingRequestedActivities.length })}
                      </span>
                    </span>
                  </>
                )}
                {myActiveAbsencesCount > 0 && (
                  <>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                    <span className="text-sky-700 dark:text-sky-300 whitespace-nowrap">
                      {myActiveAbsencesCount === 1
                        ? t('studentPortal.absencesBadgeOne', { count: myActiveAbsencesCount })
                        : t('studentPortal.absencesBadgeMany', { count: myActiveAbsencesCount })}
                    </span>
                  </>
                )}
              </div>
              <p className="hidden sm:block text-xs text-slate-500 dark:text-slate-400 truncate">
                {t('studentPortal.yourActivitiesSubtitle')}
              </p>
            </div>
          </div>

          <span
            aria-hidden="true"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 shrink-0"
          >
            {isActivitiesOpen ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
          </span>
        </button>

        {actionFeedback && (
          <div className="px-3 sm:px-4 pb-3">
            <div
              className={`rounded-xl border px-3 py-2 text-xs font-semibold flex items-center gap-2 ${
                actionFeedback.type === 'success'
                  ? 'border-emerald-500/30 bg-emerald-50/80 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
                  : 'border-rose-500/30 bg-rose-50/80 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200'
              }`}
            >
              {actionFeedback.type === 'success' ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
              )}
              <span>{actionFeedback.message}</span>
            </div>
          </div>
        )}

        {isActivitiesOpen && (
          <div className="p-2.5 sm:p-4 pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-2.5 sm:space-y-3">
            {enrolledActivities.length === 0 && pendingRequestedActivities.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-400">
                {t('studentPortal.noEnrolledActivities')}
              </div>
            ) : (
              <>
            {enrolledActivities.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 sm:gap-3.5">
                {enrolledActivities.map(act => {
                  const paymentBadge = getActivityPaymentBadge(act.id);
                  const enrollment = currentStudent?.activities.find(e => e.activityId === act.id);
                  const isDropPending = enrollment?.status === 'pending_unenroll';
                  const isUnpaidBadge =
                    paymentBadge.icon === 'alert' ||
                    paymentBadge.icon === 'partial' ||
                    paymentBadge.icon === 'clock';
                  const nextSessionInfo = nextSessionExceptionsByActivityId.get(act.id);

                  const badgeIcon =
                    paymentBadge.icon === 'paid' ? (
                      <CheckCircle2 className="h-3 w-3 shrink-0" />
                    ) : paymentBadge.icon === 'partial' ? (
                      <Clock className="h-3 w-3 shrink-0" />
                    ) : paymentBadge.icon === 'alert' ? (
                      <AlertCircle className="h-3 w-3 shrink-0" />
                    ) : paymentBadge.icon === 'clock' ? (
                      <Clock className="h-3 w-3 shrink-0" />
                    ) : null;

                  return (
                    <div
                      key={act.id}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 shadow-xs hover:border-emerald-500/40 transition flex flex-col justify-between gap-2.5"
                    >
                      <div className="min-w-0">
                        {/* Cabecera compacta: Título interactivo + badge único de estado de cuota */}
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => setSelectedActivityForModal(act)}
                              title={t('studentPortal.activityDataAria', { name: act.name })}
                              aria-label={t('studentPortal.activityDataAria', { name: act.name })}
                              className="inline-flex items-start min-w-0 max-w-full text-left text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white leading-tight break-words hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline decoration-indigo-400/60 underline-offset-2 transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 rounded-sm"
                            >
                              {act.name}
                            </button>
                          </h4>

                          {isUnpaidBadge ? (
                            <button
                              type="button"
                              onClick={() => handleOpenPaymentFromActivity(act.id)}
                              aria-label={t('studentPortal.payFeeActionAria', { activity: act.name })}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold shrink-0 whitespace-nowrap min-h-[36px] sm:min-h-[28px] hover:brightness-95 active:scale-95 transition cursor-pointer ${paymentBadge.className}`}
                            >
                              {badgeIcon}
                              <span>{paymentBadge.label}</span>
                            </button>
                          ) : (
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] font-bold shrink-0 whitespace-nowrap ${
                                paymentBadge.icon === 'paid'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-slate-400 dark:text-slate-500'
                              }`}
                            >
                              {badgeIcon}
                              <span>{paymentBadge.label}</span>
                            </span>
                          )}
                        </div>

                        {isDropPending && (
                          <div className="mt-1 flex items-center gap-1 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                            <Clock className="h-3 w-3 shrink-0" />
                            <span>{t('studentPortal.dropPendingBadge')}</span>
                          </div>
                        )}

                        {/* Horarios compactos (sin repetir aula/profesor habitual) */}
                        <div className="mt-1.5 flex items-start gap-1.5 min-w-0 text-xs text-slate-600 dark:text-slate-300">
                          <Clock className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                          {act.schedule.length === 0 ? (
                            <span className="text-slate-400 dark:text-slate-500">
                              {t('studentPortal.noSchedule')}
                            </span>
                          ) : (
                            <span className="text-[11px] sm:text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums break-words">
                              {act.schedule.join(' · ')}
                            </span>
                          )}
                        </div>

                        {/* Excepciones puntuales de la próxima sesión (solo si cambian respecto a lo habitual) */}
                        {nextSessionInfo &&
                          (nextSessionInfo.substituteTeacherName ||
                            nextSessionInfo.roomOverride ||
                            nextSessionInfo.sessionNotice) && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px]">
                              {nextSessionInfo.substituteTeacherName && (
                                <span className="inline-flex items-center gap-1 font-bold text-amber-700 dark:text-amber-300">
                                  <AlertTriangle className="h-3 w-3 shrink-0" />
                                  <span>
                                    {t('studentPortal.nextClass.teacherChangeBadge', {
                                      teacher: nextSessionInfo.substituteTeacherName
                                    })}
                                  </span>
                                </span>
                              )}
                              {nextSessionInfo.roomOverride && (
                                <span className="inline-flex items-center gap-1 font-bold text-amber-700 dark:text-amber-300">
                                  <MapPin className="h-3 w-3 shrink-0" />
                                  <span>
                                    {t('studentPortal.nextClass.roomChangeBadge', {
                                      room: nextSessionInfo.roomOverride
                                    })}
                                  </span>
                                </span>
                              )}
                              {nextSessionInfo.sessionNotice && (
                                <span className="inline-flex items-center gap-1 font-semibold text-indigo-700 dark:text-indigo-300">
                                  <Info className="h-3 w-3 shrink-0" />
                                  <span>
                                    {t('studentPortal.nextClass.sessionNoticeBadge', {
                                      notice: nextSessionInfo.sessionNotice
                                    })}
                                  </span>
                                </span>
                              )}
                            </div>
                          )}
                      </div>

                      {/* Pie compacto de acción inmediata */}
                      {currentStudent && !isDropPending && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openReportAbsenceModal(act)}
                            title={t('studentPortal.reportAbsenceButton')}
                            aria-label={t('studentPortal.reportAbsenceAria', { name: act.name })}
                            className="flex-1 min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-200 dark:border-sky-800/80 bg-sky-50/70 dark:bg-sky-950/25 px-3 py-1.5 text-xs font-bold text-sky-700 dark:text-sky-300 hover:bg-sky-600 hover:text-white dark:hover:bg-sky-600 dark:hover:text-white transition whitespace-nowrap active:scale-[0.99]"
                          >
                            <CalendarX2 className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">{t('studentPortal.reportAbsenceButton')}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Sub-bloque agrupado: Solicitudes de inscripción pendientes (lista plana sin tarjetas anidadas) */}
            {pendingRequestedActivities.length > 0 && currentStudent && (
              <div
                className={`${
                  enrolledActivities.length > 0 ? 'pt-2.5 border-t border-slate-100 dark:border-slate-800' : ''
                }`}
              >
                <div className="@container rounded-xl border border-amber-500/35 bg-amber-50/50 dark:bg-amber-950/15 overflow-hidden">
                  <div className="px-3 py-2 bg-amber-100/50 dark:bg-amber-950/35 border-b border-amber-500/20">
                    <h4 className="text-xs font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span>{t('studentPortal.pendingConfirmTitle', { count: pendingRequestedActivities.length })}</span>
                    </h4>
                  </div>

                  {/* Escritorio cabecera */}
                  <div className="hidden @[640px]:grid @[640px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_104px_116px] items-center gap-3 px-3 py-1.5 bg-amber-100/30 dark:bg-amber-950/20 border-b border-amber-500/15 text-[10px] font-bold uppercase tracking-wider text-amber-800/80 dark:text-amber-300/80">
                    <span>{t('common.columns.workshop')}</span>
                    <span>{t('common.columns.teacher')}</span>
                    <span>{t('common.columns.requestedAt')}</span>
                    <span className="text-right">{t('common.columns.action')}</span>
                  </div>

                  <div className="divide-y divide-amber-500/20">
                    {pendingRequestedActivities.map(({ enrollment, activity }) => {
                      if (!activity) return null;
                      const teacherItem = teachers.find(tc => tc.id === activity.teacherId);
                      const isBusy = cancellingActivityId === activity.id;
                      const rateText =
                        activity.billingMode === 'per_class'
                          ? t('activitiesView.ratePerClassOnly', {
                              perClass: activity.defaultPricePerClass
                            })
                          : t('activitiesView.rateMonthlyOnly', {
                              monthly: activity.defaultPriceMonthly
                            });
                      return (
                        <div key={activity.id} className="px-3 py-2.5">
                          {/* Móvil: fila limpia de 2 líneas */}
                          <div className="@[640px]:hidden space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setSelectedActivityForModal(activity)}
                                className="min-w-0 flex-1 text-left text-sm font-bold text-slate-900 dark:text-white leading-tight break-words hover:text-indigo-600"
                              >
                                {activity.name}
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={async () => {
                                  setCancellingActivityId(activity.id);
                                  try {
                                    await cancelActivityEnrollmentRequest(currentStudent.id, activity.id);
                                  } finally {
                                    setCancellingActivityId(null);
                                  }
                                }}
                                className="min-h-[40px] inline-flex items-center justify-center gap-1 rounded-xl border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900 px-3 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-600 hover:text-white transition whitespace-nowrap shrink-0 disabled:opacity-50"
                              >
                                {isBusy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                                ) : (
                                  <X className="h-3.5 w-3.5 shrink-0" />
                                )}
                                <span>{isBusy ? t('studentPortal.cancelling') : t('studentPortal.cancel')}</span>
                              </button>
                            </div>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums break-words">
                              <span className="font-semibold text-amber-800 dark:text-amber-300">
                                {t('activitiesView.requestPending')}
                              </span>
                              <span aria-hidden="true"> · </span>
                              <span className="font-bold text-slate-900 dark:text-white">{rateText}</span>
                              {activity.schedule.length > 0 && (
                                <>
                                  <span aria-hidden="true"> · </span>
                                  <span>{activity.schedule.join(', ')}</span>
                                </>
                              )}
                            </p>
                          </div>

                          {/* Escritorio */}
                          <div className="hidden @[640px]:grid @[640px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_104px_116px] items-center gap-3 text-xs">
                            <button
                              type="button"
                              onClick={() => setSelectedActivityForModal(activity)}
                              className="text-left font-bold text-slate-900 dark:text-white break-words min-w-0 hover:text-indigo-600"
                            >
                              {activity.name}
                            </button>
                            <span className="text-[11px] text-slate-600 dark:text-slate-300 break-words min-w-0">
                              {teacherItem?.name || '—'}
                            </span>
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                              {enrollment.enrolledSince}
                            </span>
                            <div className="flex items-center justify-end">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={async () => {
                                  setCancellingActivityId(activity.id);
                                  try {
                                    await cancelActivityEnrollmentRequest(currentStudent.id, activity.id);
                                  } finally {
                                    setCancellingActivityId(null);
                                  }
                                }}
                                className="inline-flex items-center gap-1 rounded-xl border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[11px] font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition shrink-0 whitespace-nowrap disabled:opacity-50"
                              >
                                <X className="h-3.5 w-3.5" />
                                <span>{isBusy ? t('studentPortal.cancelling') : t('studentPortal.cancel')}</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
              </>
            )}

            {/* Sub-bloque agrupado desplegable (replegado por defecto): Historial de Asistencias y Ausencias */}
            {currentStudent && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setIsHistoryOpen(prev => !prev)}
                    aria-expanded={isHistoryOpen}
                    aria-label={
                      isHistoryOpen
                        ? t('studentPortal.historyPanel.collapseAria')
                        : t('studentPortal.historyPanel.expandAria')
                    }
                    className="w-full p-3 sm:p-3.5 text-left flex items-center justify-between gap-2.5 hover:bg-slate-100/70 dark:hover:bg-slate-800/50 transition min-h-[44px]"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <div className="h-8 w-8 rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                        <ClipboardList className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white leading-snug">
                          {t('studentPortal.historyPanel.title')}
                        </h4>
                        <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap text-[11px] font-semibold tabular-nums">
                          <span className="text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                            {t('studentPortal.historyPanel.attendancesBadge', {
                              count: historySummaryStats.attendancesCount
                            })}
                          </span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                          <span className="text-sky-700 dark:text-sky-300 whitespace-nowrap">
                            {t('studentPortal.historyPanel.absencesBadge', {
                              count: historySummaryStats.absencesCount
                            })}
                          </span>
                          {historySummaryStats.pendingCount > 0 && (
                            <>
                              <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                              <span className="text-amber-700 dark:text-amber-300 whitespace-nowrap">
                                {t('studentPortal.historyPanel.pendingBadge', {
                                  count: historySummaryStats.pendingCount
                                })}
                              </span>
                            </>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {t('studentPortal.historyPanel.subtitle')}
                        </p>
                      </div>
                    </div>

                    <span aria-hidden="true" className="text-slate-400 shrink-0">
                      {isHistoryOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </span>
                  </button>

                  {isHistoryOpen && (
                    <div className="border-t border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70">
                      {/* Barra de Filtros: Curso / Taller + Tipo */}
                      <div className="p-3 sm:p-4 space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                          <div className="flex items-center gap-2 min-w-0 sm:max-w-xs w-full">
                            <Filter className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                            <label className="sr-only" htmlFor="student-history-activity-filter">
                              {t('studentPortal.historyPanel.filterByWorkshopLabel')}
                            </label>
                            <select
                              id="student-history-activity-filter"
                              value={historyActivityFilter}
                              onChange={e => setHistoryActivityFilter(e.target.value)}
                              className="w-full min-h-[40px] md:min-h-0 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-sky-500"
                            >
                              <option value="all">{t('studentPortal.historyPanel.allWorkshopsOption')}</option>
                              {historyFilterActivities.map(act => (
                                <option key={act.id} value={act.id}>
                                  {act.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="grid grid-cols-2 sm:inline-flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-800 p-1 w-full sm:w-auto">
                            {(
                              [
                                { key: 'all', label: t('studentPortal.historyPanel.typeAll') },
                                { key: 'attendance', label: t('studentPortal.historyPanel.typeAttendances') },
                                { key: 'absence', label: t('studentPortal.historyPanel.typeAbsences') },
                                { key: 'pending', label: t('studentPortal.historyPanel.typePending') }
                              ] as const
                            ).map(tab => (
                              <button
                                key={tab.key}
                                type="button"
                                onClick={() => setHistoryTypeFilter(tab.key)}
                                className={`min-h-[38px] md:min-h-0 rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition whitespace-nowrap ${
                                  historyTypeFilter === tab.key
                                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                                }`}
                              >
                                {tab.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Tarjetas resumen según el curso/taller seleccionado */}
                        <div className="grid grid-cols-3 gap-2">
                          <div className="rounded-xl border border-emerald-500/20 bg-emerald-50/50 dark:bg-emerald-950/20 p-2.5 sm:p-3">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 block">
                              {t('studentPortal.historyPanel.kpiAttendances')}
                            </span>
                            <div className="flex items-baseline gap-1 mt-0.5">
                              <span className="text-base sm:text-xl font-black text-slate-900 dark:text-white tabular-nums">
                                {historySummaryStats.attendancesCount}
                              </span>
                              {historySummaryStats.rate !== null && (
                                <span className="text-[10px] sm:text-[11px] font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                                  ({historySummaryStats.rate}%)
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="rounded-xl border border-sky-500/20 bg-sky-50/50 dark:bg-sky-950/20 p-2.5 sm:p-3">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-300 block">
                              {t('studentPortal.historyPanel.kpiAbsences')}
                            </span>
                            <span className="text-base sm:text-xl font-black text-slate-900 dark:text-white mt-0.5 block tabular-nums">
                              {historySummaryStats.absencesCount}
                            </span>
                          </div>

                          <div className="rounded-xl border border-amber-500/20 bg-amber-50/50 dark:bg-amber-950/20 p-2.5 sm:p-3">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300 block">
                              {t('studentPortal.historyPanel.kpiPending')}
                            </span>
                            <span className="text-base sm:text-xl font-black text-slate-900 dark:text-white mt-0.5 block tabular-nums">
                              {historySummaryStats.pendingCount}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Listado cronológico plano (sin borde doble) */}
                      {filteredHistoryEntries.length === 0 ? (
                        <div className="py-6 px-3 text-center text-xs text-slate-400 border-t border-slate-100 dark:border-slate-800">
                          {t('studentPortal.historyPanel.empty')}
                        </div>
                      ) : (
                        <div className="@container border-t border-slate-200/80 dark:border-slate-800 overflow-hidden">
                          {/* Cabecera de columnas (escritorio/tablet) */}
                          <div className="hidden @[760px]:grid @[760px]:grid-cols-[92px_minmax(0,1fr)_140px_114px_minmax(0,1.4fr)_124px] items-center gap-3 px-3.5 py-2 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200/80 dark:border-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                            <span>{t('studentPortal.historyPanel.colDate')}</span>
                            <span>{t('studentPortal.historyPanel.colWorkshop')}</span>
                            <span>{t('studentPortal.historyPanel.colStatus')}</span>
                            <span>{t('studentPortal.historyPanel.colSession')}</span>
                            <span>{t('studentPortal.historyPanel.colDetails')}</span>
                            <span className="text-right">{t('studentPortal.historyPanel.colAction')}</span>
                          </div>

                          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-96 overflow-y-auto">
                            {filteredHistoryEntries.map(entry => {
                              const canCancel =
                                entry.kind === 'absence' &&
                                entry.absenceRecord &&
                                canStudentCancelAbsence(entry.absenceRecord, sessions);
                              const isBusy =
                                entry.absenceRecord && cancellingAbsenceId === entry.absenceRecord.id;

                              const badgeConfig =
                                entry.status === 'present'
                                  ? {
                                      label: t('studentPortal.historyPanel.statusPresent'),
                                      textCls: 'text-emerald-700 dark:text-emerald-300',
                                      icon: <CheckCircle2 className="h-3 w-3 shrink-0" />
                                    }
                                  : entry.status === 'partial'
                                  ? {
                                      label: t('studentPortal.historyPanel.statusPartial'),
                                      textCls: 'text-teal-700 dark:text-teal-300',
                                      icon: <Clock className="h-3 w-3 shrink-0" />
                                    }
                                  : entry.status === 'absence_pending'
                                  ? {
                                      label: t('studentPortal.absenceStatus.pending'),
                                      textCls: 'text-amber-700 dark:text-amber-300',
                                      icon: <Clock className="h-3 w-3 shrink-0" />
                                    }
                                  : entry.status === 'absence_approved'
                                  ? {
                                      label: t('studentPortal.absenceStatus.approved'),
                                      textCls: 'text-emerald-700 dark:text-emerald-300',
                                      icon: <CheckCircle2 className="h-3 w-3 shrink-0" />
                                    }
                                  : entry.status === 'absence_rejected'
                                  ? {
                                      label: t('studentPortal.absenceStatus.rejected'),
                                      textCls: 'text-rose-700 dark:text-rose-300',
                                      icon: <X className="h-3 w-3 shrink-0" />
                                    }
                                  : entry.status === 'absence_reported'
                                  ? {
                                      label: t('studentPortal.absenceStatus.reported'),
                                      textCls: 'text-sky-700 dark:text-sky-300',
                                      icon: <CalendarX2 className="h-3 w-3 shrink-0" />
                                    }
                                  : {
                                      label: t('studentPortal.historyPanel.statusAbsent'),
                                      textCls: 'text-rose-700 dark:text-rose-300',
                                      icon: <AlertCircle className="h-3 w-3 shrink-0" />
                                    };

                              return (
                                <div
                                  key={entry.key}
                                  className="px-3 sm:px-3.5 py-2.5 grid grid-cols-[minmax(0,1fr)_auto] @[760px]:grid-cols-[92px_minmax(0,1fr)_140px_114px_minmax(0,1.4fr)_124px] items-center gap-2.5 @[760px]:gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition"
                                >
                                  <div className="min-w-0 space-y-1 @[760px]:contents">
                                    {/* Columna 1 y 2: Fecha + Taller */}
                                    <div className="flex items-baseline gap-2 @[760px]:contents">
                                      <span className="font-mono text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                                        {entry.date}
                                      </span>
                                      <span className="font-bold text-slate-900 dark:text-white break-words min-w-0 flex-1 @[760px]:flex-none">
                                        {entry.activityName}
                                      </span>
                                    </div>

                                    {/* Columna 3 y 4: Estado + Cerrada sin cápsulas */}
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 @[760px]:contents text-[11px]">
                                      <span className={`inline-flex items-center gap-1 font-bold whitespace-nowrap ${badgeConfig.textCls}`}>
                                        {badgeConfig.icon}
                                        <span>{badgeConfig.label}</span>
                                      </span>

                                      <div className="min-w-0">
                                        {entry.isClosed ? (
                                          <span className="inline-flex items-center gap-1 font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                            <span aria-hidden="true" className="@[760px]:hidden text-slate-300 dark:text-slate-600">·</span>
                                            <Lock className="h-2.5 w-2.5 shrink-0" />
                                            <span>{t('studentPortal.absenceClassClosedBadge')}</span>
                                          </span>
                                        ) : (
                                          <span className="hidden @[760px]:inline-block text-[11px] text-slate-400 dark:text-slate-500">
                                            {t('studentPortal.historyPanel.sessionOpenLabel')}
                                          </span>
                                        )}
                                      </div>
                                    </div>

                                    {/* Columna 5: Tema / Motivo completo */}
                                    <div className="min-w-0 text-[11px] text-slate-500 dark:text-slate-400 space-y-0.5 break-words">
                                      {entry.topic || entry.reason ? (
                                        <>
                                          {entry.topic && (
                                            <span className="block break-words">
                                              <strong className="font-semibold text-slate-600 dark:text-slate-300">
                                                {t('studentPortal.historyPanel.topicPrefix')}
                                              </strong>{' '}
                                              {entry.topic}
                                            </span>
                                          )}
                                          {entry.reason && (
                                            <span className="block italic break-words">
                                              <strong className="not-italic font-semibold text-slate-600 dark:text-slate-300">
                                                {t('studentPortal.historyPanel.reasonPrefix')}
                                              </strong>{' '}
                                              "{entry.reason}"
                                            </span>
                                          )}
                                        </>
                                      ) : (
                                        <span className="hidden @[760px]:inline text-slate-300 dark:text-slate-700">
                                          —
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  {/* Columna 6: Acción */}
                                  <div
                                    className={
                                      canCancel && entry.absenceRecord
                                        ? 'flex items-center justify-end shrink-0'
                                        : 'hidden @[760px]:flex items-center justify-end'
                                    }
                                  >
                                    {canCancel && entry.absenceRecord ? (
                                      <button
                                        type="button"
                                        disabled={Boolean(isBusy)}
                                        onClick={() =>
                                          handleCancelAbsenceNotice(
                                            entry.absenceRecord!.id,
                                            entry.activityName
                                          )
                                        }
                                        className="min-h-[40px] md:min-h-0 inline-flex items-center gap-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 md:px-2.5 md:py-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-300 transition shrink-0 whitespace-nowrap disabled:opacity-50"
                                      >
                                        {isBusy ? (
                                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        ) : (
                                          <X className="h-3.5 w-3.5" />
                                        )}
                                        <span>{t('studentPortal.cancelAbsenceButton')}</span>
                                      </button>
                                    ) : (
                                      <span className="hidden @[760px]:inline text-[11px] text-slate-300 dark:text-slate-700">
                                        —
                                      </span>
                                    )}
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
              </div>
            )}
          </div>
        )}
      </div>

      {/* SECCIÓN 2: Acordeón Único "Cuotas" (replegado por defecto con Estado de tus cuotas + Histórico de pagos) */}
      <div
        ref={cuotasSectionRef}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden scroll-mt-4"
      >
        <button
          type="button"
          onClick={() => setIsCuotasOpen(!isCuotasOpen)}
          aria-expanded={isCuotasOpen}
          aria-label={isCuotasOpen ? t('studentPortal.feesAccordionCollapseAria') : t('studentPortal.feesAccordionExpandAria')}
          className="w-full p-3.5 sm:p-5 text-left flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition"
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="h-9 w-9 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center font-bold shrink-0">
              💳
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                {t('studentPortal.feesTitle')}
              </h3>
              <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap text-[11px] font-semibold tabular-nums">
                {pendingCount > 0 && (
                  <span className="text-amber-700 dark:text-amber-300 whitespace-nowrap">
                    {pendingCount === 1
                      ? t('studentPortal.pendingCountMobileOne', { count: pendingCount })
                      : t('studentPortal.pendingCountMobileMany', { count: pendingCount })}
                  </span>
                )}
                {partialCount > 0 && (
                  <>
                    {pendingCount > 0 && <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>}
                    <span className="text-orange-700 dark:text-orange-300 whitespace-nowrap">
                      {partialCount === 1
                        ? t('studentPortal.partialCountOne', { count: partialCount })
                        : t('studentPortal.partialCountMany', { count: partialCount })}
                    </span>
                  </>
                )}
                {pendingCount === 0 && partialCount === 0 && (
                  <span className="text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                    {t('studentPortal.upToDate')}
                  </span>
                )}
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                <span className="text-slate-600 dark:text-slate-300 whitespace-nowrap">
                  {myAllPaidPayments.length === 1
                    ? t('studentPortal.receiptSingular', { count: myAllPaidPayments.length })
                    : t('studentPortal.receiptPlural', { count: myAllPaidPayments.length })}
                </span>
                {pendingPaymentMessagesCount > 0 && (
                  <>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                    <span className="text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                      {t('studentPortal.paymentMessages.headerPendingBadge', {
                        count: pendingPaymentMessagesCount
                      })}
                    </span>
                  </>
                )}
                {evaluatedPaymentMessagesCount > 0 && (
                  <>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                    <span className="text-sky-700 dark:text-sky-300 whitespace-nowrap">
                      {t('studentPortal.paymentMessages.headerEvaluatedBadge', {
                        count: evaluatedPaymentMessagesCount
                      })}
                    </span>
                  </>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {isCuotasOpen
                  ? t('studentPortal.feesSubtitleOpen', { period: selectedPeriod })
                  : t('studentPortal.feesSubtitleClosed', { period: selectedPeriod })}
              </p>
            </div>
          </div>

          <span
            aria-hidden="true"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 shrink-0"
          >
            {isCuotasOpen ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
          </span>
        </button>

        {isCuotasOpen && (
          <div className="p-3.5 sm:p-5 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-6">
            {cuotasFeedback && (
              <div
                className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-center gap-2 ${
                  cuotasFeedback.type === 'success'
                    ? 'border-emerald-500/30 bg-emerald-50/80 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
                    : 'border-rose-500/30 bg-rose-50/80 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200'
                }`}
              >
                {cuotasFeedback.type === 'success' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0" />
                )}
                <span>{cuotasFeedback.message}</span>
              </div>
            )}
            {/* Bloque 1: Estado de tus cuotas */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  {t('studentPortal.feesStatusHeading', { period: selectedPeriod })}
                </h4>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
                {myPeriodPayments.length === 0 ? (
                  <div className="col-span-full py-5 text-center text-xs text-slate-400 rounded-xl border border-dashed border-slate-200 dark:border-slate-800">
                    {t('studentPortal.noFeesThisMonth')}
                  </div>
                ) : (
                  myPeriodPayments.map(p => {
                    const isPaid = p.status === 'paid';
                    const isPartial = p.status === 'partial';
                    const act = activities.find(a => a.id === p.activityId);

                    return (
                      <div
                        key={p.id}
                        className={`rounded-xl border p-4 transition ${
                          isPaid
                            ? 'border-emerald-500/30 bg-emerald-50/40 dark:bg-emerald-950/20'
                            : isPartial
                            ? 'border-orange-500/30 bg-orange-50/40 dark:bg-orange-950/20'
                            : 'border-amber-500/30 bg-amber-50/40 dark:bg-amber-950/20'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="font-mono text-[10px] text-slate-400 font-semibold block">
                              {p.receiptNumber}
                            </span>
                            <h5 className="font-bold text-slate-900 dark:text-white text-sm mt-0.5">
                              {p.activityName}
                            </h5>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {t('studentPortal.monthLabel', { month: p.periodMonth })}
                            </p>
                          </div>

                          <div className="text-right shrink-0">
                            <span className="text-xl font-black text-slate-900 dark:text-white block whitespace-nowrap">
                              {p.amount.toFixed(2)} €
                            </span>
                            {isPaid ? (
                              <span className="inline-flex items-center gap-1 font-bold text-emerald-600 dark:text-emerald-400 text-xs whitespace-nowrap">
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                {t('studentPortal.statusPaid')}
                              </span>
                            ) : isPartial ? (
                              <span className="inline-flex items-center gap-1 font-bold text-orange-600 dark:text-orange-400 text-xs whitespace-nowrap">
                                <Clock className="h-3.5 w-3.5 shrink-0" />
                                {t('studentPortal.statusPartial')}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 font-bold text-amber-600 dark:text-amber-400 text-xs whitespace-nowrap">
                                <Clock className="h-3.5 w-3.5 shrink-0" />
                                {t('studentPortal.statusPending')}
                              </span>
                            )}
                          </div>
                        </div>

                        {isPaid ? (
                          <div className="mt-4 pt-3 border-t border-emerald-200/50 dark:border-emerald-800/40 flex items-center justify-between gap-2 text-xs">
                            <span className="text-slate-600 dark:text-slate-300 text-xs font-medium min-w-0">
                              {t('studentPortal.paidOnLabel', {
                                date: p.paymentDate || '',
                                method: getPaymentMethodLabel(p.paymentMethod, t),
                                teacherNote: p.collectedByTeacher ? t('studentPortal.collectedByTeacherNote') : ''
                              })}
                            </span>
                            <span className="inline-flex items-center gap-1 font-bold text-emerald-600 dark:text-emerald-400 text-xs whitespace-nowrap shrink-0">
                              <CheckCircle2 className="h-4 w-4 shrink-0" />
                              {t('studentPortal.verifiedBadge')}
                            </span>
                          </div>
                        ) : isPartial ? (
                          <div className="mt-4 pt-3 border-t border-orange-200/60 dark:border-orange-800/40 text-xs space-y-1.5">
                            <div className="flex items-center justify-between gap-2 text-orange-800 dark:text-orange-300 font-medium">
                              <span className="min-w-0">
                                {t('studentPortal.partialOnLabel', {
                                  date: p.paymentDate || '—',
                                  method: getPaymentMethodLabel(p.paymentMethod, t),
                                  teacherNote: p.collectedByTeacher ? t('studentPortal.collectedByTeacherNote') : ''
                                })}
                              </span>
                              <span className="font-bold whitespace-nowrap shrink-0">{t('studentPortal.remainderPending')}</span>
                            </div>
                            {p.notes && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">{p.notes}</p>
                            )}
                          </div>
                        ) : (
                          <div className="mt-4 pt-3 border-t border-amber-200/60 dark:border-amber-800/40 text-xs space-y-2">
                            <p className="text-amber-800 dark:text-amber-300 font-medium">
                              {(act?.bizum_enabled && act.bizum_phone) || officialBizum.isConfigured
                                ? t('studentPortal.paymentInstructions')
                                : t('studentPortal.paymentInstructionsNoBizum')}
                            </p>

                            {act?.bizum_enabled && act.bizum_phone ? (
                              <div className="rounded-lg bg-white/90 dark:bg-slate-900 p-2.5 font-mono text-[11px] text-slate-700 dark:text-slate-300 border border-amber-300 dark:border-amber-800 flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <span className="block text-[10px] text-amber-600 dark:text-amber-400 font-sans font-bold">
                                    {t('studentPortal.directWorkshopBizum')}
                                  </span>
                                  <strong>{act.bizum_phone}</strong> ({act.bizum_concept || p.receiptNumber})
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleCopyBizum(act.bizum_phone!)}
                                  className="min-h-[44px] md:min-h-[32px] inline-flex items-center justify-center gap-1 rounded-lg border border-amber-300/80 dark:border-amber-700 bg-amber-50/80 dark:bg-amber-950/40 px-2.5 py-1.5 font-sans text-[11px] font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition shrink-0"
                                  title={t('studentPortal.copyBizumTooltip')}
                                >
                                  {copiedBizum ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                                  <span>{copiedBizum ? t('studentPortal.modal.copied') : t('studentPortal.modal.copy')}</span>
                                </button>
                              </div>
                            ) : officialBizum.isConfigured ? (
                              <div className="rounded-lg bg-white/80 dark:bg-slate-900/60 p-2.5 font-mono text-[11px] text-slate-700 dark:text-slate-300 border border-amber-200 dark:border-amber-800 flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  {t('studentPortal.associationBizumPrefix')} <strong>{officialBizum.phone}</strong> ({t('studentPortal.conceptPrefix')} {p.receiptNumber})
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleCopyBizum(officialBizum.phone)}
                                  className="min-h-[44px] md:min-h-[32px] inline-flex items-center justify-center gap-1 rounded-lg border border-amber-300/80 dark:border-amber-700 bg-amber-50/80 dark:bg-amber-950/40 px-2.5 py-1.5 font-sans text-[11px] font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition shrink-0"
                                  title={t('studentPortal.copyBizumTooltip')}
                                >
                                  {copiedBizum ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                                  <span>{copiedBizum ? t('studentPortal.modal.copied') : t('studentPortal.modal.copy')}</span>
                                </button>
                              </div>
                            ) : (
                              <div className="rounded-lg bg-white/80 dark:bg-slate-900/60 p-2.5 text-[11px] text-slate-600 dark:text-slate-300 border border-amber-200 dark:border-amber-800">
                                {t('studentPortal.associationBizumUnavailable')}
                              </div>
                            )}
                          </div>
                        )}

                        {renderPaymentMessagesThread(p.id)}

                        <div className="mt-3 pt-2.5 border-t border-slate-200/60 dark:border-slate-700/50 flex items-center justify-end">
                          {(() => {
                            const targetTeacher = teachers.find(
                              tch => tch.id === (act?.teacherId || p.collectedByTeacherId)
                            );
                            const btnLabel = !isPaid
                              ? targetTeacher?.name
                                ? t('studentPortal.paymentMessages.notifyPaymentNamedCta', {
                                    teacher: targetTeacher.name
                                  })
                                : t('studentPortal.paymentMessages.notifyPaymentCta')
                              : targetTeacher?.name
                              ? t('studentPortal.paymentMessages.sendToTeacherNamed', {
                                  teacher: targetTeacher.name
                                })
                              : t('studentPortal.paymentMessages.sendToTeacher');

                            return (
                              <button
                                type="button"
                                onClick={() => openPaymentMessageModal(p)}
                                className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/30 bg-indigo-50/80 dark:bg-indigo-950/30 px-3 py-2 md:py-1.5 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950/50 transition active:scale-95"
                              >
                                <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                                <span>{btnLabel}</span>
                              </button>
                            );
                          })()}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {otherPeriodUnsettled.length > 0 && (
                <div className="pt-3 space-y-2">
                  <h5 className="text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                    {t('studentPortal.otherPeriodsHeading', { count: otherPeriodUnsettled.length })}
                  </h5>
                  <div className="@container rounded-xl border border-amber-500/30 bg-amber-50/40 dark:bg-amber-950/15 overflow-hidden text-xs">
                    <div className="hidden @[680px]:grid @[680px]:grid-cols-[minmax(0,1.3fr)_82px_108px_82px_96px_108px] items-center gap-3 px-3.5 py-2 bg-amber-100/50 dark:bg-amber-950/40 border-b border-amber-500/20 text-[10px] font-bold uppercase tracking-wider text-amber-800/80 dark:text-amber-300/80">
                      <span>{t('common.columns.workshop')}</span>
                      <span>{t('common.columns.period')}</span>
                      <span>{t('common.columns.receipt')}</span>
                      <span className="text-right">{t('common.columns.amount')}</span>
                      <span>{t('common.columns.status')}</span>
                      <span className="text-right">{t('common.columns.action')}</span>
                    </div>
                    <div className="divide-y divide-amber-500/20">
                      {otherPeriodUnsettled.map(p => {
                        const statusLabel =
                          p.status === 'partial'
                            ? t('studentPortal.badges.partial')
                            : p.status === 'overdue'
                            ? t('studentPortal.badges.overdue')
                            : t('studentPortal.badges.pending');
                        const statusTextCls =
                          p.status === 'partial'
                            ? 'text-orange-700 dark:text-orange-300'
                            : p.status === 'overdue'
                            ? 'text-rose-700 dark:text-rose-300'
                            : 'text-amber-800 dark:text-amber-300';

                        return (
                          <div key={p.id} className="px-3 sm:px-3.5 py-2.5 space-y-2 hover:bg-amber-50/60 dark:hover:bg-amber-950/25 transition">
                            {/* Móvil: 2 líneas ordenadas */}
                            <div className="@[680px]:hidden space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-slate-900 dark:text-white break-words min-w-0 flex-1">
                                  {p.activityName} · <span className="font-mono text-[11px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums">{p.periodMonth}</span>
                                </span>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="font-extrabold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                                    {p.amount.toFixed(2)} €
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => openPaymentMessageModal(p)}
                                    className="min-h-[40px] inline-flex items-center justify-center gap-1 rounded-xl border border-indigo-500/30 bg-white dark:bg-slate-900 px-2.5 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 transition whitespace-nowrap"
                                    title={t('studentPortal.paymentMessages.sendToTeacher')}
                                  >
                                    <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                                    <span>{t('studentPortal.paymentMessages.sendShort')}</span>
                                  </button>
                                </div>
                              </div>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                <span className="font-mono">{p.receiptNumber}</span>
                                <span aria-hidden="true"> · </span>
                                <span className={`font-bold ${statusTextCls}`}>{statusLabel}</span>
                              </p>
                            </div>

                            {/* Escritorio */}
                            <div className="hidden @[680px]:grid @[680px]:grid-cols-[minmax(0,1.3fr)_82px_108px_82px_96px_108px] items-center gap-3">
                              <span className="font-bold text-slate-900 dark:text-white break-words min-w-0">
                                {p.activityName}
                              </span>
                              <span className="font-mono text-[11px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                                {p.periodMonth}
                              </span>
                              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 break-words min-w-0">
                                {p.receiptNumber}
                              </span>
                              <span className="font-extrabold text-slate-900 dark:text-white tabular-nums whitespace-nowrap text-right">
                                {p.amount.toFixed(2)} €
                              </span>
                              <span className={`text-[11px] font-bold whitespace-nowrap ${statusTextCls}`}>
                                {statusLabel}
                              </span>
                              <div className="flex items-center justify-end">
                                <button
                                  type="button"
                                  onClick={() => openPaymentMessageModal(p)}
                                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-indigo-500/30 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 transition whitespace-nowrap"
                                  title={t('studentPortal.paymentMessages.sendToTeacher')}
                                >
                                  <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                                  <span>{t('studentPortal.paymentMessages.sendShort')}</span>
                                </button>
                              </div>
                            </div>
                            {renderPaymentMessagesThread(p.id)}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Bloque 2: Histórico de pagos */}
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  {t('studentPortal.paymentHistoryTitle')}
                </h4>
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                  {myAllPaidPayments.length === 1
                    ? t('studentPortal.receiptSingular', { count: myAllPaidPayments.length })
                    : t('studentPortal.receiptPlural', { count: myAllPaidPayments.length })}
                </span>
              </div>

              {myAllPaidPayments.length === 0 ? (
                <div className="py-5 text-center text-xs text-slate-400 rounded-xl border border-dashed border-slate-200 dark:border-slate-800">
                  {t('studentPortal.noHistoricalPayments')}
                </div>
              ) : (
                <div className="@container rounded-xl border border-slate-200/80 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900 text-xs">
                  <div className="hidden @[720px]:grid @[720px]:grid-cols-[108px_minmax(0,1.3fr)_minmax(0,1.2fr)_84px_96px_100px] items-center gap-3 px-3.5 py-2 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200/80 dark:border-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    <span>{t('common.columns.receipt')}</span>
                    <span>{t('common.columns.workshopAndPeriod')}</span>
                    <span>{t('common.columns.dateAndMethod')}</span>
                    <span className="text-right">{t('common.columns.amount')}</span>
                    <span>{t('common.columns.status')}</span>
                    <span className="text-right">{t('common.columns.action')}</span>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {myAllPaidPayments.map(p => (
                      <div key={p.id} className="px-3 sm:px-3.5 py-2.5 space-y-2 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition">
                        {/* Móvil: 2 líneas limpias */}
                        <div className="@[720px]:hidden space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900 dark:text-white break-words min-w-0 flex-1">
                              {p.activityName} · <span className="tabular-nums text-slate-600 dark:text-slate-300">{p.periodMonth}</span>
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-extrabold text-sm text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                                {p.amount.toFixed(2)} €
                              </span>
                              <button
                                type="button"
                                onClick={() => openPaymentMessageModal(p)}
                                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 px-2.5 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/30 transition"
                                title={t('studentPortal.paymentMessages.sendToTeacher')}
                                aria-label={t('studentPortal.paymentMessages.sendToTeacher')}
                              >
                                <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                              </button>
                            </div>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums break-words">
                            <span className="font-mono text-emerald-600 dark:text-emerald-400 font-bold">
                              {p.receiptNumber}
                            </span>
                            <span aria-hidden="true"> · </span>
                            <span>
                              {t('studentPortal.historicalPaidOn', {
                                date: p.paymentDate || '',
                                method: getPaymentMethodLabel(p.paymentMethod, t),
                                teacherNote: p.collectedByTeacher ? t('studentPortal.collectedByTeacherNote') : ''
                              })}
                            </span>
                            <span aria-hidden="true"> · </span>
                            <span className="font-bold text-emerald-700 dark:text-emerald-300">
                              {t('studentPortal.settledBadge')}
                            </span>
                          </p>
                        </div>

                        {/* Escritorio */}
                        <div className="hidden @[720px]:grid @[720px]:grid-cols-[108px_minmax(0,1.3fr)_minmax(0,1.2fr)_84px_96px_100px] items-center gap-3">
                          <span className="font-mono text-emerald-600 dark:text-emerald-400 font-bold break-words min-w-0">
                            {p.receiptNumber}
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-white break-words min-w-0">
                            {p.activityName} · {p.periodMonth}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 break-words min-w-0">
                            {t('studentPortal.historicalPaidOn', {
                              date: p.paymentDate || '',
                              method: getPaymentMethodLabel(p.paymentMethod, t),
                              teacherNote: p.collectedByTeacher ? t('studentPortal.collectedByTeacherNote') : ''
                            })}
                          </span>
                          <span className="font-extrabold text-sm text-slate-900 dark:text-white tabular-nums whitespace-nowrap text-right">
                            {p.amount.toFixed(2)} €
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                            <CheckCircle2 className="h-3 w-3 shrink-0" />
                            <span>{t('studentPortal.settledBadge')}</span>
                          </span>
                          <div className="flex items-center justify-end">
                            <button
                              type="button"
                              onClick={() => openPaymentMessageModal(p)}
                              className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/30 transition whitespace-nowrap"
                              title={t('studentPortal.paymentMessages.sendToTeacher')}
                            >
                              <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                              <span>{t('studentPortal.paymentMessages.sendShort')}</span>
                            </button>
                          </div>
                        </div>
                        {renderPaymentMessagesThread(p.id)}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* SECCIÓN 3: Notas y comunicados en carrusel horizontal */}
      <NewsCarouselSection compact />

      {/* Modal / Ficha Informativa "Ficha de la Actividad" unificada */}
      <ActivityDetailModal
        activity={
          selectedActivityForModal
            ? activities.find(a => a.id === selectedActivityForModal.id) || selectedActivityForModal
            : null
        }
        studentOverride={currentStudent ?? null}
        onClose={() => setSelectedActivityForModal(null)}
      />

      {/* Modal para avisar o solicitar ausencia a una clase */}
      {absenceActivity && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleConfirmReportAbsence}
            className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-3">
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-xl shrink-0 ${
                    isTargetAbsenceClosedOrPast
                      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                      : 'bg-sky-500/10 text-sky-600 dark:text-sky-400'
                  }`}
                >
                  <CalendarX2 className="h-5 w-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    {isTargetAbsenceClosedOrPast
                      ? t('studentPortal.absenceModal.requestTitle')
                      : t('studentPortal.absenceModal.title')}
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {absenceActivity.name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAbsenceActivity(null)}
                className="min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:p-1.5 inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isTargetAbsenceClosedOrPast && (
              <div className="rounded-xl border border-amber-500/35 bg-amber-50/80 dark:bg-amber-950/30 p-3 text-[11px] font-medium text-amber-800 dark:text-amber-200 flex items-start gap-2 leading-relaxed">
                <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <span>{t('studentPortal.absenceModal.closedOrPastNotice')}</span>
              </div>
            )}

            {absenceModalSessions.length > 0 && (
              <div className="space-y-1.5">
                <span className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  {t('studentPortal.absenceModal.suggestedDatesLabel')}
                </span>
                <div className="grid grid-cols-2 gap-1.5 max-h-48 overflow-y-auto pr-0.5">
                  {absenceModalSessions.map(item => {
                    const isSelected = absenceDate === item.dateStr;
                    const isSlotClosed = isClassSessionClosed(sessions, absenceActivity.id, item.dateStr);
                    const isSlotClosedOrPast =
                      isSlotClosed ||
                      isClassSessionClosedOrPast({
                        activity: absenceActivity,
                        sessionDate: item.dateStr,
                        sessions
                      });
                    return (
                      <button
                        key={item.dateStr}
                        ref={isSelected ? selectedSessionBtnRef : undefined}
                        type="button"
                        onClick={() => setAbsenceDate(item.dateStr)}
                        className={`h-12 w-full min-w-0 flex items-center gap-2 rounded-xl border px-2.5 text-left transition active:scale-[0.98] ${
                          isSelected
                            ? isSlotClosedOrPast
                              ? 'border-amber-500 bg-amber-600 text-white shadow-xs'
                              : 'border-sky-500 bg-sky-600 text-white shadow-xs'
                            : isSlotClosedOrPast
                            ? 'border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/50 text-slate-600 dark:text-slate-300 hover:border-amber-400'
                            : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:border-sky-400'
                        }`}
                      >
                        <Calendar className="h-3.5 w-3.5 shrink-0 opacity-85" />
                        <div className="min-w-0 flex-1">
                          <span className="block text-[11px] font-bold leading-tight truncate tabular-nums">
                            {item.dateLine}
                          </span>
                          <span
                            className={`block text-[10px] leading-tight truncate tabular-nums ${
                              isSelected
                                ? isSlotClosedOrPast
                                  ? 'text-amber-100'
                                  : 'text-sky-100'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {item.timeLine}
                            {isSlotClosed
                              ? ` · ${t('studentPortal.absenceModal.slotClosedTag')}`
                              : isSlotClosedOrPast
                              ? ` · ${t('studentPortal.absenceModal.slotPastTag')}`
                              : ''}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                {t('studentPortal.absenceModal.dateLabel')}
              </label>
              <input
                type="date"
                required
                value={absenceDate}
                onChange={e => setAbsenceDate(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white focus:outline-sky-500"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                {t('studentPortal.absenceModal.reasonLabel')}
              </label>
              <textarea
                rows={2}
                value={absenceReason}
                onChange={e => setAbsenceReason(e.target.value)}
                placeholder={t('studentPortal.absenceModal.reasonPlaceholder')}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-sky-500 resize-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isReportingAbsence}
                onClick={() => {
                  setAbsenceActivity(null);
                  setAbsenceReason('');
                }}
                className="min-h-[44px] md:min-h-0 rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-50"
              >
                {t('studentPortal.absenceModal.cancel')}
              </button>
              <button
                type="submit"
                disabled={isReportingAbsence || !absenceDate}
                className={`min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white transition disabled:opacity-60 ${
                  isTargetAbsenceClosedOrPast
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-sky-600 hover:bg-sky-700'
                }`}
              >
                {isReportingAbsence && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>
                  {isReportingAbsence
                    ? t('studentPortal.absenceModal.submitting')
                    : isTargetAbsenceClosedOrPast
                    ? t('studentPortal.absenceModal.submitRequest')
                    : t('studentPortal.absenceModal.submit')}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal para enviar mensaje al profesor sobre una cuota */}
      {paymentMessageTarget && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => !isSendingPaymentMsg && setPaymentMessageTarget(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
        >
          <form
            onClick={e => e.stopPropagation()}
            onSubmit={handleSubmitPaymentMessage}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 shrink-0">
                  <MessageSquare className="h-5 w-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    {t('studentPortal.paymentMessageModal.title')}
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {paymentMessageTarget.payment.activityName} · {paymentMessageTarget.payment.periodMonth} ·{' '}
                    <strong>{paymentMessageTarget.payment.amount.toFixed(2)} €</strong>
                  </p>
                  <p className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 mt-0.5">
                    {t('studentPortal.paymentMessageModal.recipientLabel', {
                      teacher:
                        paymentMessageTarget.teacherName ||
                        t('studentPortal.paymentMessageModal.paidToTeacherFallback')
                    })}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isSendingPaymentMsg}
                onClick={() => setPaymentMessageTarget(null)}
                className="min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:p-1.5 inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <span className="block text-[11px] font-bold text-slate-700 dark:text-slate-200">
                {t('studentPortal.paymentMessageModal.alreadyPaidQuestion')}
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setMsgReportedPaid(true)}
                  className={`min-h-[44px] md:min-h-0 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                    msgReportedPaid
                      ? 'border-emerald-500 bg-emerald-600 text-white shadow-xs'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {t('studentPortal.paymentMessageModal.optionAlreadyPaid')}
                </button>
                <button
                  type="button"
                  onClick={() => setMsgReportedPaid(false)}
                  className={`min-h-[44px] md:min-h-0 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                    !msgReportedPaid
                      ? 'border-indigo-500 bg-indigo-600 text-white shadow-xs'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {t('studentPortal.paymentMessageModal.optionInquiry')}
                </button>
              </div>
            </div>

            {msgReportedPaid && (
              <div className="space-y-3 rounded-xl border border-emerald-500/25 bg-emerald-50/40 dark:bg-emerald-950/20 p-3">
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-bold text-slate-700 dark:text-slate-200">
                    {t('studentPortal.paymentMessageModal.paidToQuestion')}
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setMsgPaidToType('teacher')}
                      className={`min-h-[40px] md:min-h-0 rounded-lg border px-2 py-1.5 text-[11px] font-bold transition ${
                        msgPaidToType === 'teacher'
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {t('studentPortal.paymentMessageModal.paidToTeacher')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setMsgPaidToType('association')}
                      className={`min-h-[40px] md:min-h-0 rounded-lg border px-2 py-1.5 text-[11px] font-bold transition ${
                        msgPaidToType === 'association'
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {t('studentPortal.paymentMessageModal.paidToAssociation')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setMsgPaidToType('other')}
                      className={`min-h-[40px] md:min-h-0 rounded-lg border px-2 py-1.5 text-[11px] font-bold transition ${
                        msgPaidToType === 'other'
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {t('studentPortal.paymentMessageModal.paidToOther')}
                    </button>
                  </div>
                </div>

                {msgPaidToType === 'teacher' && paymentMessageTarget.teacherName && (
                  <p className="text-[11px] text-emerald-800 dark:text-emerald-300 font-medium">
                    {t('studentPortal.paymentMessageModal.paidToSelectedTeacher', {
                      teacher: paymentMessageTarget.teacherName
                    })}
                  </p>
                )}

                {msgPaidToType === 'other' && (
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      {t('studentPortal.paymentMessageModal.otherRecipientLabel')}
                    </label>
                    <input
                      type="text"
                      required
                      value={msgPaidToCustomName}
                      onChange={e => setMsgPaidToCustomName(e.target.value)}
                      placeholder={t('studentPortal.paymentMessageModal.otherRecipientPlaceholder')}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-emerald-500"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    {t('studentPortal.paymentMessageModal.methodLabel')}
                  </label>
                  <select
                    value={msgPaymentMethod}
                    onChange={e => setMsgPaymentMethod(e.target.value as PaymentMethod)}
                    className="w-full min-h-[40px] md:min-h-0 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white focus:outline-emerald-500"
                  >
                    <option value="cash">{t('common.paymentMethods.cash')}</option>
                    <option value="bizum">{t('common.paymentMethods.bizum')}</option>
                    <option value="transfer">{t('common.paymentMethods.transfer')}</option>
                    <option value="card">{t('common.paymentMethods.cardDebitCredit')}</option>
                  </select>
                </div>
              </div>
            )}

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                {msgReportedPaid
                  ? t('studentPortal.paymentMessageModal.noteOptionalLabel')
                  : t('studentPortal.paymentMessageModal.noteRequiredLabel')}
              </label>
              <textarea
                rows={3}
                required={!msgReportedPaid}
                value={msgBody}
                onChange={e => {
                  setMsgBody(e.target.value);
                  if (paymentMessageModalError) setPaymentMessageModalError(null);
                }}
                placeholder={
                  msgReportedPaid
                    ? t('studentPortal.paymentMessageModal.notePaidPlaceholder')
                    : t('studentPortal.paymentMessageModal.noteInquiryPlaceholder')
                }
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-indigo-500 resize-none"
              />
            </div>

            {paymentMessageModalError && (
              <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                {paymentMessageModalError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isSendingPaymentMsg}
                onClick={() => setPaymentMessageTarget(null)}
                className="min-h-[44px] md:min-h-0 rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-50"
              >
                {t('studentPortal.paymentMessageModal.cancel')}
              </button>
              <button
                type="submit"
                disabled={isSendingPaymentMsg}
                className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 transition disabled:opacity-60"
              >
                {isSendingPaymentMsg ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                <span>
                  {isSendingPaymentMsg
                    ? t('studentPortal.paymentMessageModal.sending')
                    : t('studentPortal.paymentMessageModal.send')}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
