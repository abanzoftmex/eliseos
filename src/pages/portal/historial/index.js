import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  History as HistoryIcon,
  Activity as ActivityIcon,
  Clock,
  Calendar as CalendarIcon,
  ChevronLeft,
  CheckCircle2,
  XCircle,
  MapPin,
  ArrowDownWideNarrow,
} from 'lucide-react';
import PortalLayout, { usePortal } from '@/components/portal/PortalLayout';
import {
  getActivityDateStr,
  getActivityTime,
  formatActivityDate,
  getActivityDisplayStatus,
  isActivitySessionPast,
} from '@/utils/activityScheduleUtils';

function HistorialContent() {
  const data = usePortal();
  const [filter, setFilter] = useState('todas'); // todas, completadas, canceladas

  const activities = data?.activities ?? [];

  const historyActivities = useMemo(() => {
    let filtered = [...activities].sort((a, b) => {
      const dA = getActivityDateStr(a) || '';
      const dB = getActivityDateStr(b) || '';
      if (dA !== dB) return dB.localeCompare(dA);
      return (getActivityTime(b) || '').localeCompare(getActivityTime(a) || '');
    });

    if (filter === 'completadas') {
      filtered = filtered.filter((a) => a.estado === 'completada' || a.estado === 'asistida');
    } else if (filter === 'canceladas') {
      filtered = filtered.filter((a) => a.estado === 'cancelada' || a.estado === 'no_asistio');
    }

    return filtered;
  }, [activities, filter]);

  return (
    <div className="max-w-5xl mx-auto space-y-10 pb-20">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 animate-fade-in">
        <div className="flex items-center gap-5">
          <Link
            href="/portal/dashboard"
            className="w-10 h-10 rounded-xl bg-white border border-science-100 flex items-center justify-center text-science-400 hover:text-primary hover:border-primary/20 transition-all shadow-sm"
          >
            <ChevronLeft size={20} />
          </Link>
          <div>
            <h1 className="text-4xl font-black text-science-900 tracking-tight">Historial</h1>
            <p className="text-science-500 font-medium mt-1 flex items-center gap-2">
              <HistoryIcon size={16} className="text-primary" />
              Registro completo de tus actividades
            </p>
          </div>
        </div>

        <div className="flex bg-white p-1 rounded-2xl border border-science-100 shadow-sm h-fit">
          {[
            { id: 'todas', label: 'Todas' },
            { id: 'completadas', label: 'Completadas' },
            { id: 'canceladas', label: 'Canceladas' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setFilter(t.id)}
              className={`px-5 py-2.5 rounded-xl transition-all text-[10px] font-black uppercase tracking-widest ${
                filter === t.id
                  ? 'bg-science-900 text-white shadow-lg'
                  : 'text-science-400 hover:text-science-600'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main List */}
      <div className="animate-fade-in [animation-delay:0.1s]">
        {historyActivities.length === 0 ? (
          <div className="text-center py-32 bg-white rounded-[2.5rem] border border-science-100 border-dashed">
            <ActivityIcon size={48} className="mx-auto text-science-100 mb-6" />
            <h3 className="text-xl font-black text-science-900 mb-2">Sin registros encontrados</h3>
            <p className="text-science-400 font-medium">
              No hay actividades que coincidan con tu filtro.
            </p>
          </div>
        ) : (
          <div className="bg-white rounded-[2.5rem] border border-science-100 shadow-sm overflow-hidden">
            <div className="p-8 border-b border-science-50 bg-science-50/30 flex items-center justify-between">
              <span className="text-[10px] font-black text-science-400 uppercase tracking-[0.2em]">
                {historyActivities.length} Actividades registradas
              </span>
              <ArrowDownWideNarrow size={16} className="text-science-200" />
            </div>

            <div className="divide-y divide-science-50">
              {historyActivities.map((activity) => {
                const dateStr = getActivityDateStr(activity);
                const hora = getActivityTime(activity) || '--:--';
                const statusInfo = getActivityDisplayStatus(activity);
                const isFuture = !isActivitySessionPast(activity) && statusInfo.key === 'programada';

                const iconWrapClass =
                  statusInfo.tone === 'success'
                    ? 'bg-green-50 border-green-100 text-green-500'
                    : statusInfo.tone === 'danger'
                    ? 'bg-red-50 border-red-100 text-red-500'
                    : statusInfo.tone === 'primary'
                    ? 'bg-sky-50 border-sky-100 text-sky-600'
                    : 'bg-science-50 border-science-100 text-science-400';

                const badgeClass =
                  statusInfo.tone === 'success'
                    ? 'bg-green-50 border-green-100 text-green-600'
                    : statusInfo.tone === 'danger'
                    ? 'bg-red-50 border-red-100 text-red-600'
                    : statusInfo.tone === 'primary'
                    ? 'bg-sky-50 border-sky-100 text-sky-700'
                    : 'bg-science-50 border-science-100 text-science-600';

                return (
                  <div
                    key={activity.id}
                    className={`p-8 flex flex-col md:flex-row md:items-center justify-between gap-6 hover:bg-science-50/50 transition-colors group ${
                      isFuture ? 'bg-sky-50/20' : ''
                    }`}
                  >
                    <div className="flex items-center gap-6">
                      <div
                        className={`w-14 h-14 rounded-2xl flex items-center justify-center border transition-all duration-500 shrink-0 ${iconWrapClass}`}
                      >
                        <ActivityIcon size={24} />
                      </div>
                      <div>
                        <div className="flex items-center gap-3 flex-wrap">
                          <p className="text-base font-black text-science-900 tracking-tight group-hover:text-primary transition-colors">
                            {activity.classData?.nombre || activity.nombre || 'Sesión técnica'}
                          </p>
                          {activity.classData?.ubicacion && (
                            <span className="text-[9px] font-bold text-science-400 uppercase tracking-widest flex items-center gap-1">
                              <MapPin size={10} /> {activity.classData.ubicacion}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-3 mt-1.5">
                          <span className="flex items-center gap-1.5 text-[10px] font-bold text-science-400 uppercase tracking-widest">
                            <CalendarIcon size={12} className="text-primary" />{' '}
                            {formatActivityDate(dateStr)}
                          </span>
                          <span className="flex items-center gap-1.5 text-[10px] font-bold text-science-400 uppercase tracking-widest">
                            <Clock size={12} className="text-primary" /> {hora}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col md:items-end gap-1">
                      <div
                        className={`px-4 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest border flex items-center gap-2 ${badgeClass}`}
                      >
                        {statusInfo.tone === 'success' ? (
                          <CheckCircle2 size={12} />
                        ) : statusInfo.tone === 'danger' ? (
                          <XCircle size={12} />
                        ) : (
                          <Clock size={12} />
                        )}
                        {statusInfo.label}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function HistorialPage() {
  return (
    <PortalLayout>
      <HistorialContent />
    </PortalLayout>
  );
}
