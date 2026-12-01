import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AcademyDataProvider } from './context/AcademyDataContext';
import { FinanceProvider, TeacherFinancialSummary } from './context/FinanceContext';
import { ModerationProvider } from './context/ModerationContext';
import { Header } from './components/Header';
import { DashboardView } from './components/DashboardView';
import { PaymentsView } from './components/PaymentsView';
import { TeachersView } from './components/TeachersView';
import { ActivitiesView } from './components/ActivitiesView';
import { ExpensesView } from './components/ExpensesView';
import { TeacherPortalView } from './components/TeacherPortalView';
import { TeacherPayoutsView } from './components/TeacherPayoutsView';
import { TeacherStudentsView } from './components/TeacherStudentsView';
import { StudentPortalView } from './components/StudentPortalView';
import { SocioPortalView } from './components/SocioPortalView';
import { ProfileView } from './components/ProfileView';
import { CalendarView } from './components/CalendarView';
import { AdminConfigView } from './components/AdminConfigView';
import { AdminUsersView } from './components/AdminUsersView';
import { AdminFeedbackView } from './components/AdminFeedbackView';
import { FeedbackWidgetModal } from './components/FeedbackWidgetModal';
import { SplashScreen } from './components/SplashScreen';
import { SignInScreen } from './components/SignInScreen';
import { LandingPage } from './components/LandingPage';
import { PrivacyPolicyPage, TermsOfServicePage } from './components/LegalPages';
import { ConditionalNotificationModal } from './components/ConditionalNotificationModal';
import { RecordPaymentModal } from './components/RecordPaymentModal';
import { RecordTeacherPayoutModal } from './components/RecordTeacherPayoutModal';
import { AddStudentModal } from './components/AddStudentModal';
import { AddTeacherModal } from './components/AddTeacherModal';
import { AddActivityModal } from './components/AddActivityModal';
import { AddExpenseModal } from './components/AddExpenseModal';
import { AddSessionModal } from './components/AddSessionModal';
import { EnrollStudentModal } from './components/EnrollStudentModal';
import { SupabaseConfigModal } from './components/SupabaseConfigModal';
import { GoogleAuthModal } from './components/GoogleAuthModal';
import { MobileBottomNav } from './components/MobileBottomNav';
import { PaymentRecord, Student, Teacher, Activity, UserRole } from './types';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { createTranslator } from './lib/i18n';

const MainAppContent: React.FC = () => {
  const {
    currentRole,
    currentTeacherId,
    isAuthModalOpen,
    setIsAuthModalOpen,
    dbError,
    clearDbError,
    isAuthLoading,
    currentUser,
    appConfigs,
    refreshFromSupabase,
    language
  } = useAuth();

  const t = createTranslator(language);

  const [currentTab, setCurrentTab] = useState<string>('dashboard');

  const [isSupabaseConfigOpen, setIsSupabaseConfigOpen] = useState(false);
  const [adminUsersOpenAccountsSignal, setAdminUsersOpenAccountsSignal] = useState<{
    nonce: number;
    openCreateForm?: boolean;
    openBajasAccordion?: boolean;
    openAltasAccordion?: boolean;
  } | null>(null);

  // Estados de modales
  const [isRecordPaymentOpen, setIsRecordPaymentOpen] = useState(false);
  const [editingPayment, setEditingPayment] = useState<PaymentRecord | null>(null);

  const [isTeacherPayoutOpen, setIsTeacherPayoutOpen] = useState(false);
  const [payoutSummary, setPayoutSummary] = useState<TeacherFinancialSummary | null>(null);

  const [isAddStudentOpen, setIsAddStudentOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);

  const [isAddTeacherOpen, setIsAddTeacherOpen] = useState(false);
  const [editingTeacher, setEditingTeacher] = useState<Teacher | null>(null);

  const [isAddActivityOpen, setIsAddActivityOpen] = useState(false);
  const [editingActivity, setEditingActivity] = useState<Activity | null>(null);

  const [isAddExpenseOpen, setIsAddExpenseOpen] = useState(false);

  const [isAddSessionOpen, setIsAddSessionOpen] = useState(false);
  const [sessionTeacherId, setSessionTeacherId] = useState<string | undefined>(undefined);

  const [isEnrollStudentOpen, setIsEnrollStudentOpen] = useState(false);
  const [enrollActivityId, setEnrollActivityId] = useState<string | undefined>(undefined);
  const [teacherPortalClassSelection, setTeacherPortalClassSelection] = useState<{
    activityId: string;
    date: string;
    nonce: number;
  } | null>(null);

  // Enrutamiento público por pathname (/ , /privacidad , /condiciones , /login)
  const normalizePath = (raw: string) => {
    if (!raw || raw === '/') return '/';
    return raw.endsWith('/') ? raw.slice(0, -1) : raw;
  };

  const [currentPath, setCurrentPath] = useState<string>(() =>
    normalizePath(window.location.pathname)
  );

  useEffect(() => {
    const onPopState = () => {
      setCurrentPath(normalizePath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateTo = useCallback((path: string, options?: { replace?: boolean }) => {
    const normalized = normalizePath(path);
    if (normalizePath(window.location.pathname) !== normalized) {
      if (options?.replace) {
        window.history.replaceState({}, '', normalized);
      } else {
        window.history.pushState({}, '', normalized);
      }
    }
    setCurrentPath(normalized);
    if (document.documentElement.dataset.modalScrollLocked !== '1') {
      window.scrollTo(0, 0);
    }
  }, []);

  useEffect(() => {
    if (document.documentElement.dataset.modalScrollLocked !== '1') {
      window.scrollTo(0, 0);
    }
  }, [currentTab, currentPath]);

  // Refrescar datos desde Supabase al cambiar de pestaña o ruta
  const lastRouteRefreshKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (isAuthLoading || !currentUser) {
      lastRouteRefreshKeyRef.current = null;
      return;
    }
    if (currentPath === '/privacidad' || currentPath === '/condiciones') {
      return;
    }
    const refreshKey = `${currentUser.id}:${currentTab}:${currentPath}`;
    if (lastRouteRefreshKeyRef.current === refreshKey) {
      return;
    }
    lastRouteRefreshKeyRef.current = refreshKey;
    void refreshFromSupabase({ force: false });
  }, [currentTab, currentPath, isAuthLoading, currentUser, refreshFromSupabase]);

  // Estado para la Splash Screen (solo una vez por sesión del navegador cuando hay sesión activa)
  const [showSplash, setShowSplash] = useState(() => {
    try {
      return sessionStorage.getItem('triskell_splash_shown') !== '1';
    } catch {
      return true;
    }
  });

  // Estado para el Comunicado Emergente condicional (app_config.popup_notification)
  const [isConditionalPopupOpen, setIsConditionalPopupOpen] = useState(false);
  const [popupMessage, setPopupMessage] = useState('');
  const hasCheckedPopupRef = useRef(false);

  useEffect(() => {
    if (!currentUser) {
      hasCheckedPopupRef.current = false;
      return;
    }
    if (isAuthLoading || !currentUser.access || showSplash || hasCheckedPopupRef.current) {
      return;
    }
    const popupCfg = appConfigs.find(c => c.config_key === 'popup_notification');
    if (!popupCfg) return;
    hasCheckedPopupRef.current = true;
    if (popupCfg.is_active && popupCfg.config_value) {
      try {
        const isDismissed = sessionStorage.getItem('triskell_popup_dismissed');
        if (!isDismissed) {
          setPopupMessage(popupCfg.config_value);
          setIsConditionalPopupOpen(true);
        }
      } catch {
        setPopupMessage(popupCfg.config_value);
        setIsConditionalPopupOpen(true);
      }
    }
  }, [isAuthLoading, currentUser, showSplash, appConfigs]);

  // Finalizar splash screen (memoizado para no reiniciar el temporizador de SplashScreen)
  const handleSplashFinish = useCallback(() => {
    try {
      sessionStorage.setItem('triskell_splash_shown', '1');
    } catch {
      // ignore storage errors
    }
    setShowSplash(false);
  }, []);

  const isStrictSocio = Boolean(
    currentUser && currentUser.role === UserRole.Socio && currentRole === UserRole.Socio
  );

  const handleTabChange = useCallback(
    (nextTab: string) => {
      if (nextTab !== 'admin-users') {
        setAdminUsersOpenAccountsSignal(null);
      }
      setCurrentTab(nextTab);
      if (nextTab === 'socio-portal' && isStrictSocio) {
        navigateTo('/portal-socio', { replace: true });
      } else if (currentPath === '/portal-socio') {
        navigateTo('/', { replace: true });
      }
    },
    [isStrictSocio, currentPath, navigateTo]
  );

  const handleOpenAccessAccounts = useCallback(
    (openCreateForm = false) => {
      handleTabChange('admin-users');
      setAdminUsersOpenAccountsSignal(prev => ({
        nonce: (prev?.nonce || 0) + 1,
        openCreateForm
      }));
    },
    [handleTabChange]
  );

  const handleReviewAssociationWithdrawals = useCallback(() => {
    handleTabChange('admin-users');
    setAdminUsersOpenAccountsSignal(prev => ({
      nonce: (prev?.nonce || 0) + 1,
      openCreateForm: false,
      openBajasAccordion: true
    }));
  }, [handleTabChange]);

  const availableTabsForRole = useMemo(() => {
    switch (currentRole) {
      case UserRole.Admin:
        return ['dashboard', 'admin-users', 'calendar', 'payments', 'teachers', 'activities', 'expenses', 'admin-config', 'admin-feedback', 'teacher-portal', 'student-portal', 'profile'];
      case UserRole.Monitor:
        return ['teacher-portal', 'teacher-students', 'calendar', 'activities', 'teacher-payouts', 'profile'];
      case UserRole.Alumno:
        return ['student-portal', 'calendar', 'activities', 'profile'];
      case UserRole.Socio:
        return isStrictSocio
          ? ['socio-portal', 'calendar', 'activities', 'profile']
          : ['calendar', 'activities', 'profile'];
      case UserRole.Hibrido:
        return ['teacher-portal', 'teacher-students', 'student-portal', 'calendar', 'activities', 'teacher-payouts', 'profile'];
      default:
        return ['dashboard', 'calendar', 'profile'];
    }
  }, [currentRole, isStrictSocio]);

  useEffect(() => {
    if (!availableTabsForRole.includes(currentTab)) {
      setCurrentTab(availableTabsForRole[0]);
    }
  }, [availableTabsForRole, currentTab]);

  const handleOpenClassControl = useCallback(
    (activityId: string, date: string) => {
      if (!availableTabsForRole.includes('teacher-portal')) return;
      setTeacherPortalClassSelection(prev => ({
        activityId,
        date,
        nonce: (prev?.nonce || 0) + 1
      }));
      handleTabChange('teacher-portal');
    },
    [availableTabsForRole, handleTabChange]
  );

  // Redirigir automáticamente al Portal correspondiente al iniciar sesión
  const lastAuthUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!currentUser || !currentUser.access) {
      lastAuthUserIdRef.current = null;
      return;
    }

    if (lastAuthUserIdRef.current !== currentUser.id) {
      lastAuthUserIdRef.current = currentUser.id;
      const defaultPortalTab =
        currentUser.role === UserRole.Admin
          ? 'dashboard'
          : currentUser.role === UserRole.Alumno
          ? 'student-portal'
          : currentUser.role === UserRole.Socio
          ? 'socio-portal'
          : 'teacher-portal';
      setCurrentTab(defaultPortalTab);
      if (currentUser.role === UserRole.Socio) {
        navigateTo('/portal-socio', { replace: currentPath === '/login' });
      } else if (currentPath === '/login' || currentPath === '/portal-socio') {
        navigateTo('/', { replace: true });
      }
    }
  }, [currentUser, currentPath, navigateTo]);

  useEffect(() => {
    if (currentUser?.role === UserRole.Socio && isStrictSocio) {
      if (currentPath === '/portal-socio' && currentTab !== 'socio-portal') {
        setCurrentTab('socio-portal');
      }
      return;
    }
    if (currentPath === '/portal-socio') {
      if (currentTab === 'socio-portal') {
        setCurrentTab(availableTabsForRole[0] || 'dashboard');
      }
      navigateTo('/', { replace: true });
    }
  }, [isAuthLoading, currentUser, currentPath, isStrictSocio, currentTab, availableTabsForRole, navigateTo]);

  // Handlers para abrir modales
  const handleOpenRecordPayment = (payment?: PaymentRecord) => {
    setEditingPayment(payment || null);
    setIsRecordPaymentOpen(true);
  };

  const handleOpenTeacherPayout = (summary: TeacherFinancialSummary) => {
    setPayoutSummary(summary);
    setIsTeacherPayoutOpen(true);
  };

  const handleOpenAddStudent = (student?: Student) => {
    if (currentRole !== UserRole.Admin) return;
    setEditingStudent(student || null);
    setIsAddStudentOpen(true);
  };

  const handleOpenAddTeacher = (teacher?: Teacher) => {
    setEditingTeacher(teacher || null);
    setIsAddTeacherOpen(true);
  };

  const handleOpenAddActivity = (activity?: Activity) => {
    setEditingActivity(activity || null);
    setIsAddActivityOpen(true);
  };

  const handleOpenAddSession = (teacherId?: string) => {
    const isTeacherPerspective = currentRole === UserRole.Monitor || currentRole === UserRole.Hibrido;
    setSessionTeacherId(teacherId || (isTeacherPerspective ? currentTeacherId : undefined));
    setIsAddSessionOpen(true);
  };

  // Rutas legales públicas accesibles siempre sin autenticación ni splash screen
  if (currentPath === '/privacidad') {
    return (
      <PrivacyPolicyPage
        onNavigate={navigateTo}
        onSignIn={() => navigateTo(currentUser ? '/' : '/login')}
      />
    );
  }

  if (currentPath === '/condiciones') {
    return (
      <TermsOfServicePage
        onNavigate={navigateTo}
        onSignIn={() => navigateTo(currentUser ? '/' : '/login')}
      />
    );
  }

  // Esperar verificación inicial de credenciales antes de decidir Landing / Portal
  if (isAuthLoading) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-white px-4">
        <div className="h-10 w-10 rounded-full border-2 border-emerald-500/30 border-t-emerald-400 animate-spin mb-3" />
        <span className="text-xs font-semibold text-slate-300">
          {t('app.verifyingSession')}
        </span>
      </div>
    );
  }

  // Si no hay usuario autenticado o tiene access=false: servir Landing Pública o SignInScreen
  if (!currentUser || !currentUser.access) {
    if (currentPath === '/login' || currentPath === '/portal-socio' || Boolean(dbError)) {
      return (
        <SignInScreen
          onNavigate={navigateTo}
          onSuccess={() => navigateTo('/', { replace: true })}
        />
      );
    }

    return (
      <LandingPage
        onNavigate={navigateTo}
        onSignIn={() => navigateTo('/login')}
      />
    );
  }

  // Renderizar Splash Screen al iniciar sesión autenticada
  if (showSplash) {
    return <SplashScreen onFinish={handleSplashFinish} />;
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col font-sans transition-colors duration-200">
      <Header
        currentTab={currentTab}
        setCurrentTab={handleTabChange}
        onOpenRecordPayment={() => handleOpenRecordPayment()}
        onOpenAddStudent={() => handleOpenAddStudent()}
        onOpenAddTeacher={() => handleOpenAddTeacher()}
        onOpenAddExpense={() => setIsAddExpenseOpen(true)}
        onOpenAddSession={() => handleOpenAddSession()}
        onOpenSupabaseModal={() => setIsSupabaseConfigOpen(true)}
        onOpenUserManagement={(openCreateForm?: boolean) =>
          handleOpenAccessAccounts(Boolean(openCreateForm))
        }
      />

      <main className="flex-1 mx-auto max-w-7xl w-full px-3 sm:px-6 lg:px-8 pt-3 sm:pt-5 pb-4 md:pb-6">
        {/* Banner de Errores de Base de Datos y Permisos RLS */}
        {dbError && (
          <div className="mb-4 rounded-2xl border border-rose-300 dark:border-rose-900 bg-rose-50/95 dark:bg-rose-950/80 p-4 text-xs shadow-lg backdrop-blur-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in">
            <div className="flex items-start gap-3 text-rose-800 dark:text-rose-200">
              <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <div>
                <p className="font-bold text-sm">{t('app.dbErrorTitle')}</p>
                <p className="mt-0.5 leading-relaxed">{dbError}</p>
              </div>
            </div>
            <div className="flex w-full sm:w-auto items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setIsAuthModalOpen(true)}
                className="flex-1 sm:flex-none min-h-[44px] sm:min-h-0 inline-flex items-center justify-center rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold px-3.5 py-2 transition text-xs shadow-xs"
              >
                {t('app.authenticateSupabase')}
              </button>
              <button
                type="button"
                onClick={clearDbError}
                className="flex-1 sm:flex-none min-h-[44px] sm:min-h-0 inline-flex items-center justify-center rounded-xl border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 font-semibold px-3.5 py-2 transition text-xs hover:bg-rose-50"
              >
                {t('app.close')}
              </button>
            </div>
          </div>
        )}
        <>
            {currentTab === 'dashboard' && availableTabsForRole.includes('dashboard') && (
              <DashboardView
                onOpenRecordPayment={handleOpenRecordPayment}
                onOpenAddSession={handleOpenAddSession}
                onOpenAddExpense={() => setIsAddExpenseOpen(true)}
                onNavigateToTab={handleTabChange}
                onReviewWithdrawalRequests={handleReviewAssociationWithdrawals}
              />
            )}

            {currentTab === 'payments' && availableTabsForRole.includes('payments') && (
              <PaymentsView
                onOpenRecordPayment={handleOpenRecordPayment}
                onOpenAddStudent={() => handleOpenAddStudent()}
              />
            )}

            {currentTab === 'teachers' && availableTabsForRole.includes('teachers') && (
              <TeachersView
                onOpenTeacherPayout={handleOpenTeacherPayout}
                onOpenAddTeacher={handleOpenAddTeacher}
                onOpenAddSession={handleOpenAddSession}
              />
            )}

            {currentTab === 'activities' && availableTabsForRole.includes('activities') && (
              <ActivitiesView
                onOpenAddActivity={handleOpenAddActivity}
                onOpenAddStudent={() => handleOpenAddStudent()}
                onOpenEnrollStudent={(activityId?: string) => {
                  setEnrollActivityId(activityId);
                  setIsEnrollStudentOpen(true);
                }}
                onOpenClassControl={
                  availableTabsForRole.includes('teacher-portal')
                    ? handleOpenClassControl
                    : undefined
                }
              />
            )}

            {currentTab === 'expenses' && availableTabsForRole.includes('expenses') && (
              <ExpensesView
                onOpenAddExpense={() => setIsAddExpenseOpen(true)}
              />
            )}

            {currentTab === 'teacher-portal' && availableTabsForRole.includes('teacher-portal') && (
              <TeacherPortalView
                onOpenAddSession={handleOpenAddSession}
                onOpenRecordPayment={() => handleOpenRecordPayment()}
                onOpenAddActivity={(activity?: Activity) => handleOpenAddActivity(activity)}
                onOpenAddStudent={() => handleOpenAddStudent()}
                onOpenEnrollStudent={(activityId?: string) => {
                  setEnrollActivityId(activityId);
                  setIsEnrollStudentOpen(true);
                }}
                onNavigateToProfile={() => handleTabChange('profile')}
                initialClassSelection={teacherPortalClassSelection}
              />
            )}

            {currentTab === 'teacher-payouts' && availableTabsForRole.includes('teacher-payouts') && (
              <TeacherPayoutsView
                onOpenClassControl={
                  availableTabsForRole.includes('teacher-portal')
                    ? handleOpenClassControl
                    : undefined
                }
              />
            )}

            {currentTab === 'teacher-students' && availableTabsForRole.includes('teacher-students') && (
              <TeacherStudentsView
                onOpenEnrollStudent={(activityId?: string) => {
                  setEnrollActivityId(activityId);
                  setIsEnrollStudentOpen(true);
                }}
              />
            )}

            {currentTab === 'student-portal' && availableTabsForRole.includes('student-portal') && (
              <StudentPortalView
                onNavigateToProfile={() => handleTabChange('profile')}
              />
            )}

            {currentTab === 'socio-portal' && isStrictSocio && availableTabsForRole.includes('socio-portal') && (
              <SocioPortalView
                onNavigateToTab={handleTabChange}
                onNavigateHome={() => navigateTo('/')}
              />
            )}

            {currentTab === 'calendar' && availableTabsForRole.includes('calendar') && (
              <CalendarView
                onOpenAddSession={handleOpenAddSession}
                onNavigateToActivities={() => handleTabChange('activities')}
                onOpenClassControl={
                  availableTabsForRole.includes('teacher-portal')
                    ? handleOpenClassControl
                    : undefined
                }
              />
            )}

            {currentTab === 'admin-config' && availableTabsForRole.includes('admin-config') && (
              <AdminConfigView onOpenSupabaseModal={() => setIsSupabaseConfigOpen(true)} />
            )}
            {currentTab === 'admin-feedback' && availableTabsForRole.includes('admin-feedback') && (
              <AdminFeedbackView />
            )}

            {currentTab === 'admin-users' && availableTabsForRole.includes('admin-users') && (
              <AdminUsersView
                onOpenAddStudent={handleOpenAddStudent}
                onOpenAddTeacher={handleOpenAddTeacher}
                onOpenEnrollStudent={(activityId?: string) => {
                  setEnrollActivityId(activityId);
                  setIsEnrollStudentOpen(true);
                }}
                openAccountsSignal={adminUsersOpenAccountsSignal}
              />
            )}

            {currentTab === 'profile' && availableTabsForRole.includes('profile') && (
              <ProfileView
                onNavigate={navigateTo}
                onNavigateToTab={handleTabChange}
              />
            )}
          </>
      </main>

      {/* Pie de página sutil */}
      <footer className="border-t border-slate-200/80 dark:border-slate-800 pt-3 pb-[calc(4.25rem+env(safe-area-inset-bottom))] md:py-4 px-3 text-center text-xs text-slate-500 dark:text-slate-400 no-print">
        <div className="flex items-center justify-center gap-2 mb-1">
          <span className="font-extrabold tracking-tight text-slate-800 dark:text-slate-200">
            A.C.TRISKELL
          </span>
          <span>·</span>
          <span>{t('app.footerTitle')}</span>
        </div>
        <p className="text-[11px] text-slate-400">
          {t('app.footerDescription')}
        </p>
        <div className="mt-2 flex items-center justify-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
          <a
            href="/privacidad"
            onClick={(e) => {
              e.preventDefault();
              navigateTo('/privacidad');
            }}
            className="hover:text-slate-900 dark:hover:text-white underline underline-offset-4"
          >
            {t('app.privacyPolicy')}
          </a>
          <span aria-hidden="true">·</span>
          <a
            href="/condiciones"
            onClick={(e) => {
              e.preventDefault();
              navigateTo('/condiciones');
            }}
            className="hover:text-slate-900 dark:hover:text-white underline underline-offset-4"
          >
            {t('app.termsOfService')}
          </a>
        </div>
      </footer>

      {/* Modales */}

      {isRecordPaymentOpen && (
        <RecordPaymentModal
          isOpen={isRecordPaymentOpen}
          onClose={() => {
            setIsRecordPaymentOpen(false);
            setEditingPayment(null);
          }}
          initialPayment={editingPayment}
        />
      )}

      {isTeacherPayoutOpen && (
        <RecordTeacherPayoutModal
          summary={payoutSummary}
          onClose={() => {
            setIsTeacherPayoutOpen(false);
            setPayoutSummary(null);
          }}
        />
      )}

      {isAddStudentOpen && (
        <AddStudentModal
          isOpen={isAddStudentOpen}
          onClose={() => {
            setIsAddStudentOpen(false);
            setEditingStudent(null);
          }}
          studentToEdit={editingStudent}
        />
      )}

      {isAddTeacherOpen && (
        <AddTeacherModal
          isOpen={isAddTeacherOpen}
          onClose={() => {
            setIsAddTeacherOpen(false);
            setEditingTeacher(null);
          }}
          teacherToEdit={editingTeacher}
        />
      )}

      {isAddActivityOpen && (
        <AddActivityModal
          isOpen={isAddActivityOpen}
          onClose={() => {
            setIsAddActivityOpen(false);
            setEditingActivity(null);
          }}
          activityToEdit={editingActivity}
          defaultTeacherId={currentRole !== UserRole.Admin ? currentTeacherId : undefined}
          lockTeacherSelection={currentRole !== UserRole.Admin}
        />
      )}

      {isAddExpenseOpen && (
        <AddExpenseModal
          isOpen={isAddExpenseOpen}
          onClose={() => setIsAddExpenseOpen(false)}
        />
      )}

      {isAddSessionOpen && (
        <AddSessionModal
          isOpen={isAddSessionOpen}
          onClose={() => {
            setIsAddSessionOpen(false);
            setSessionTeacherId(undefined);
          }}
          defaultTeacherId={sessionTeacherId}
        />
      )}

      {isEnrollStudentOpen && (
        <EnrollStudentModal
          isOpen={isEnrollStudentOpen}
          onClose={() => {
            setIsEnrollStudentOpen(false);
            setEnrollActivityId(undefined);
          }}
          initialActivityId={enrollActivityId}
          allowedTeacherId={
            currentRole === UserRole.Monitor || currentRole === UserRole.Hibrido
              ? currentTeacherId
              : undefined
          }
        />
      )}

      {isSupabaseConfigOpen && (
        <SupabaseConfigModal
          isOpen={isSupabaseConfigOpen}
          onClose={() => setIsSupabaseConfigOpen(false)}
        />
      )}

      {/* Modal de Autenticación con Google */}
      <GoogleAuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
      />

      {/* Pop-up de Comunicado Condicional tras Splash Screen */}
      <ConditionalNotificationModal
        isOpen={isConditionalPopupOpen}
        onClose={() => setIsConditionalPopupOpen(false)}
        message={popupMessage}
      />

      {/* Widget Flotante de Feedback e Incidencias (controlado desde app_config) */}
      <FeedbackWidgetModal currentTab={currentTab} />

      {/* Barra de Navegación Inferior Nativa en Móviles */}
      <MobileBottomNav
        currentTab={currentTab}
        setCurrentTab={handleTabChange}
        onOpenRecordPayment={() => handleOpenRecordPayment()}
      />
    </div>
  );
};

export default function App() {
  useEffect(() => {
    let isLocked = false;
    let savedScrollY = 0;
    let prevStyles: {
      htmlOverflow: string;
      htmlOverscroll: string;
      bodyOverflow: string;
      bodyOverscroll: string;
      bodyPosition: string;
      bodyTop: string;
      bodyLeft: string;
      bodyRight: string;
      bodyWidth: string;
      bodyPaddingRight: string;
    } | null = null;

    const hasOpenModal = (): boolean => {
      const candidates = document.querySelectorAll<HTMLElement>(
        '.fixed.inset-0, [role="dialog"], [aria-modal="true"]'
      );
      for (const el of candidates) {
        if (el.classList.contains('pointer-events-none')) continue;
        if (
          el.classList.contains('z-40') &&
          !el.matches('[role="dialog"], [aria-modal="true"]')
        ) {
          continue;
        }
        const computed = window.getComputedStyle(el);
        if (computed.display === 'none' || computed.visibility === 'hidden') {
          continue;
        }
        return true;
      }
      return false;
    };

    const lockScroll = () => {
      if (isLocked) return;
      isLocked = true;
      savedScrollY =
        window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
      const scrollbarWidth = Math.max(
        0,
        window.innerWidth - document.documentElement.clientWidth
      );
      const htmlEl = document.documentElement;
      const bodyEl = document.body;
      prevStyles = {
        htmlOverflow: htmlEl.style.overflow,
        htmlOverscroll: htmlEl.style.overscrollBehavior,
        bodyOverflow: bodyEl.style.overflow,
        bodyOverscroll: bodyEl.style.overscrollBehavior,
        bodyPosition: bodyEl.style.position,
        bodyTop: bodyEl.style.top,
        bodyLeft: bodyEl.style.left,
        bodyRight: bodyEl.style.right,
        bodyWidth: bodyEl.style.width,
        bodyPaddingRight: bodyEl.style.paddingRight
      };
      htmlEl.style.overflow = 'hidden';
      htmlEl.style.overscrollBehavior = 'none';
      bodyEl.style.overflow = 'hidden';
      bodyEl.style.overscrollBehavior = 'none';
      bodyEl.style.position = 'fixed';
      bodyEl.style.top = `-${savedScrollY}px`;
      bodyEl.style.left = '0';
      bodyEl.style.right = '0';
      bodyEl.style.width = '100%';
      if (scrollbarWidth > 0) {
        bodyEl.style.paddingRight = `${scrollbarWidth}px`;
      }
      htmlEl.dataset.modalScrollLocked = '1';
    };

    const unlockScroll = () => {
      if (!isLocked) return;
      isLocked = false;
      const htmlEl = document.documentElement;
      const bodyEl = document.body;
      if (prevStyles) {
        htmlEl.style.overflow = prevStyles.htmlOverflow;
        htmlEl.style.overscrollBehavior = prevStyles.htmlOverscroll;
        bodyEl.style.overflow = prevStyles.bodyOverflow;
        bodyEl.style.overscrollBehavior = prevStyles.bodyOverscroll;
        bodyEl.style.position = prevStyles.bodyPosition;
        bodyEl.style.top = prevStyles.bodyTop;
        bodyEl.style.left = prevStyles.bodyLeft;
        bodyEl.style.right = prevStyles.bodyRight;
        bodyEl.style.width = prevStyles.bodyWidth;
        bodyEl.style.paddingRight = prevStyles.bodyPaddingRight;
        prevStyles = null;
      }
      delete htmlEl.dataset.modalScrollLocked;
      window.scrollTo({ top: savedScrollY, behavior: 'auto' });
    };

    const syncLock = () => {
      if (hasOpenModal()) {
        lockScroll();
      } else {
        unlockScroll();
      }
    };

    syncLock();
    const observer = new MutationObserver(() => {
      syncLock();
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'aria-hidden']
    });

    return () => {
      observer.disconnect();
      unlockScroll();
    };
  }, []);

  return (
    <AuthProvider>
      <AcademyDataProvider>
        <FinanceProvider>
          <ModerationProvider>
            <MainAppContent />
          </ModerationProvider>
        </FinanceProvider>
      </AcademyDataProvider>
    </AuthProvider>
  );
}
