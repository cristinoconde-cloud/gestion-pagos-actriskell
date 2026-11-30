import React from 'react';
import { useAuth } from '../context/AuthContext';
import { useAcademyData } from '../context/AcademyDataContext';
import { useFinance } from '../context/FinanceContext';
import { useModeration } from '../context/ModerationContext';
import { isPendingDebtStatus, isUnpaidPaymentStatus } from '../lib/billing';
import {
  LayoutDashboard,
  CreditCard,
  GraduationCap,
  Sparkles,
  User,
  BookOpen,
  Calendar,
  DollarSign,
  Users,
  IdCard
} from 'lucide-react';
import { getNavTexts } from '../lib/i18n';
import { isPendingApprovalProfile } from '../lib/authRole';
import { UserRole } from '../types';

interface MobileBottomNavProps {
  currentTab: string;
  setCurrentTab: (tab: string) => void;
  onOpenRecordPayment: () => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  currentTab,
  setCurrentTab
}) => {
  const {
    currentRole,
    currentUser,
    profiles,
    currentTeacherId,
    language
  } = useAuth();
  const { students, activities } = useAcademyData();
  const { payments, periodPayments } = useFinance();
  const { membershipWithdrawalRequests } = useModeration();
  const navT = getNavTexts(language);

  const pendingCount = periodPayments.filter(p => isPendingDebtStatus(p.status)).length;
  const pendingEnrollmentRequestsCount = students.reduce(
    (sum, s) => sum + (s.pendingEnrollments?.length || 0),
    0
  );
  const pendingWithdrawalRequestsCount = membershipWithdrawalRequests.filter(
    r => r.status === 'pending'
  ).length;
  const pendingAccountsCount = profiles.filter(p => isPendingApprovalProfile(p)).length;
  const pendingValidationCount =
    students.filter(
      s => s.status === 'pending_validation' || s.validationStatus === 'pending'
    ).length +
    pendingEnrollmentRequestsCount +
    pendingWithdrawalRequestsCount +
    pendingAccountsCount;

  const teacherActivityIds = new Set(
    activities.filter(a => a.teacherId === currentTeacherId).map(a => a.id)
  );
  const teacherPendingRequestsCount = students.reduce(
    (sum, s) =>
      sum +
      (s.pendingEnrollments || []).filter(p => teacherActivityIds.has(p.activityId)).length +
      s.activities.filter(a => a.status === 'pending_unenroll' && teacherActivityIds.has(a.activityId)).length,
    0
  );

  const currentStudentForNav =
    currentRole === UserRole.Alumno || currentRole === UserRole.Hibrido
      ? students.find(
          s =>
            (currentUser?.studentId && s.id === currentUser.studentId) ||
            s.profileId === currentUser?.id ||
            (currentUser?.email &&
              s.email.trim().toLowerCase() === currentUser.email.trim().toLowerCase())
        )
      : undefined;
  const studentUnpaidCount = currentStudentForNav
    ? payments.filter(
        p => p.studentId === currentStudentForNav.id && isUnpaidPaymentStatus(p.status)
      ).length
    : 0;

  return (
    <div className="fixed bottom-0 left-0 right-0 z-40 md:hidden border-t border-slate-200/90 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-lg pb-[env(safe-area-inset-bottom)] shadow-lg no-print">
      <div className="flex h-[58px] items-center justify-around px-1">
        {/* ROL: ADMINISTRADOR */}
        {currentRole === UserRole.Admin && (
          <>
            <button
              onClick={() => setCurrentTab('dashboard')}
              title={navT.adminPortal}
              className={`relative flex flex-col items-center justify-center flex-1 py-1 transition-colors min-h-[44px] touch-manipulation ${
                currentTab === 'dashboard'
                  ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {currentTab === 'dashboard' && <span className="absolute top-0 h-0.5 w-6 rounded-full bg-emerald-600 dark:bg-emerald-400" />}
              <LayoutDashboard className="h-5 w-5" />
              <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">{navT.adminPortalShort}</span>
            </button>

            <button
              onClick={() => setCurrentTab('calendar')}
              className={`relative flex flex-col items-center justify-center flex-1 py-1 transition-colors min-h-[44px] touch-manipulation ${
                currentTab === 'calendar'
                  ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {currentTab === 'calendar' && <span className="absolute top-0 h-0.5 w-6 rounded-full bg-emerald-600 dark:bg-emerald-400" />}
              <Calendar className="h-5 w-5" />
              <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">{navT.calendar}</span>
            </button>

            <button
              onClick={() => setCurrentTab('payments')}
              className={`relative flex flex-col items-center justify-center flex-1 py-1 transition-colors min-h-[44px] touch-manipulation ${
                currentTab === 'payments'
                  ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {currentTab === 'payments' && <span className="absolute top-0 h-0.5 w-6 rounded-full bg-emerald-600 dark:bg-emerald-400" />}
              <CreditCard className="h-5 w-5" />
              <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">{navT.paymentsShort}</span>
              {pendingCount > 0 && (
                <span className="absolute top-1 right-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-black tabular-nums text-white shadow-xs">
                  {pendingCount}
                </span>
              )}
            </button>

            <button
              onClick={() => setCurrentTab('admin-users')}
              title={navT.usersAndMembers}
              className={`relative flex flex-col items-center justify-center flex-1 py-1 transition-colors min-h-[44px] touch-manipulation ${
                currentTab === 'admin-users'
                  ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {currentTab === 'admin-users' && <span className="absolute top-0 h-0.5 w-6 rounded-full bg-emerald-600 dark:bg-emerald-400" />}
              <Users className="h-5 w-5" />
              <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">{navT.usersShort}</span>
              {pendingValidationCount > 0 && (
                <span className="absolute top-1 right-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-black tabular-nums text-white shadow-xs">
                  {pendingValidationCount}
                </span>
              )}
            </button>
          </>
        )}

        {/* ROL: MONITOR (5 elementos ergonómicos: Portal, Alumnos, Agenda, Liquidación, Perfil; Talleres accesible en menú ⋮) */}
        {currentRole === UserRole.Monitor && (
          <>
            <button
              onClick={() => setCurrentTab('teacher-portal')}
              className={`relative flex flex-col items-center justify-center flex-1 py-1 transition-colors min-h-[44px] touch-manipulation ${
                currentTab === 'teacher-portal'
                  ? 'text-indigo-600 dark:text-indigo-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {currentTab === 'teacher-portal' && <span className="absolute top-0 h-0.5 w-6 rounded-full bg-indigo-600 dark:bg-indigo-400" />}
              <GraduationCap className="h-5 w-5" />
              <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">{navT.portal}</span>
            </button>

            <button
              onClick={() => setCurrentTab('teacher-students')}
              className={`relative flex flex-col items-center justify-center flex-1 py-1 transition-colors min-h-[44px] touch-manipulation ${
                currentTab === 'teacher-students'
                  ? 'text-indigo-600 dark:text-indigo-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {currentTab === 'teacher-students' && <span className="absolute top-0 h-0.5 w-6 rounded-full bg-indigo-600 dark:bg-indigo-400" />}
              <Users className="h-5 w-5" />
              <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">{navT.students}</span>
              {teacherPendingRequestsCount > 0 && (
                <span className="absolute top-1 right-2 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-black tabular-nums text-white shadow-xs">
                  {teacherPendingRequestsCount}
                </span>
              )}
            </button>

            <button
              onClick={() => setCurrentTab('calendar')}
              className={`relative flex flex-col items-center justify-center flex-1 py-1 transition-colors min-h-[44px] touch-manipulation ${
                currentTab === 'calendar'
                  ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {currentTab === 'calendar' && <span className="absolute top-0 h-0.5 w-6 rounded-full bg-emerald-600 dark:bg-emerald-400" />}
              <Calendar className="h-5 w-5" />
              <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">{navT.calendarShort}</span>
            </button>

            <button
              onClick={() => setCurrentTab('teacher-payouts')}
              className={`relative flex flex-col items-center justify-center flex-1 py-1 transition-colors min-h-[44px] touch-manipulation ${
                currentTab === 'teacher-payouts'
                  ? 'text-indigo-600 dark:text-indigo-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {currentTab === 'teacher-payouts' && <span className="absolute top-0 h-0.5 w-6 rounded-full bg-indigo-600 dark:bg-indigo-400" />}
              <DollarSign className="h-5 w-5" />
              <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">{navT.payoutsShort}</span>
            </button>
          </>
        )}

        {/* ROL: ALUMNO */}
        {currentRole === UserRole.Alumno && (
          <>
            <button
              onClick={() => setCurrentTab('student-portal')}
              className={`relative flex flex-col items-center justify-center flex-1 py-1 transition-colors min-h-[44px] touch-manipulation ${
                currentTab === 'student-portal'
                  ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {currentTab === 'student-portal' && <span className="absolute top-0 h-0.5 w-6 rounded-full bg-emerald-600 dark:bg-emerald-400" />}
              <BookOpen className="h-5 w-5" />
              <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">{navT.portal}</span>
              {studentUnpaidCount > 0 && (
                <span className="absolute top-1 right-3 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-black tabular-nums text-white shadow-xs">
                  {studentUnpaidCount}
                </span>
              )}
            </button>

            <button
              onClick={() => setCurrentTab('calendar')}
              className={`relative flex flex-col items-center justify-center flex-1 py-1 transition-colors min-h-[44px] touch-manipulation ${
                currentTab === 'calendar'
                  ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {currentTab === 'calendar' && <span className="absolute top-0 h-0.5 w-6 rounded-full bg-emerald-600 dark:bg-emerald-400" />}
              <Calendar className="h-5 w-5" />
              <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">{navT.calendar}</span>
            </button>

            <button
              onClick={() => setCurrentTab('activities')}
              className={`relative flex flex-col items-center justify-center flex-1 py-1 transition-colors min-h-[44px] touch-manipulation ${
                currentTab === 'activities'
                  ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {currentTab === 'activities' && <span className="absolute top-0 h-0.5 w-6 rounded-full bg-emerald-600 dark:bg-emerald-400" />}
              <Sparkles className="h-5 w-5" />
              <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">{navT.activities}</span>
            </button>
          </>
        )}

        {/* ROL: SOCIO */}
        {currentRole === UserRole.Socio && currentUser?.role === UserRole.Socio && (
          <>
            <button
              onClick={() => setCurrentTab('socio-portal')}
              className={`relative flex flex-col items-center justify-center flex-1 py-1 transition-colors min-h-[44px] touch-manipulation ${
                currentTab === 'socio-portal'
                  ? 'text-teal-600 dark:text-teal-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {currentTab === 'socio-portal' && <span className="absolute top-0 h-0.5 w-6 rounded-full bg-teal-600 dark:bg-teal-400" />}
              <IdCard className="h-5 w-5" />
              <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">{navT.portal}</span>
            </button>

            <button
              onClick={() => setCurrentTab('calendar')}
              className={`relative flex flex-col items-center justify-center flex-1 py-1 transition-colors min-h-[44px] touch-manipulation ${
                currentTab === 'calendar'
                  ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {currentTab === 'calendar' && <span className="absolute top-0 h-0.5 w-6 rounded-full bg-emerald-600 dark:bg-emerald-400" />}
              <Calendar className="h-5 w-5" />
              <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">{navT.calendar}</span>
            </button>

            <button
              onClick={() => setCurrentTab('activities')}
              className={`relative flex flex-col items-center justify-center flex-1 py-1 transition-colors min-h-[44px] touch-manipulation ${
                currentTab === 'activities'
                  ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {currentTab === 'activities' && <span className="absolute top-0 h-0.5 w-6 rounded-full bg-emerald-600 dark:bg-emerald-400" />}
              <Sparkles className="h-5 w-5" />
              <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">{navT.activities}</span>
            </button>
          </>
        )}

        {/* ROL: MONITOR-ALUMNO (5 elementos ergonómicos: Monitor, Alumno, Alumnos, Agenda, Perfil; Talleres/Liquidación accesibles en menú ⋮ y pestañas internas) */}
        {currentRole === UserRole.Hibrido && (
          <>
            <button
              onClick={() => setCurrentTab('teacher-portal')}
              className={`relative flex flex-col items-center justify-center flex-1 py-1 transition-colors min-h-[44px] touch-manipulation ${
                currentTab === 'teacher-portal'
                  ? 'text-indigo-600 dark:text-indigo-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {currentTab === 'teacher-portal' && <span className="absolute top-0 h-0.5 w-6 rounded-full bg-indigo-600 dark:bg-indigo-400" />}
              <GraduationCap className="h-5 w-5" />
              <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">{navT.teacherShort}</span>
            </button>

            <button
              onClick={() => setCurrentTab('student-portal')}
              className={`relative flex flex-col items-center justify-center flex-1 py-1 transition-colors min-h-[44px] touch-manipulation ${
                currentTab === 'student-portal'
                  ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {currentTab === 'student-portal' && <span className="absolute top-0 h-0.5 w-6 rounded-full bg-emerald-600 dark:bg-emerald-400" />}
              <BookOpen className="h-5 w-5" />
              <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">{navT.studentShort}</span>
              {studentUnpaidCount > 0 && (
                <span className="absolute top-1 right-2 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-black tabular-nums text-white shadow-xs">
                  {studentUnpaidCount}
                </span>
              )}
            </button>

            <button
              onClick={() => setCurrentTab('teacher-students')}
              className={`relative flex flex-col items-center justify-center flex-1 py-1 transition-colors min-h-[44px] touch-manipulation ${
                currentTab === 'teacher-students'
                  ? 'text-indigo-600 dark:text-indigo-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {currentTab === 'teacher-students' && <span className="absolute top-0 h-0.5 w-6 rounded-full bg-indigo-600 dark:bg-indigo-400" />}
              <Users className="h-5 w-5" />
              <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">{navT.students}</span>
              {teacherPendingRequestsCount > 0 && (
                <span className="absolute top-1 right-2 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-black tabular-nums text-white shadow-xs">
                  {teacherPendingRequestsCount}
                </span>
              )}
            </button>

            <button
              onClick={() => setCurrentTab('calendar')}
              className={`relative flex flex-col items-center justify-center flex-1 py-1 transition-colors min-h-[44px] touch-manipulation ${
                currentTab === 'calendar'
                  ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {currentTab === 'calendar' && <span className="absolute top-0 h-0.5 w-6 rounded-full bg-emerald-600 dark:bg-emerald-400" />}
              <Calendar className="h-5 w-5" />
              <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">{navT.calendarShort}</span>
            </button>
          </>
        )}

        {/* Perfil (Componente Global Universal accesible por todos los roles) */}
        <button
          onClick={() => setCurrentTab('profile')}
          className={`relative flex flex-col items-center justify-center flex-1 py-1 transition-colors min-h-[44px] touch-manipulation ${
            currentTab === 'profile'
              ? 'text-emerald-600 dark:text-emerald-400 font-bold'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          {currentTab === 'profile' && <span className="absolute top-0 h-0.5 w-6 rounded-full bg-emerald-600 dark:bg-emerald-400" />}
          {currentUser?.photoURL ? (
            <img
              src={currentUser.photoURL}
              alt={currentUser.name}
              className={`h-5 w-5 rounded-full object-cover border ${
                currentTab === 'profile' ? 'border-emerald-500 ring-1 ring-emerald-500' : 'border-emerald-500/60'
              }`}
            />
          ) : (
            <User className="h-5 w-5" />
          )}
          <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">
            {navT.profile}
          </span>
        </button>
      </div>
    </div>
  );
};
