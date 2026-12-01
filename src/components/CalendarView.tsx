import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { useAcademyData } from '../context/AcademyDataContext';
import { useModeration } from '../context/ModerationContext';
import {
  Activity,
  CalendarEventItem,
  StudentAbsence,
  UserRole
} from '../types';
import { createTranslator } from '../lib/i18n';
import {
  canStudentCancelAbsence,
  doesScheduleEntryMatchDay,
  findSessionForActivityDate,
  formatMinutesToHHMM,
  isClassSessionClosedOrPast,
  parseScheduleTimeRange
} from '../lib/absences';
import {
  Calendar as CalendarIcon,
  CalendarX2,
  Clock,
  MapPin,
  User,
  Plus,
  ChevronLeft,
  ChevronRight,
  Info,
  Send,
  MessageCircle,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Lock,
  GraduationCap,
  X
} from 'lucide-react';
import { ActivityDetailModal } from './ActivityDetailModal';
import { ClassParticipantsTrigger } from './ClassParticipantsTrigger';
import { QuickSessionModal } from './QuickSessionModal';
import { getMadridDateIso, MADRID_TIMEZONE } from '../lib/date';
import { buildWhatsappHref } from '../lib/phone';
import { resolveActivityDefaultFee } from '../lib/billing';
import { resolveCurrentTeacher } from '../lib/teacherUtils';

interface CalendarViewProps {
  onOpenAddSession?: () => void;
  onNavigateToActivities?: () => void;
  onOpenClassControl?: (activityId: string, date: string) => void;
}

const toMadridIsoDate = getMadridDateIso;

function getMadridTodayDate(): Date {
  const todayIso = getMadridDateIso();
  const [ty, tm, td] = todayIso.split('-').map(Number);
  return new Date(ty, tm - 1, td, 12, 0, 0);
}

function getMondayIndex(dateObj: Date): number {
  return (dateObj.getDay() + 6) % 7;
}

export const CalendarView: React.FC<CalendarViewProps> = ({
  onOpenAddSession,
  onNavigateToActivities,
  onOpenClassControl
}) => {
  const { currentRole, currentTeacherId, currentStudentId, currentUser, language } = useAuth();
  const { activities, teachers, sessions, students, studentAbsences } = useAcademyData();
  const {
    requestActivityEnrollment,
    cancelActivityEnrollmentRequest,
    reportStudentAbsence,
    cancelStudentAbsence
  } = useModeration();
  const t = useCallback(createTranslator(language), [language]);

  const currentTeacher = useMemo(
    () =>
      resolveCurrentTeacher({
        currentRole,
        currentUser,
        currentTeacherId,
        teachers
      }),
    [currentRole, currentUser, currentTeacherId, teachers]
  );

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

  const isStudent = currentRole === UserRole.Alumno;
  const isSocio = currentRole === UserRole.Socio;
  const isUnion = currentRole === UserRole.Hibrido;
  const canFilterByMyClasses =
    currentRole === UserRole.Alumno ||
    currentRole === UserRole.Monitor ||
    currentRole === UserRole.Hibrido;
  const [calendarScope, setCalendarScope] = useState<'mine' | 'all'>(() =>
    currentRole === UserRole.Alumno ||
    currentRole === UserRole.Monitor ||
    currentRole === UserRole.Hibrido
      ? 'mine'
      : 'all'
  );

  useEffect(() => {
    setCalendarScope(canFilterByMyClasses ? 'mine' : 'all');
  }, [canFilterByMyClasses]);

  const myScopedActivityIds = useMemo(() => {
    const ids = new Set<string>();
    if (
      (currentRole === UserRole.Alumno || currentRole === UserRole.Hibrido) &&
      currentStudent
    ) {
      currentStudent.activities.forEach(enr => {
        if (enr.active !== false && enr.status !== 'inactive' && enr.status !== 'rejected') {
          ids.add(enr.activityId);
        }
      });
    }
    if (
      (currentRole === UserRole.Monitor || currentRole === UserRole.Hibrido) &&
      currentTeacher
    ) {
      activities.forEach(act => {
        if (act.teacherId === currentTeacher.id) {
          ids.add(act.id);
        }
      });
    }
    return ids;
  }, [currentRole, currentStudent, currentTeacher, activities]);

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
  const [loadingByActivity, setLoadingByActivity] = useState<Record<string, boolean>>({});
  const [statusOverrideByActivity, setStatusOverrideByActivity] = useState<
    Record<string, 'pending_enrollment' | null>
  >({});
  const [selectedActivityForModal, setSelectedActivityForModal] = useState<Activity | null>(null);
  const [quickSessionTarget, setQuickSessionTarget] = useState<{
    activity: Activity;
    date: string;
    scheduleLabel?: string;
  } | null>(null);
  const [absenceModalActivity, setAbsenceModalActivity] = useState<Activity | null>(null);
  const [absenceDate, setAbsenceDate] = useState<string>('');
  const [absenceReason, setAbsenceReason] = useState<string>('');
  const [isReportingAbsence, setIsReportingAbsence] = useState(false);
  const [cancellingAbsenceId, setCancellingAbsenceId] = useState<string | null>(null);
  const resolvedStudentIdsRef = useRef<Record<string, string>>({});
  const currentStudentRef = useRef(currentStudent);
  currentStudentRef.current = currentStudent;
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      timersRef.current.forEach(id => window.clearTimeout(id));
      timersRef.current = [];
    };
  }, []);

  const scheduleFeedbackClear = useCallback((ms: number) => {
    const id = window.setTimeout(() => {
      setFeedbackMsg(null);
      timersRef.current = timersRef.current.filter(tId => tId !== id);
    }, ms);
    timersRef.current.push(id);
  }, []);

  const detailActivity = useMemo(
    () =>
      selectedActivityForModal
        ? activities.find(a => a.id === selectedActivityForModal.id) || selectedActivityForModal
        : null,
    [activities, selectedActivityForModal]
  );

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      setLegacyRequestedIds(raw ? JSON.parse(raw) : []);
    } catch {
      setLegacyRequestedIds([]);
    }
  }, [storageKey]);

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
        const derived = myEnrollment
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
    currentStatus: 'pending_enrollment' | null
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
      }
    } finally {
      setLoadingByActivity(prev => ({ ...prev, [act.id]: false }));
    }
  };

  const isTargetAbsenceClosedOrPast = useMemo(() => {
    if (!absenceModalActivity || !absenceDate) return false;
    return isClassSessionClosedOrPast({
      activity: absenceModalActivity,
      sessionDate: absenceDate,
      sessions
    });
  }, [absenceModalActivity, absenceDate, sessions]);

  const openReportAbsenceModal = (act: Activity, defaultDate: string) => {
    setErrorMsg(null);
    setAbsenceDate(defaultDate);
    setAbsenceReason('');
    setAbsenceModalActivity(act);
  };

  const handleConfirmReportAbsence = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetStudentId = currentStudentRef.current?.id || currentStudentId;
    if (!targetStudentId || !absenceModalActivity || !absenceDate) return;

    setIsReportingAbsence(true);
    setErrorMsg(null);
    setFeedbackMsg(null);
    const targetAct = absenceModalActivity;
    const chosenDate = absenceDate;
    const sendAsRequest = isClassSessionClosedOrPast({
      activity: targetAct,
      sessionDate: chosenDate,
      sessions
    });

    try {
      const res = await reportStudentAbsence({
        studentId: targetStudentId,
        activityId: targetAct.id,
        sessionDate: chosenDate,
        reason: absenceReason.trim() || undefined,
        asRequest: sendAsRequest
      });
      setAbsenceModalActivity(null);
      setAbsenceReason('');
      if (res.success) {
        const isPendingRequest = res.status === 'pending' || sendAsRequest;
        setFeedbackMsg(
          isPendingRequest
            ? t('studentPortal.absenceRequestSubmittedSuccess', {
                activity: targetAct.name,
                date: chosenDate
              })
            : t('studentPortal.absenceReportedSuccess', {
                activity: targetAct.name,
                date: chosenDate
              })
        );
        scheduleFeedbackClear(5500);
      } else {
        setErrorMsg(res.error || t('studentPortal.absenceReportError'));
      }
    } finally {
      setIsReportingAbsence(false);
    }
  };

  const handleCancelAbsenceNotice = async (absenceId: string, actName: string) => {
    setCancellingAbsenceId(absenceId);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const res = await cancelStudentAbsence(absenceId);
      if (res.success) {
        setFeedbackMsg(t('studentPortal.absenceCancelledSuccess', { activity: actName }));
        scheduleFeedbackClear(4500);
      } else {
        setErrorMsg(res.error || t('studentPortal.absenceReportError'));
      }
    } finally {
      setCancellingAbsenceId(null);
    }
  };


  // Semanas naturales estrictas (Lunes = índice 0 a Domingo = índice 6)
  const [weekOffset, setWeekOffset] = useState<number>(0);
  const [selectedDayIndex, setSelectedDayIndex] = useState<number>(() =>
    getMondayIndex(getMadridTodayDate())
  );

  const todayMondayIndex = useMemo(
    () => getMondayIndex(getMadridTodayDate()),
    [weekOffset]
  );

  // Generar la tira de 7 días de lunes a domingo según weekOffset
  const sevenDays = useMemo(() => {
    const madridToday = getMadridTodayDate();
    const todayIso = toMadridIsoDate(madridToday);

    const daysSinceMonday = getMondayIndex(madridToday);
    const baseStartOffset = -daysSinceMonday + weekOffset * 7;

    const days = [];

    const dayNamesShort = [
      t('common.daysShort.d0'),
      t('common.daysShort.d1'),
      t('common.daysShort.d2'),
      t('common.daysShort.d3'),
      t('common.daysShort.d4'),
      t('common.daysShort.d5'),
      t('common.daysShort.d6')
    ];
    const monthNamesShort = [
      t('common.monthsShort.m01'),
      t('common.monthsShort.m02'),
      t('common.monthsShort.m03'),
      t('common.monthsShort.m04'),
      t('common.monthsShort.m05'),
      t('common.monthsShort.m06'),
      t('common.monthsShort.m07'),
      t('common.monthsShort.m08'),
      t('common.monthsShort.m09'),
      t('common.monthsShort.m10'),
      t('common.monthsShort.m11'),
      t('common.monthsShort.m12')
    ];

    for (let i = 0; i < 7; i++) {
      const offset = baseStartOffset + i;
      const d = new Date(madridToday);
      d.setDate(madridToday.getDate() + offset);

      const dayOfWeekNum = d.getDay();
      const dayOfMonth = d.getDate();
      const monthNum = d.getMonth();
      const isoDate = toMadridIsoDate(d);

      let tag = '';
      if (isoDate === todayIso) {
        tag = t('calendarView.todayTag');
      }

      days.push({
        index: i,
        offset,
        dateObj: d,
        isoDate,
        dayOfWeekNum,
        dayName: dayNamesShort[dayOfWeekNum],
        sublabel: `${dayOfMonth} ${monthNamesShort[monthNum]}`,
        tag,
        isToday: isoDate === todayIso,
        isWeekend: dayOfWeekNum === 0 || dayOfWeekNum === 6
      });
    }

    return days;
  }, [weekOffset, t]);

  const selectedDay = sevenDays[selectedDayIndex] || sevenDays[0];

  // Mapear actividades locales y sesiones registradas para una fecha concreta
  const getEventsForDay = useCallback(
    (dayInfo: (typeof sevenDays)[number]) => {
      const dayOfWeek = dayInfo.dayOfWeekNum;
      const result: CalendarEventItem[] = [];
      const seenActivitySlotKeys = new Set<string>();
      const seenActivityIds = new Set<string>();

      const filterMine = canFilterByMyClasses && calendarScope === 'mine';

      // 1. Actividades locales configuradas en el centro (parser ES/GL/EN + horario por día)
      activities.forEach(act => {
        if (!act.active || act.status === 'inactive') return;
        if (filterMine && !myScopedActivityIds.has(act.id)) return;
        const teacher = teachers.find(item => item.id === act.teacherId);
        const matchingEntries = act.schedule.filter(entry =>
          doesScheduleEntryMatchDay(entry, dayOfWeek)
        );
        if (matchingEntries.length === 0) return;

        matchingEntries.forEach((scheduleStr, slotIdx) => {
          const parsedTime = parseScheduleTimeRange(scheduleStr) || {
            startTime: '18:00',
            endTime: '19:30'
          };
          const slotKey = `${act.id}::${parsedTime.startTime}::${parsedTime.endTime}`;
          if (seenActivitySlotKeys.has(slotKey)) return;
          seenActivitySlotKeys.add(slotKey);
          seenActivityIds.add(act.id);

          result.push({
            id:
              slotIdx === 0
                ? `act-${act.id}-${dayInfo.isoDate}`
                : `act-${act.id}-${dayInfo.isoDate}-${slotIdx}`,
            title: act.name,
            startTime: parsedTime.startTime,
            endTime: parsedTime.endTime,
            date: dayInfo.isoDate,
            teacherName: teacher?.name || t('calendarView.defaultTeacherTriskell'),
            room: act.room,
            activityName: act.name,
            category: act.category,
            billingMode: act.billingMode,
            price: resolveActivityDefaultFee(act),
            description: act.description,
            activityId: act.id
          });
        });
      });

      // 2. Sesiones registradas en el centro para esa fecha exacta (fusionando cambios sobre slots programados y añadiendo sesiones extra)
      const seenSessionIds = new Set<string>();
      sessions
        .filter(s => (s.date || '').slice(0, 10) === dayInfo.isoDate)
        .forEach(sess => {
          if (seenSessionIds.has(sess.id)) return;
          if (filterMine) {
            const isMyActivity = Boolean(sess.activityId && myScopedActivityIds.has(sess.activityId));
            const isMyTaughtSession = Boolean(
              (currentRole === UserRole.Monitor || currentRole === UserRole.Hibrido) &&
                currentTeacher?.id &&
                sess.teacherId === currentTeacher.id
            );
            if (!isMyActivity && !isMyTaughtSession) return;
          }
          seenSessionIds.add(sess.id);

          const act = activities.find(a => a.id === sess.activityId);
          const sessionTeacher = teachers.find(item => item.id === sess.teacherId);
          const hasTeacherChange = Boolean(
            act && sess.teacherId && act.teacherId && sess.teacherId !== act.teacherId
          );
          const trimmedRoomOverride = sess.roomOverride?.trim() || '';
          const hasRoomChange = Boolean(
            trimmedRoomOverride &&
              trimmedRoomOverride.toLowerCase() !== (act?.room || '').trim().toLowerCase()
          );
          const trimmedNotice = sess.sessionNotice?.trim() || '';

          // Si la actividad ya está representada ese día en el calendario, propagar cambios puntuales de la sesión sin duplicar tarjeta
          if (sess.activityId && seenActivityIds.has(sess.activityId)) {
            for (const existingEvt of result) {
              if (existingEvt.activityId !== sess.activityId) continue;
              if (hasTeacherChange) {
                existingEvt.hasTeacherChange = true;
                existingEvt.teacherName =
                  sessionTeacher?.name || t('calendarView.defaultTeacher');
              }
              if (hasRoomChange) {
                existingEvt.hasRoomChange = true;
                existingEvt.room = trimmedRoomOverride;
              }
              if (trimmedNotice) {
                existingEvt.sessionNotice = trimmedNotice;
              }
            }
            return;
          }
          if (sess.activityId) {
            seenActivityIds.add(sess.activityId);
          }

          const durationMin = Math.max(15, Number(sess.durationMinutes) || 75);

          const matchingDaySchedule = act?.schedule.find(entry =>
            doesScheduleEntryMatchDay(entry, dayOfWeek)
          );
          const fallbackSchedule = act?.schedule.find(
            entry => parseScheduleTimeRange(entry, durationMin) !== null
          );
          const scheduleCandidate = matchingDaySchedule || fallbackSchedule;
          const parsedScheduleTime = scheduleCandidate
            ? parseScheduleTimeRange(scheduleCandidate, durationMin)
            : null;

          let startTime = '19:00';
          let endTime = formatMinutesToHHMM(19 * 60 + durationMin);

          if (parsedScheduleTime) {
            startTime = parsedScheduleTime.startTime;
            if (matchingDaySchedule) {
              endTime = parsedScheduleTime.endTime;
            } else {
              const [sh, sm] = startTime.split(':').map(Number);
              endTime = formatMinutesToHHMM(sh * 60 + sm + durationMin);
            }
          }

          result.push({
            id: `sess-${sess.id}`,
            title: sess.topic || act?.name || t('calendarView.defaultSessionTitle'),
            startTime,
            endTime,
            date: (sess.date || '').slice(0, 10),
            teacherName: sessionTeacher?.name || t('calendarView.defaultTeacher'),
            room: hasRoomChange ? trimmedRoomOverride : act?.room || t('calendarView.defaultRoom'),
            activityName: act?.name,
            category: act?.category || t('calendarView.defaultCategory'),
            billingMode: act?.billingMode,
            price: act ? resolveActivityDefaultFee(act) : undefined,
            description: t('calendarView.sessionDescription', {
              minutes: durationMin,
              count: sess.attendeesCount
            }),
            activityId: act?.id,
            hasTeacherChange,
            hasRoomChange,
            sessionNotice: trimmedNotice || undefined
          });
        });

      return result.sort((a, b) => a.startTime.localeCompare(b.startTime));
    },
    [
      activities,
      teachers,
      sessions,
      t,
      canFilterByMyClasses,
      calendarScope,
      myScopedActivityIds,
      currentRole,
      currentTeacher
    ]
  );

  const eventsByDayIso = useMemo(() => {
    const map = new Map<string, CalendarEventItem[]>();
    sevenDays.forEach(day => {
      map.set(day.isoDate, getEventsForDay(day));
    });
    return map;
  }, [sevenDays, getEventsForDay]);

  const eventsForSelectedDay = useMemo(
    () => eventsByDayIso.get(selectedDay.isoDate) ?? getEventsForDay(selectedDay),
    [eventsByDayIso, getEventsForDay, selectedDay]
  );

  const nextClassJumpTarget = useMemo(() => {
    if (eventsForSelectedDay.length > 0) return null;
    const madridToday = getMadridTodayDate();
    const daysSinceMonday = getMondayIndex(madridToday);
    const locale = language === 'gl' ? 'gl-ES' : language === 'en' ? 'en-US' : 'es-ES';

    for (let step = 1; step <= 21; step += 1) {
      const offsetFromToday = selectedDay.offset + step;
      const d = new Date(madridToday);
      d.setDate(madridToday.getDate() + offsetFromToday);
      const isoDate = toMadridIsoDate(d);
      const dayOfWeekNum = d.getDay();

      const candidateDay = {
        index: 0,
        offset: offsetFromToday,
        dateObj: d,
        isoDate,
        dayOfWeekNum,
        dayName: '',
        sublabel: '',
        tag: '',
        isToday: false,
        isWeekend: dayOfWeekNum === 0 || dayOfWeekNum === 6
      };

      if (getEventsForDay(candidateDay).length > 0) {
        const totalDaysFromMonday = offsetFromToday + daysSinceMonday;
        const targetWeekOffset = Math.floor(totalDaysFromMonday / 7);
        const targetDayIndex = ((totalDaysFromMonday % 7) + 7) % 7;
        const dateLabel = d.toLocaleDateString(locale, {
          weekday: 'short',
          day: 'numeric',
          month: 'short'
        });
        return {
          weekOffset: targetWeekOffset,
          dayIndex: targetDayIndex,
          dateLabel
        };
      }
    }
    return null;
  }, [eventsForSelectedDay.length, selectedDay.offset, getEventsForDay, language]);

  return (
    <div className="space-y-3 sm:space-y-5">
      {/* =========================================================================
          SECCIÓN SUPERIOR: CALENDARIO LOCAL + TIRA DE 7 DÍAS
          ========================================================================= */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-3 sm:p-5 shadow-xs space-y-2.5 sm:space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white flex items-center gap-2">
              <CalendarIcon className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>{t('calendarView.title')}</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('calendarView.subtitle', { timezone: MADRID_TIMEZONE })}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 w-full sm:w-auto min-w-0">
            {canFilterByMyClasses && (
              <div
                role="group"
                aria-label={t('calendarView.scopeMine')}
                className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/80 p-0.5 sm:p-1 shrink-0"
              >
                <button
                  type="button"
                  onClick={() => setCalendarScope('mine')}
                  aria-pressed={calendarScope === 'mine'}
                  className={`min-h-[42px] sm:min-h-[34px] rounded-lg px-2.5 sm:px-3 py-1 sm:py-1.5 text-[11px] sm:text-xs font-bold transition whitespace-nowrap ${
                    calendarScope === 'mine'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {t('calendarView.scopeMine')}
                </button>
                <button
                  type="button"
                  onClick={() => setCalendarScope('all')}
                  aria-pressed={calendarScope === 'all'}
                  className={`min-h-[42px] sm:min-h-[34px] rounded-lg px-2.5 sm:px-3 py-1 sm:py-1.5 text-[11px] sm:text-xs font-bold transition whitespace-nowrap ${
                    calendarScope === 'all'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {t('calendarView.scopeAll')}
                </button>
              </div>
            )}

            {onOpenAddSession && (currentRole === UserRole.Admin || currentRole === UserRole.Monitor || currentRole === UserRole.Hibrido) && (
              <button
                type="button"
                onClick={onOpenAddSession}
                title={t('calendarView.addSessionButton')}
                className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 text-[11px] sm:text-xs font-bold transition shadow-xs active:scale-95 whitespace-nowrap min-w-0 shrink-0 ml-auto sm:ml-0"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span className="sm:hidden">{t('calendarView.addSessionButtonShort')}</span>
                <span className="hidden sm:inline">{t('calendarView.addSessionButton')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Controles de navegación semanal para la tira de 7 días */}
        <div className="flex items-center justify-between gap-1 sm:gap-2 w-full">
          <button
            type="button"
            onClick={() => {
              setWeekOffset(prev => prev - 1);
              setSelectedDayIndex(0);
            }}
            className="min-h-[40px] sm:min-h-[34px] inline-flex items-center justify-center gap-0.5 sm:gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-1.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition whitespace-nowrap flex-1 sm:flex-initial min-w-0"
          >
            <ChevronLeft className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{t('calendarView.prevWeek')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setWeekOffset(0);
              setSelectedDayIndex(getMondayIndex(getMadridTodayDate()));
            }}
            className={`min-h-[40px] sm:min-h-[34px] inline-flex items-center justify-center rounded-xl px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-bold transition whitespace-nowrap shrink-0 active:scale-95 ${
              weekOffset !== 0 || selectedDayIndex !== todayMondayIndex
                ? 'bg-emerald-600 text-white shadow-xs hover:bg-emerald-700'
                : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 hover:bg-emerald-500/20'
            }`}
          >
            {t('calendarView.backToToday')}
          </button>

          <button
            type="button"
            onClick={() => {
              setWeekOffset(prev => prev + 1);
              setSelectedDayIndex(0);
            }}
            className="min-h-[40px] sm:min-h-[34px] inline-flex items-center justify-center gap-0.5 sm:gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-1.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition whitespace-nowrap flex-1 sm:flex-initial min-w-0"
          >
            <span className="truncate">{t('calendarView.nextWeek')}</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
          </button>
        </div>

        {/* LA TIRA DE 7 DÍAS (Lunes a Domingo) */}
        <div className="grid grid-cols-7 gap-1 sm:gap-2.5 py-0.5 px-0.5 sm:py-1 sm:px-0">
          {sevenDays.map((day, idx) => {
            const isSelected = selectedDayIndex === idx;
            const dayTotalEvents = (eventsByDayIso.get(day.isoDate) ?? []).length;

            return (
              <button
                key={day.isoDate}
                type="button"
                onClick={() => setSelectedDayIndex(idx)}
                className={`relative grid grid-rows-[14px_1fr_14px] items-center justify-items-center w-full min-w-0 h-[66px] sm:h-[84px] py-1 px-0.5 sm:py-1.5 sm:px-2 rounded-xl sm:rounded-2xl transition-all active:scale-95 text-center whitespace-nowrap overflow-hidden ${
                  isSelected
                    ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/25 ring-2 ring-emerald-500 ring-offset-1 dark:ring-offset-slate-900'
                    : day.isToday
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 border-2 border-emerald-500/40 hover:bg-emerald-100/60'
                    : day.isWeekend
                    ? 'bg-slate-100/70 dark:bg-slate-950/45 text-slate-500 dark:text-slate-400 border border-slate-200/55 dark:border-slate-800/50 hover:bg-slate-100 dark:hover:bg-slate-800/50'
                    : 'bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {/* Franja superior fija (14px exactos) para HOY o mes */}
                <span className="h-[14px] w-full flex items-center justify-center overflow-hidden px-0.5">
                  {day.tag ? (
                    <span
                      className={`inline-flex items-center justify-center max-w-full truncate h-[13px] text-[8px] sm:text-[9.5px] font-black uppercase tracking-tight leading-none whitespace-nowrap ${
                        isSelected
                          ? 'text-white'
                          : day.isToday
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {day.tag}
                    </span>
                  ) : (
                    <span
                      className={`inline-flex items-center justify-center h-[13px] text-[8.5px] sm:text-[10px] font-semibold uppercase tracking-wide leading-none whitespace-nowrap ${
                        isSelected
                          ? 'text-emerald-100'
                          : day.isWeekend
                          ? 'text-slate-400/90 dark:text-slate-400/80'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {day.sublabel.split(' ')[1]}
                    </span>
                  )}
                </span>

                {/* Día de semana y número centrados de forma uniforme */}
                <div className="flex flex-col items-center justify-center leading-none">
                  <span
                    className={`text-[9px] sm:text-[10.5px] font-bold uppercase tracking-wider leading-none whitespace-nowrap ${
                      isSelected
                        ? 'text-emerald-100'
                        : day.isWeekend && !day.isToday
                        ? 'text-slate-400 dark:text-slate-400/85'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {day.dayName}
                  </span>
                  <span className="text-[15px] sm:text-xl font-black mt-0.5 leading-none tabular-nums whitespace-nowrap">
                    {day.dateObj.getDate()}
                  </span>
                </div>

                {/* Franja inferior fija (14px exactos) para contador de eventos centrado */}
                <span className="h-[14px] w-full flex items-center justify-center">
                  {dayTotalEvents > 0 && (
                    <span
                      className={`inline-flex items-center justify-center h-[13px] sm:h-[14px] text-[9px] sm:text-[10px] font-black leading-none tabular-nums whitespace-nowrap ${
                        isSelected
                          ? 'text-emerald-100'
                          : 'text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      {dayTotalEvents}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* =========================================================================
          SECCIÓN CENTRAL: VISTA DIARIA PARA EL DÍA SELECCIONADO
          ========================================================================= */}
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
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-3 sm:space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                {t('calendarView.dailySchedulePrefix')}
              </span>
              <span className="text-sm sm:text-base font-black text-slate-900 dark:text-white capitalize">
                {selectedDay.dateObj.toLocaleDateString(
                  language === 'gl' ? 'gl-ES' : language === 'en' ? 'en-US' : 'es-ES',
                  {
                    weekday: 'long',
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric'
                  }
                )}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {t('calendarView.scheduledCount', { count: eventsForSelectedDay.length })}
            </p>
          </div>
        </div>

        {eventsForSelectedDay.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-400 space-y-2.5">
            <Info className="h-8 w-8 mx-auto text-slate-300 dark:text-slate-600" />
            <p className="font-bold text-slate-600 dark:text-slate-300 text-sm">
              {canFilterByMyClasses && calendarScope === 'mine'
                ? t('calendarView.emptyMineTitle')
                : t('calendarView.emptyTitle')}
            </p>
            <p className="max-w-md mx-auto">
              {canFilterByMyClasses && calendarScope === 'mine'
                ? t('calendarView.emptyMineSubtitle')
                : t('calendarView.emptySubtitle')}
            </p>
            <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
              {nextClassJumpTarget && (
                <button
                  type="button"
                  onClick={() => {
                    setWeekOffset(nextClassJumpTarget.weekOffset);
                    setSelectedDayIndex(nextClassJumpTarget.dayIndex);
                  }}
                  className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-bold text-white shadow-xs transition active:scale-95"
                >
                  <CalendarIcon className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {canFilterByMyClasses && calendarScope === 'mine'
                      ? t('calendarView.jumpToNextClassDayMine', {
                          date: nextClassJumpTarget.dateLabel
                        })
                      : t('calendarView.jumpToNextClassDayAll', {
                          date: nextClassJumpTarget.dateLabel
                        })}
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                </button>
              )}
              {canFilterByMyClasses && calendarScope === 'mine' && (
                <button
                  type="button"
                  onClick={() => setCalendarScope('all')}
                  className={`min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition active:scale-95 ${
                    nextClassJumpTarget
                      ? 'border border-emerald-500/35 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/50'
                      : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                  }`}
                >
                  <span>{t('calendarView.showAllCenterClasses')}</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              )}
              {onNavigateToActivities && (
                <button
                  type="button"
                  onClick={onNavigateToActivities}
                  className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-800 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-200 transition"
                >
                  {t('calendarView.viewAllActivities')}
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {eventsForSelectedDay.map(event => {
              const matchedActivity = event.activityId
                ? activities.find(a => a.id === event.activityId)
                : undefined;
              const eventTeacher = matchedActivity
                ? teachers.find(item => item.id === matchedActivity.teacherId)
                : undefined;
              const isAssignedToMe = matchedActivity
                ? matchedActivity.teacherId === currentTeacher?.id
                : false;
              const showRequestAction =
                Boolean(matchedActivity) &&
                (isStudent || isSocio || (isUnion && !isAssignedToMe));

              const myEnrollment = matchedActivity
                ? currentStudent?.activities.find(a => a.activityId === matchedActivity.id)
                : undefined;
              const myPendingEnrollment = matchedActivity
                ? (currentStudent?.pendingEnrollments || []).find(
                    a => a.activityId === matchedActivity.id
                  )
                : undefined;
              const derivedStatus: 'pending_enrollment' | 'approved' | 'pending_withdrawal' | null =
                matchedActivity
                  ? myEnrollment
                    ? myEnrollment.status === 'pending_unenroll' ||
                      myEnrollment.status === 'pending_withdrawal'
                      ? 'pending_withdrawal'
                      : 'approved'
                    : myPendingEnrollment || legacyRequestedIds.includes(matchedActivity.id)
                    ? 'pending_enrollment'
                    : null
                  : null;
              const status: 'pending_enrollment' | 'approved' | 'pending_withdrawal' | null =
                matchedActivity && matchedActivity.id in statusOverrideByActivity
                  ? statusOverrideByActivity[matchedActivity.id]
                  : derivedStatus;

              const isLoading = matchedActivity ? Boolean(loadingByActivity[matchedActivity.id]) : false;
              const canShowEnrollmentButton = status === null || status === 'pending_enrollment';
              const existingAbsenceForDay: StudentAbsence | undefined =
                matchedActivity && currentStudent
                  ? studentAbsences.find(
                      abs =>
                        abs.studentId === currentStudent.id &&
                        abs.activityId === matchedActivity.id &&
                        abs.sessionDate?.slice(0, 10) === selectedDay.isoDate &&
                        abs.status !== 'cancelled'
                    )
                  : undefined;
              const canCancelExistingAbsence = existingAbsenceForDay
                ? canStudentCancelAbsence(existingAbsenceForDay, sessions)
                : false;
              const isCancellingThisAbsence = Boolean(
                existingAbsenceForDay && cancellingAbsenceId === existingAbsenceForDay.id
              );
              const showAbsenceButton = Boolean(
                matchedActivity &&
                  showRequestAction &&
                  status === 'approved' &&
                  currentStudent &&
                  ((existingAbsenceForDay && canCancelExistingAbsence) || !existingAbsenceForDay)
              );
              const canManageSession = Boolean(
                matchedActivity &&
                  (currentRole === UserRole.Admin ||
                    ((currentRole === UserRole.Monitor || isUnion) && isAssignedToMe))
              );
              const matchingSessionForEvent = matchedActivity
                ? findSessionForActivityDate(
                    sessions,
                    matchedActivity.id,
                    selectedDay.isoDate
                  )
                : undefined;
              const canViewParticipants = Boolean(
                matchedActivity &&
                  ((currentStudent && (status === 'approved' || status === 'pending_withdrawal')) ||
                    canManageSession)
              );
              const showFooter = Boolean(
                matchedActivity &&
                  ((showRequestAction &&
                    (existingAbsenceForDay || showAbsenceButton || canShowEnrollmentButton)) ||
                    canViewParticipants)
              );

              return (
                <div
                  key={event.id}
                  onClick={
                    canManageSession && matchedActivity
                      ? () =>
                          setQuickSessionTarget({
                            activity: matchedActivity,
                            date: selectedDay.isoDate,
                            scheduleLabel: `${event.startTime} - ${event.endTime}`
                          })
                      : undefined
                  }
                  title={
                    canManageSession
                      ? t('calendarView.manageSessionCardHint')
                      : undefined
                  }
                  className={`min-w-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-xs transition-all flex flex-col justify-between ${
                    canManageSession
                      ? 'cursor-pointer hover:border-indigo-400 dark:hover:border-indigo-500/60'
                      : 'hover:border-emerald-500/40'
                  }`}
                >
                  <div className="min-w-0">
                    {/* Fila superior: nombre del taller + horario en tabular-nums sin caja */}
                    <div className="flex items-start justify-between gap-2.5">
                      {matchedActivity ? (
                        <h4 className="min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              setSelectedActivityForModal(matchedActivity);
                            }}
                            title={t('studentPortal.activityDataAria', { name: event.title })}
                            aria-label={t('studentPortal.activityDataAria', { name: event.title })}
                            className="inline-flex items-start min-w-0 max-w-full text-left text-base font-bold text-slate-900 dark:text-white leading-tight break-words hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline decoration-indigo-400/60 underline-offset-2 transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 rounded-sm"
                          >
                            {event.title}
                          </button>
                        </h4>
                      ) : (
                        <h4 className="min-w-0 flex-1 text-base font-bold text-slate-900 dark:text-white leading-tight break-words">
                          {event.title}
                        </h4>
                      )}

                      <span
                        className={`inline-flex items-center gap-1 text-xs font-bold tabular-nums whitespace-nowrap shrink-0 pt-0.5 ${
                          canManageSession
                            ? 'text-indigo-600 dark:text-indigo-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        <Clock className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          {event.startTime} - {event.endTime}
                        </span>
                      </span>
                    </div>

                    {/* Metadatos limpios separados por · sin cajas ni pills apiladas */}
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-600 dark:text-slate-300 min-w-0">
                      {event.category && (
                        <span className="font-bold uppercase tracking-wide text-[11px] text-emerald-700 dark:text-emerald-400">
                          {event.category}
                        </span>
                      )}

                      {showRequestAction && status === 'approved' && (
                        <>
                          {event.category && <span className="text-slate-300 dark:text-slate-600">·</span>}
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                            <CheckCircle2 className="h-3 w-3 shrink-0" />
                            <span>{t('activitiesView.alreadyEnrolled')}</span>
                          </span>
                        </>
                      )}

                      {showRequestAction && status === 'pending_withdrawal' && (
                        <>
                          {event.category && <span className="text-slate-300 dark:text-slate-600">·</span>}
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-300 whitespace-nowrap">
                            <Clock className="h-3 w-3 shrink-0" />
                            <span>{t('studentPortal.dropPendingBadge')}</span>
                          </span>
                        </>
                      )}

                      {(currentRole === UserRole.Monitor || isUnion) && isAssignedToMe && (
                        <>
                          {(event.category || (showRequestAction && (status === 'approved' || status === 'pending_withdrawal'))) && (
                            <span className="text-slate-300 dark:text-slate-600">·</span>
                          )}
                          <span className="inline-flex items-center gap-1 font-semibold text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                            <GraduationCap className="h-3 w-3 shrink-0" />
                            <span>{t('activitiesView.assignedBadge')}</span>
                          </span>
                        </>
                      )}

                      {canManageSession && (
                        <>
                          {(event.category ||
                            (showRequestAction && (status === 'approved' || status === 'pending_withdrawal')) ||
                            ((currentRole === UserRole.Monitor || isUnion) && isAssignedToMe)) && (
                            <span className="text-slate-300 dark:text-slate-600">·</span>
                          )}
                          <span
                            className={`inline-flex items-center gap-1 font-semibold whitespace-nowrap ${
                              matchingSessionForEvent?.isClosed
                                ? 'text-amber-700 dark:text-amber-300'
                                : matchingSessionForEvent
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {matchingSessionForEvent?.isClosed && (
                              <Lock className="h-3 w-3 shrink-0" />
                            )}
                            <span>
                              {matchingSessionForEvent?.isClosed
                                ? t('quickSessionModal.statusClosed')
                                : matchingSessionForEvent
                                ? t('quickSessionModal.statusOpen')
                                : t('quickSessionModal.statusUnregistered')}
                            </span>
                          </span>
                        </>
                      )}

                      {event.room && (
                        <>
                          <span className="text-slate-300 dark:text-slate-600">·</span>
                          <span className="inline-flex items-center gap-1 min-w-0 font-medium text-slate-600 dark:text-slate-300">
                            <MapPin className="h-3 w-3 text-slate-400 dark:text-slate-500 shrink-0" />
                            <span className="truncate">{event.room}</span>
                          </span>
                        </>
                      )}

                      {event.teacherName && (
                        <>
                          <span className="text-slate-300 dark:text-slate-600">·</span>
                          <span className="inline-flex items-center gap-1 min-w-0 text-slate-500 dark:text-slate-400">
                            <User className="h-3 w-3 text-indigo-500 shrink-0" />
                            <span className="truncate font-medium">{event.teacherName}</span>
                          </span>
                        </>
                      )}
                    </div>

                    {(event.hasTeacherChange || event.hasRoomChange || event.sessionNotice) && (
                      <div className="mt-2 space-y-1 text-[11px] leading-snug">
                        {event.hasTeacherChange && (
                          <div className="flex items-start gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                            <span>
                              {t('calendarView.teacherChangeBadge', {
                                teacher: event.teacherName || t('calendarView.defaultTeacher')
                              })}
                            </span>
                          </div>
                        )}
                        {event.hasRoomChange && (
                          <div className="flex items-start gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
                            <MapPin className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                            <span>
                              {t('calendarView.roomChangeBadge', {
                                room: event.room || t('calendarView.defaultRoom')
                              })}
                            </span>
                          </div>
                        )}
                        {event.sessionNotice && (
                          <div className="flex items-start gap-1.5 font-medium text-indigo-700 dark:text-indigo-300">
                            <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                            <span>
                              {t('calendarView.sessionNoticeBadge', {
                                notice: event.sessionNotice
                              })}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {showFooter && matchedActivity && (
                    <div className="mt-3.5 border-t border-slate-100 dark:border-slate-800/80 pt-3 space-y-2">
                      {existingAbsenceForDay && (
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px]">
                          <span
                            className={`inline-flex items-center gap-1 font-bold whitespace-nowrap ${
                              existingAbsenceForDay.status === 'pending'
                                ? 'text-amber-700 dark:text-amber-300'
                                : existingAbsenceForDay.status === 'approved'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : existingAbsenceForDay.status === 'rejected'
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-sky-700 dark:text-sky-300'
                            }`}
                          >
                            <CalendarX2 className="h-3.5 w-3.5 shrink-0" />
                            <span>
                              {existingAbsenceForDay.status === 'pending'
                                ? t('studentPortal.absenceStatus.pending')
                                : existingAbsenceForDay.status === 'approved'
                                ? t('studentPortal.absenceStatus.approved')
                                : existingAbsenceForDay.status === 'rejected'
                                ? t('studentPortal.absenceStatus.rejected')
                                : t('studentPortal.absenceStatus.reported')}
                            </span>
                          </span>
                          {existingAbsenceForDay.reason && (
                            <>
                              <span className="text-slate-300 dark:text-slate-600">·</span>
                              <span className="text-slate-500 dark:text-slate-400 truncate max-w-full">
                                {existingAbsenceForDay.reason}
                              </span>
                            </>
                          )}
                        </div>
                      )}

                      {(showAbsenceButton || canShowEnrollmentButton || canViewParticipants) && (
                        <div
                          onClick={e => e.stopPropagation()}
                          className="flex flex-wrap items-center gap-1.5"
                        >
                          {status === 'approved' && currentStudent && (
                            existingAbsenceForDay && canCancelExistingAbsence ? (
                              <button
                                type="button"
                                disabled={isCancellingThisAbsence}
                                onClick={() =>
                                  handleCancelAbsenceNotice(existingAbsenceForDay.id, matchedActivity.name)
                                }
                                className="flex-1 min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-300 transition shadow-xs whitespace-nowrap active:scale-[0.99] disabled:opacity-60"
                              >
                                {isCancellingThisAbsence ? (
                                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                                ) : (
                                  <X className="h-3.5 w-3.5 shrink-0" />
                                )}
                                <span>{t('studentPortal.cancelAbsenceButton')}</span>
                              </button>
                            ) : !existingAbsenceForDay ? (
                              <button
                                type="button"
                                onClick={() => openReportAbsenceModal(matchedActivity, selectedDay.isoDate)}
                                aria-label={t('studentPortal.reportAbsenceAria', {
                                  name: matchedActivity.name
                                })}
                                className="flex-1 min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-200 dark:border-sky-800/80 bg-sky-50/70 dark:bg-sky-950/25 px-3 py-2 text-xs font-bold text-sky-700 dark:text-sky-300 hover:bg-sky-600 hover:text-white dark:hover:bg-sky-600 dark:hover:text-white transition shadow-xs whitespace-nowrap active:scale-[0.99] cursor-pointer"
                              >
                                <CalendarX2 className="h-3.5 w-3.5 shrink-0" />
                                <span>{t('studentPortal.reportAbsenceButton')}</span>
                              </button>
                            ) : null
                          )}

                          {canViewParticipants && (
                            <ClassParticipantsTrigger
                              activity={matchedActivity}
                              sessionDate={selectedDay.isoDate}
                              currentStudentId={currentStudent?.id}
                              className="flex-1 min-h-[44px] sm:min-h-[38px]"
                            />
                          )}

                          {canShowEnrollmentButton && (
                            <button
                              type="button"
                              disabled={isLoading}
                              onClick={() => handleEnrollmentButtonAction(matchedActivity, status)}
                              title={
                                status === 'pending_enrollment'
                                  ? t('activitiesView.cancelRequestButton')
                                  : undefined
                              }
                              aria-busy={isLoading}
                              className={`flex-1 min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition shadow-xs whitespace-nowrap active:scale-[0.99] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                                status === 'pending_enrollment'
                                  ? 'border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
                                  : 'border border-transparent bg-emerald-600 text-white hover:bg-emerald-700'
                              }`}
                            >
                              {isLoading ? (
                                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                              ) : status === 'pending_enrollment' ? (
                                <Clock className="h-3.5 w-3.5 shrink-0" />
                              ) : (
                                <Send className="h-3.5 w-3.5 shrink-0" />
                              )}
                              <span>
                                {status === 'pending_enrollment'
                                  ? t('activitiesView.requestPending')
                                  : t('activitiesView.requestEnrollment')}
                              </span>
                            </button>
                          )}

                          {status === 'pending_enrollment' && eventTeacher?.phone && (
                            <a
                              href={
                                buildWhatsappHref(
                                  eventTeacher.phone,
                                  t('activitiesView.whatsappMessage', {
                                    teacher: eventTeacher.name,
                                    activity: matchedActivity.name
                                  })
                                ) || undefined
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                              title={t('activitiesView.whatsappTooltip')}
                              className="min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-0 inline-flex items-center justify-center gap-1 rounded-xl border border-emerald-500/30 bg-emerald-50 dark:bg-emerald-950/30 p-2.5 sm:px-3 sm:py-2 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 transition whitespace-nowrap shrink-0"
                            >
                              <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                              <span className="hidden sm:inline">{t('activitiesView.whatsapp')}</span>
                            </a>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal para avisar o solicitar ausencia desde el calendario */}
      {absenceModalActivity && (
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
                    {absenceModalActivity.name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isReportingAbsence}
                onClick={() => setAbsenceModalActivity(null)}
                className="min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 inline-flex items-center justify-center rounded-lg p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 disabled:opacity-50"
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
                  setAbsenceModalActivity(null);
                  setAbsenceReason('');
                }}
                className="min-h-[44px] md:min-h-0 rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-50"
              >
                {t('studentPortal.absenceModal.cancel')}
              </button>
              <button
                type="submit"
                disabled={isReportingAbsence || !absenceDate}
                className={`min-h-[44px] md:min-h-0 inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white transition disabled:opacity-60 ${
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
      <ActivityDetailModal
        activity={detailActivity}
        onClose={() => setSelectedActivityForModal(null)}
      />
      <QuickSessionModal
        isOpen={Boolean(quickSessionTarget)}
        onClose={() => setQuickSessionTarget(null)}
        activity={quickSessionTarget?.activity || null}
        initialDate={quickSessionTarget?.date}
        initialScheduleLabel={quickSessionTarget?.scheduleLabel}
        onOpenClassControl={onOpenClassControl}
      />
    </div>
  );
};
