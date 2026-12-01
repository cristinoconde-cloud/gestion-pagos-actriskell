import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  Lock,
  MapPin,
  Save,
  Unlock,
  UserCheck,
  Users,
  UserX,
  X
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useAcademyData } from '../context/AcademyDataContext';
import { useFinance } from '../context/FinanceContext';
import {
  doesScheduleEntryMatchDay,
  findNearestUpcomingClassDate,
  findSessionForActivityDate,
  getActivitySessionDates,
  getScheduleDurationMinutesForDate,
  parseIsoDateLocal
} from '../lib/absences';
import { getMadridDateIso } from '../lib/date';
import { createTranslator } from '../lib/i18n';
import { Activity, SessionAttendanceRecord, UserRole } from '../types';

interface QuickSessionModalProps {
  isOpen: boolean;
  onClose: () => void;
  activity: Activity | null;
  initialScheduleLabel?: string;
  initialDate?: string;
  onOpenClassControl?: (activityId: string, date: string) => void;
}

export const QuickSessionModal: React.FC<QuickSessionModalProps> = ({
  isOpen,
  onClose,
  activity,
  initialScheduleLabel,
  initialDate,
  onOpenClassControl
}) => {
  const { currentRole, currentTeacherId, language } = useAuth();
  const {
    teachers,
    students,
    sessions,
    studentAbsences,
    addClassSession,
    closeClassSession,
    reopenClassSession
  } = useAcademyData();
  const { payments } = useFinance();

  const t = useMemo(() => createTranslator(language), [language]);
  const todayStr = useMemo(() => getMadridDateIso(), []);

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

  const activitySessions = useMemo(
    () => (activity ? sessions.filter(s => s.activityId === activity.id) : []),
    [sessions, activity]
  );

  const enrolledStudents = useMemo(() => {
    if (!activity) return [];
    return students
      .filter(
        st =>
          st.status !== 'inactive' &&
          st.status !== 'pending_validation' &&
          st.activities.some(
            enr =>
              enr.activityId === activity.id &&
              enr.active !== false &&
              enr.status !== 'pending' &&
              enr.status !== 'pending_enrollment' &&
              enr.status !== 'rejected' &&
              enr.status !== 'inactive'
          )
      )
      .sort((a, b) => a.name.localeCompare(b.name, language === 'en' ? 'en' : 'es'));
  }, [students, activity, language]);

  const dateOptions = useMemo(() => {
    if (!activity) return [];
    return getActivitySessionDates({
      activity,
      startDateCandidates: [
        activity.startDate,
        activity.createdAt,
        ...enrolledStudents.map(
          st => st.activities.find(e => e.activityId === activity.id)?.enrolledSince
        )
      ],
      recordedSessions: activitySessions.map(s => ({ date: s.date, isClosed: s.isClosed })),
      dayNamesShort,
      todayStr,
      pastDays: 35,
      futureDays: 28
    });
  }, [activity, enrolledStudents, activitySessions, dayNamesShort, todayStr]);

  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [durationMinutes, setDurationMinutes] = useState<number>(75);
  const [topic, setTopic] = useState<string>('');
  const [roomOverride, setRoomOverride] = useState<string>('');
  const [sessionNotice, setSessionNotice] = useState<string>('');
  const [attendanceMap, setAttendanceMap] = useState<Record<string, 'present' | 'absent' | 'partial'>>({});
  const [reopenMode, setReopenMode] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !activity) return;

    let resolvedDate = initialDate ? initialDate.slice(0, 10) : '';
    if (!resolvedDate && initialScheduleLabel) {
      const matchingDayOptions = dateOptions.filter(opt => {
        const parsed = parseIsoDateLocal(opt.dateStr);
        return parsed ? doesScheduleEntryMatchDay(initialScheduleLabel, parsed.getDay()) : false;
      });
      if (matchingDayOptions.length > 0) {
        const todayMatch = matchingDayOptions.find(opt => opt.dateStr === todayStr);
        const pastOrToday = matchingDayOptions.filter(opt => opt.dateStr <= todayStr);
        const upcomingMatch = matchingDayOptions.find(opt => opt.dateStr >= todayStr);
        resolvedDate =
          todayMatch?.dateStr ||
          upcomingMatch?.dateStr ||
          pastOrToday[pastOrToday.length - 1]?.dateStr ||
          matchingDayOptions[0].dateStr;
      }
    }
    if (!resolvedDate) {
      resolvedDate = findNearestUpcomingClassDate(dateOptions, todayStr);
    }

    setSelectedDate(resolvedDate || todayStr);
    setReopenMode(false);
    setReopenReason('');
    setFeedbackMsg(null);
    setErrorMsg(null);
  }, [isOpen, activity?.id, initialScheduleLabel, initialDate]);

  const matchingSession = useMemo(() => {
    if (!activity) return undefined;
    return findSessionForActivityDate(sessions, activity.id, selectedDate);
  }, [sessions, activity, selectedDate]);

  const absencesForDate = useMemo(() => {
    const map = new Map<string, string>();
    if (!activity) return map;
    for (const abs of studentAbsences) {
      if (
        abs.activityId === activity.id &&
        abs.sessionDate?.slice(0, 10) === selectedDate &&
        abs.status !== 'cancelled' &&
        abs.status !== 'rejected'
      ) {
        map.set(abs.studentId, abs.status);
      }
    }
    return map;
  }, [studentAbsences, activity, selectedDate]);

  useEffect(() => {
    if (!isOpen || !activity) return;
    if (matchingSession) {
      setDurationMinutes(
        matchingSession.durationMinutes || getScheduleDurationMinutesForDate(activity, selectedDate)
      );
      setTopic(matchingSession.topic || '');
      setRoomOverride(matchingSession.roomOverride || '');
      setSessionNotice(matchingSession.sessionNotice || '');
    } else {
      setDurationMinutes(getScheduleDurationMinutesForDate(activity, selectedDate));
      setTopic('');
      setRoomOverride('');
      setSessionNotice('');
    }

    const nextMap: Record<string, 'present' | 'absent' | 'partial'> = {};
    for (const st of enrolledStudents) {
      const existingRec = matchingSession?.attendanceRecords?.find(r => r.studentId === st.id);
      if (existingRec) {
        nextMap[st.id] = existingRec.attendance;
      } else if (absencesForDate.has(st.id)) {
        nextMap[st.id] = 'absent';
      } else {
        nextMap[st.id] = 'present';
      }
    }
    setAttendanceMap(nextMap);
    setReopenMode(false);
    setReopenReason('');
    setErrorMsg(null);
  }, [isOpen, activity?.id, selectedDate, matchingSession?.id, matchingSession?.isClosed]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  if (!isOpen || !activity) return null;

  const isClosed = Boolean(matchingSession?.isClosed);
  const resolvedTeacherId =
    matchingSession?.teacherId || activity.teacherId || currentTeacherId || teachers[0]?.id || '';
  const teacherName =
    teachers.find(tc => tc.id === resolvedTeacherId)?.name || t('activitiesView.noTeacher');

  const isMonthly = activity.billingMode === 'monthly';
  const sessionMonth = selectedDate.slice(0, 7);

  const buildAttendanceRecords = (): SessionAttendanceRecord[] => {
    return enrolledStudents.map(st => {
      const existingRec = matchingSession?.attendanceRecords?.find(r => r.studentId === st.id);
      const matchedPayment = payments.find(
        p =>
          p.studentId === st.id &&
          p.activityId === activity.id &&
          (p.status === 'paid' || p.status === 'partial') &&
          (isMonthly
            ? p.periodMonth === sessionMonth
            : p.paymentDate?.slice(0, 10) === selectedDate)
      );
      return {
        studentId: st.id,
        studentName: st.name,
        attendance: attendanceMap[st.id] || 'present',
        paid: Boolean(matchedPayment || existingRec?.paid),
        paidAmount: matchedPayment?.amount ?? existingRec?.paidAmount,
        paymentMethod: matchedPayment?.paymentMethod || existingRec?.paymentMethod || 'cash',
        paymentId: matchedPayment?.id || existingRec?.paymentId
      };
    });
  };

  const handleSaveOrOpenSession = async () => {
    if (isClosed || isSubmitting) return;
    if (!resolvedTeacherId) {
      setErrorMsg(t('quickSessionModal.missingTeacherError'));
      return;
    }
    setIsSubmitting(true);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const attendanceRecords = buildAttendanceRecords();
      const attendeesCount = attendanceRecords.filter(r => r.attendance !== 'absent').length;
      const res = await addClassSession({
        activityId: activity.id,
        teacherId: resolvedTeacherId,
        date: selectedDate,
        attendeesCount,
        durationMinutes: Math.max(15, Number(durationMinutes) || 75),
        topic: topic.trim(),
        roomOverride: roomOverride.trim(),
        sessionNotice: sessionNotice.trim(),
        isClosed: false,
        attendanceRecords
      });
      if (!res.success) {
        setErrorMsg(res.error || t('quickSessionModal.saveError'));
        return;
      }
      setFeedbackMsg(
        matchingSession
          ? t('quickSessionModal.updatedSuccess')
          : t('quickSessionModal.openedSuccess')
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCloseSession = async () => {
    if (isClosed || isSubmitting) return;
    if (!resolvedTeacherId) {
      setErrorMsg(t('quickSessionModal.missingTeacherError'));
      return;
    }
    setIsSubmitting(true);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const attendanceRecords = buildAttendanceRecords();
      const attendeesCount = attendanceRecords.filter(r => r.attendance !== 'absent').length;
      const res = await closeClassSession({
        sessionId: matchingSession?.id,
        activityId: activity.id,
        teacherId: resolvedTeacherId,
        date: selectedDate,
        attendeesCount,
        durationMinutes: Math.max(15, Number(durationMinutes) || 75),
        topic: topic.trim(),
        roomOverride: roomOverride.trim(),
        sessionNotice: sessionNotice.trim(),
        attendanceRecords,
        closedBy: currentRole === UserRole.Admin ? 'administrador' : 'profesor'
      });
      if (!res.success) {
        setErrorMsg(res.error || t('quickSessionModal.closeError'));
        return;
      }
      setFeedbackMsg(t('quickSessionModal.closedSuccess'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReopenSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isClosed || isSubmitting) return;
    const trimmedReason = reopenReason.trim();
    if (!trimmedReason) {
      setErrorMsg(t('quickSessionModal.reopenReasonRequired'));
      return;
    }
    setIsSubmitting(true);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const res = await reopenClassSession({
        sessionId: matchingSession?.id,
        activityId: activity.id,
        teacherId: resolvedTeacherId,
        date: selectedDate,
        reason: trimmedReason,
        reopenedBy: currentRole === UserRole.Admin ? 'administrador' : 'profesor'
      });
      if (!res.success) {
        setErrorMsg(res.error || t('quickSessionModal.reopenError'));
        return;
      }
      setReopenMode(false);
      setReopenReason('');
      setFeedbackMsg(t('quickSessionModal.reopenedSuccess'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const presentCount = enrolledStudents.filter(
    st => (attendanceMap[st.id] || 'present') !== 'absent'
  ).length;

  const filteredDateChips = (() => {
    if (!initialScheduleLabel) return dateOptions.slice(-8);
    const matched = dateOptions.filter(opt => {
      const parsed = parseIsoDateLocal(opt.dateStr);
      return parsed ? doesScheduleEntryMatchDay(initialScheduleLabel, parsed.getDay()) : false;
    });
    return (matched.length > 0 ? matched : dateOptions).slice(-8);
  })();

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4 backdrop-blur-xs"
      onClick={() => {
        if (!isSubmitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-session-modal-title"
        onClick={e => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[92dvh] sm:max-h-[90dvh] flex flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl"
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs px-5 py-3.5 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <h3
                id="quick-session-modal-title"
                className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate"
              >
                {activity.name}
              </h3>
              {isClosed ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                  <Lock className="h-3 w-3 shrink-0" />
                  {t('quickSessionModal.statusClosed')}
                </span>
              ) : matchingSession ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-3 w-3 shrink-0" />
                  {t('quickSessionModal.statusOpen')}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                  <Clock className="h-3 w-3 shrink-0" />
                  {t('quickSessionModal.statusUnregistered')}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {initialScheduleLabel ? `${initialScheduleLabel} · ` : ''}
              {activity.room} · {teacherName}
            </p>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label={t('quickSessionModal.close')}
            className="flex h-11 w-11 md:h-10 md:w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 shrink-0 touch-manipulation active:scale-95"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain p-5 space-y-4">
          {/* Selector rápido de fecha */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="quick-session-date-input"
                className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5"
              >
                <Calendar className="h-3.5 w-3.5 text-indigo-500" />
                {t('quickSessionModal.dateLabel')}
              </label>
              <input
                id="quick-session-date-input"
                type="date"
                value={selectedDate}
                onChange={e => setSelectedDate(e.target.value)}
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-base sm:text-xs font-semibold tabular-nums text-slate-900 dark:text-white"
              />
            </div>

            {filteredDateChips.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {filteredDateChips.map(opt => {
                  const isSelected = opt.dateStr === selectedDate;
                  return (
                    <button
                      key={opt.dateStr}
                      type="button"
                      onClick={() => setSelectedDate(opt.dateStr)}
                      className={`inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-xl border px-3 sm:px-2.5 py-1.5 text-[11px] font-semibold tabular-nums transition touch-manipulation ${
                        isSelected
                          ? 'border-indigo-600 bg-indigo-600 text-white shadow-xs'
                          : opt.isClosed
                          ? 'border-amber-300 bg-amber-50/70 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-300'
                          : opt.hasRecordedSession
                          ? 'border-emerald-300 bg-emerald-50/70 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/30 dark:text-emerald-300'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300'
                      }`}
                    >
                      <span>{opt.dateLine}</span>
                      {opt.isClosed ? (
                        <Lock className="h-3 w-3 opacity-80" />
                      ) : opt.hasRecordedSession ? (
                        <Check className="h-3 w-3 opacity-80" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {feedbackMsg && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-2.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              <span>{feedbackMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {isClosed && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-50/80 dark:bg-amber-950/25 p-3.5 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="text-xs text-amber-900 dark:text-amber-200">
                  <strong className="block">{t('quickSessionModal.closedBannerTitle')}</strong>
                  <span>{t('quickSessionModal.closedBannerBody')}</span>
                </div>
                {!reopenMode && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => setReopenMode(true)}
                    className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-100/60 transition shrink-0"
                  >
                    <Unlock className="h-3.5 w-3.5" />
                    <span>{t('quickSessionModal.reopenButton')}</span>
                  </button>
                )}
              </div>

              {reopenMode && (
                <form onSubmit={handleReopenSession} className="space-y-2 pt-1 border-t border-amber-500/20">
                  <label className="block text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                    {t('quickSessionModal.reopenReasonLabel')}
                  </label>
                  <input
                    type="text"
                    required
                    value={reopenReason}
                    onChange={e => setReopenReason(e.target.value)}
                    placeholder={t('quickSessionModal.reopenReasonPlaceholder')}
                    className="w-full rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 px-3 py-2 text-base sm:text-xs text-slate-900 dark:text-white"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => {
                        setReopenMode(false);
                        setReopenReason('');
                      }}
                      className="min-h-[40px] sm:min-h-0 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      {t('quickSessionModal.cancel')}
                    </button>
                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-xl bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50"
                    >
                      {isSubmitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Unlock className="h-3.5 w-3.5" />}
                      <span>{t('quickSessionModal.confirmReopen')}</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* Duración, Tema y cambios puntuales */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('quickSessionModal.durationLabel')}
              </label>
              <input
                type="number"
                min={15}
                max={480}
                step={5}
                disabled={isClosed || isSubmitting}
                value={durationMinutes}
                onChange={e => setDurationMinutes(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-base sm:text-xs font-bold tabular-nums text-slate-900 dark:text-white disabled:opacity-60"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('quickSessionModal.topicLabel')}
              </label>
              <input
                type="text"
                disabled={isClosed || isSubmitting}
                value={topic}
                onChange={e => setTopic(e.target.value)}
                placeholder={t('quickSessionModal.topicPlaceholder')}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-base sm:text-xs text-slate-900 dark:text-white disabled:opacity-60"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1">
                <MapPin className="h-3 w-3 text-amber-500 shrink-0" />
                <span>{t('teacherPortal.classControl.roomOverrideLabel')}</span>
              </label>
              <input
                type="text"
                disabled={isClosed || isSubmitting}
                value={roomOverride}
                onChange={e => setRoomOverride(e.target.value)}
                placeholder={t('teacherPortal.classControl.roomOverridePlaceholder', {
                  room: activity.room || t('studentPortal.noRoom')
                })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-base sm:text-xs text-slate-900 dark:text-white disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('teacherPortal.classControl.sessionNoticeLabel')}
              </label>
              <input
                type="text"
                disabled={isClosed || isSubmitting}
                value={sessionNotice}
                onChange={e => setSessionNotice(e.target.value)}
                placeholder={t('teacherPortal.classControl.sessionNoticePlaceholder')}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-base sm:text-xs text-slate-900 dark:text-white disabled:opacity-60"
              />
            </div>
          </div>

          {/* Asistencia rápida */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/30 overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-800/50">
              <span className="text-xs font-bold tabular-nums text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-indigo-500" />
                {t('quickSessionModal.attendanceHeader', {
                  present: presentCount,
                  total: enrolledStudents.length
                })}
              </span>
              {!isClosed && enrolledStudents.length > 0 && (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => {
                    const next: Record<string, 'present' | 'absent' | 'partial'> = {};
                    enrolledStudents.forEach(st => {
                      next[st.id] = 'present';
                    });
                    setAttendanceMap(next);
                  }}
                  className="min-h-[38px] sm:min-h-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 touch-manipulation"
                >
                  {t('quickSessionModal.markAllPresent')}
                </button>
              )}
            </div>

            {enrolledStudents.length === 0 ? (
              <p className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                {t('quickSessionModal.noStudents')}
              </p>
            ) : (
              <div className="divide-y divide-slate-200/80 dark:divide-slate-800 max-h-56 overflow-y-auto bg-white dark:bg-slate-900">
                {enrolledStudents.map(st => {
                  const status = attendanceMap[st.id] || 'present';
                  const hasAbsenceNotice = absencesForDate.has(st.id);
                  return (
                    <div
                      key={st.id}
                      className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs"
                    >
                      <div className="min-w-0 flex items-center gap-1.5">
                        <span className="font-semibold text-slate-900 dark:text-white truncate">
                          {st.name}
                        </span>
                        {hasAbsenceNotice && (
                          <span className="text-[11px] font-bold text-sky-700 dark:text-sky-300 shrink-0">
                            · {t('quickSessionModal.absenceNoticedTag')}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={isClosed || isSubmitting}
                          onClick={() =>
                            setAttendanceMap(prev => ({ ...prev, [st.id]: 'present' }))
                          }
                          className={`inline-flex min-h-[42px] sm:min-h-[34px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition disabled:opacity-55 touch-manipulation ${
                            status !== 'absent'
                              ? 'border-emerald-600 bg-emerald-600 text-white'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <UserCheck className="h-3 w-3" />
                          <span>{t('quickSessionModal.present')}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isClosed || isSubmitting}
                          onClick={() =>
                            setAttendanceMap(prev => ({ ...prev, [st.id]: 'absent' }))
                          }
                          className={`inline-flex min-h-[42px] sm:min-h-[34px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition disabled:opacity-55 touch-manipulation ${
                            status === 'absent'
                              ? 'border-rose-600 bg-rose-600 text-white'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <UserX className="h-3 w-3" />
                          <span>{t('quickSessionModal.absent')}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/95 dark:bg-slate-900/95 backdrop-blur-xs px-5 py-3 shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div>
            {onOpenClassControl && (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  onOpenClassControl(activity.id, selectedDate);
                  onClose();
                }}
                className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl border border-indigo-300 dark:border-indigo-700 bg-indigo-50/70 dark:bg-indigo-950/30 px-3 py-2 text-xs font-bold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/70 transition touch-manipulation"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>{t('quickSessionModal.goToClassControl')}</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 ml-auto">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="min-h-[44px] sm:min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 touch-manipulation"
            >
              {t('quickSessionModal.close')}
            </button>
            {!isClosed && (
              <>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => void handleSaveOrOpenSession()}
                  className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 transition disabled:opacity-50 touch-manipulation"
                >
                  {isSubmitting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {matchingSession
                      ? t('quickSessionModal.saveChanges')
                      : t('quickSessionModal.openClassButton')}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => void handleCloseSession()}
                  className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-bold text-white hover:bg-amber-700 transition disabled:opacity-50 touch-manipulation"
                >
                  {isSubmitting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Lock className="h-3.5 w-3.5" />
                  )}
                  <span>{t('quickSessionModal.closeClassButton')}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
