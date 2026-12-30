import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/router';
import AdminLayout from '@finanzas/components/layout/AdminLayout';
import { useAuth } from '@finanzas/context/AuthContext';
import { useToast } from '@finanzas/components/ui/Toast';
import {
  CurrencyDollarIcon,
  CalculatorIcon,
  ClockIcon,
  LockClosedIcon,
} from '@heroicons/react/24/outline';
import CoachTarifarioTab from '@finanzas/components/nomina/CoachTarifarioTab';
import CoachPayrollGeneratorTab from '@finanzas/components/nomina/CoachPayrollGeneratorTab';
import CoachPayrollHistoryTab from '@finanzas/components/nomina/CoachPayrollHistoryTab';

const VALID_TABS = ['tarifario', 'generador', 'historial'];

export default function NominaCoachesView() {
  const router = useRouter();
  const { checkPermission, roleLoading } = useAuth();
  const toast = useToast();

  const [activeTab, setActiveTab] = useState('tarifario');
  const [historyRefreshTrigger, setHistoryRefreshTrigger] = useState(0);

  const canViewPayroll = checkPermission('finanzas.payroll.view');
  const canEditRate = checkPermission('finanzas.payroll.edit');
  const canCreatePayroll = checkPermission('finanzas.payroll.create');
  const canClosePayroll = checkPermission('finanzas.payroll.close');
  const canExportPayroll = checkPermission('finanzas.payroll.export');

  useEffect(() => {
    const qTab = String(router.query?.tab || '').toLowerCase();
    if (VALID_TABS.includes(qTab)) {
      setActiveTab(qTab);
    }
  }, [router.query?.tab]);

  const handleTabChange = (nextTab) => {
    setActiveTab(nextTab);
    router.replace(
      { pathname: '/finanzas/nomina-coaches', query: { tab: nextTab } },
      undefined,
      { shallow: true }
    );
  };

  if (!roleLoading && !canViewPayroll) {
    return (
      <AdminLayout
        title="Nómina de Coaches"
        breadcrumbs={[
          { name: 'Inicio', href: '/finanzas/dashboard' },
          { name: 'Nómina de Coaches', href: '/finanzas/nomina-coaches' },
        ]}
      >
        <div className="bg-white rounded-2xl border border-red-200 p-10 text-center max-w-xl mx-auto mt-8 space-y-3">
          <LockClosedIcon className="h-10 w-10 text-red-500 mx-auto" />
          <h2 className="text-xl font-bold text-gray-900">Acceso restringido</h2>
          <p className="text-sm text-gray-600">
            No cuentas con el permiso <code>finanzas.payroll.view</code> para consultar tarifas salariales ni nóminas de coaches.
          </p>
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      title="Nómina de Coaches"
      breadcrumbs={[
        { name: 'Inicio', href: '/finanzas/dashboard' },
        { name: 'Nómina de Coaches', href: '/finanzas/nomina-coaches' },
      ]}
    >
      <div className="space-y-6">
        {/* Encabezado */}
        <div className="bg-white rounded-2xl border border-gray-200 p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-[#1c4040]">Nómina de Coaches</h1>
            <p className="text-sm text-gray-500 mt-1">
              Tarifario por hora, cálculo semanal automático desde horarios de Directorio, historial y exportaciones PDF/Excel.
            </p>
            <p className="text-xs text-gray-400 mt-1">
              Nota: Esta herramienta genera reportes administrativos basados en horas habituales programadas y no crea egresos automáticos en Transacciones.
            </p>
          </div>

          {/* Navegación por pestañas */}
          <div className="inline-flex flex-wrap rounded-xl bg-gray-100 p-1 gap-1 self-start lg:self-auto">
            <button
              type="button"
              onClick={() => handleTabChange('tarifario')}
              className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-all ${
                activeTab === 'tarifario'
                  ? 'bg-white text-[#1c4040] shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <CurrencyDollarIcon className="h-4 w-4" />
              Tarifario
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('generador')}
              className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-all ${
                activeTab === 'generador'
                  ? 'bg-white text-[#1c4040] shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <CalculatorIcon className="h-4 w-4" />
              Nómina semanal
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('historial')}
              className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-all ${
                activeTab === 'historial'
                  ? 'bg-white text-[#1c4040] shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <ClockIcon className="h-4 w-4" />
              Historial y exportaciones
            </button>
          </div>
        </div>

        {/* Contenido de pestaña activa */}
        {activeTab === 'tarifario' && (
          <CoachTarifarioTab canEditRate={canEditRate} toast={toast} />
        )}

        {activeTab === 'generador' && (
          <CoachPayrollGeneratorTab
            canCreatePayroll={canCreatePayroll}
            onPayrollCreated={() => {
              setHistoryRefreshTrigger((n) => n + 1);
              handleTabChange('historial');
            }}
            toast={toast}
          />
        )}

        {activeTab === 'historial' && (
          <CoachPayrollHistoryTab
            canCreatePayroll={canCreatePayroll}
            canClosePayroll={canClosePayroll}
            canExportPayroll={canExportPayroll}
            refreshTrigger={historyRefreshTrigger}
            toast={toast}
          />
        )}
      </div>
    </AdminLayout>
  );
}
