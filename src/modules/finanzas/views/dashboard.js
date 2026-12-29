import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/router";
import AdminLayout from "@finanzas/components/layout/AdminLayout";
import { useAuth } from "@finanzas/context/AuthContext";
import { useToast } from "@finanzas/components/ui/Toast";
import SummaryCards from "@finanzas/components/dashboard/SummaryCards";
import MonthlyTrendsChart from "@finanzas/components/charts/MonthlyTrendsChart";
import BarConceptChart from "@finanzas/components/charts/BarConceptChart";
import AdvancedDateSelector from "@finanzas/components/dashboard/AdvancedDateSelector";
import { dashboardService } from "@finanzas/lib/services/dashboardService";
import { generalService } from "@finanzas/lib/services/generalService";
import { transactionService } from "@finanzas/lib/services/transactionService";
import { conceptService } from "@finanzas/lib/services/conceptService";
import { recurringExpenseService } from "@finanzas/lib/services/recurringExpenseService";

const Dashboard = () => {
  const router = useRouter();
  const { checkPermission } = useAuth();
  const { error, success } = useToast();
  const canViewPayroll = checkPermission("finanzas.payroll.view");
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState({
    entradas: 0,
    salidas: 0,
    balance: 0,
    totalTransactions: 0,
    entradasCount: 0,
    salidasCount: 0,
  });
  const [conceptData, setConceptData] = useState({});
  const [generalData, setGeneralData] = useState({});

  const [monthlyTrends, setMonthlyTrends] = useState([]);
  const [currentDate, setCurrentDate] = useState(new Date());
  const [currentMonthName, setCurrentMonthName] = useState("");

  useEffect(() => {
    loadDashboardData();
    updateMonthName();
  }, [currentDate]);

  // Separate useEffect for recurring transactions - only on component mount
  useEffect(() => {
    checkAndGenerateRecurringTransactions();
  }, []); // Empty dependency array means it only runs once on mount

  const updateMonthName = () => {
    const monthName = currentDate.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
    setCurrentMonthName(monthName.charAt(0).toUpperCase() + monthName.slice(1));
  };

  const checkAndGenerateRecurringTransactions = async () => {
    try {
      // First, run migration for existing expenses that don't have generatedMonths
      await recurringExpenseService.migrateExistingExpenses();
      
      // Then generate pending transactions for current month
      const generatedTransactions = await recurringExpenseService.generatePendingTransactions();
      
      if (generatedTransactions.length > 0) {
        const currentMonthName = new Date().toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
        success(`🎯 Sistema automático: Se generaron ${generatedTransactions.length} gastos recurrentes para ${currentMonthName}`);
        // Reload dashboard data to reflect the new transactions
        setTimeout(() => {
          loadDashboardData();
        }, 1000);
      }
    } catch (error) {
      console.error("Error auto-generating recurring transactions:", error);
      // Keep it silent for users - no error toast
    }
  };

  // Función para agrupar transacciones por categoría general
  const groupTransactionsByGeneral = async (transactions, concepts) => {
    try {
      // Obtener todas las categorías generales de tipo 'salida' (gastos)
      const generals = await generalService.getByType('salida');
      
      // Crear un mapa de conceptos a categorías generales
      const conceptToGeneralMap = {};
      concepts.forEach(concept => {
        // En la base de datos, el campo que relaciona un concepto con su categoría general es generalId
        conceptToGeneralMap[concept.id] = concept.generalId || 'sin-categoria';
      });
      
      // Crear un mapa de IDs de categorías generales a nombres
      const generalNamesMap = {};
      generals.forEach(general => {
        generalNamesMap[general.id] = general.name;
      });
      
      // Inicializar datos para todas las categorías generales, incluso las que no tienen transacciones
      const generalData = {};
      generals.forEach(general => {
        generalData[general.name] = {
          amount: 0,
          count: 0
        };
      });
      
      // Añadir categoría para conceptos sin categoría general asignada
      generalData['Sin Categoría'] = {
        amount: 0,
        count: 0
      };
      
      // Imprimir para depuración
      console.log('Conceptos:', concepts);
      console.log('Mapa de conceptos a generales:', conceptToGeneralMap);
      console.log('Mapa de nombres de generales:', generalNamesMap);
      
      // Agrupar transacciones por categoría general
      transactions.forEach(transaction => {
        if (transaction.type === 'salida') {
          const conceptId = transaction.conceptId;
          const generalId = conceptToGeneralMap[conceptId] || 'sin-categoria';
          const generalName = generalNamesMap[generalId] || 'Sin Categoría';
          console.log(`Transacción: ${transaction.id}, Concepto: ${conceptId}, General ID: ${generalId}, Nombre General: ${generalName}`);
          
          generalData[generalName].amount += transaction.amount;
          generalData[generalName].count++;
        }
      });
      
      // Filtrar categorías sin transacciones si se desea
      // const filteredGeneralData = Object.fromEntries(
      //   Object.entries(generalData).filter(([_, data]) => data.count > 0)
      // );
      
      return generalData;
    } catch (error) {
      console.error('Error agrupando transacciones por categoría general:', error);
      return {};
    }
  };

  const loadDashboardData = async () => {
    try {
      setLoading(true);

      // Get first and last day of the selected month
      const startOfMonth = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1);
      const endOfMonth = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0, 23, 59, 59);

      // Load all dashboard data in parallel for the selected month
      const [summaryData, conceptsData, trendsData, allTransactions, allConcepts] = await Promise.all([
        dashboardService.getMonthSummary(startOfMonth, endOfMonth),
        dashboardService.getTransactionsByConceptForDateRange(startOfMonth, endOfMonth),
        dashboardService.getMonthlyTrends(),
        transactionService.getByDateRange(startOfMonth, endOfMonth, {}),
        conceptService.getAll(),
      ]);

      // Agrupar transacciones por General (misma estructura que otros charts)
      const allGenerals = await generalService.getAll();
      const generalMap = {};
      allGenerals
        .filter(g => g.type === 'salida')
        .forEach(g => { generalMap[g.id] = g.name; });
      const conceptToGeneralMap = {};
      allConcepts.forEach(c => { conceptToGeneralMap[c.id] = c.generalId; });
      const genData = {};
      allTransactions.forEach(tx => {
        if (tx.type === 'salida') {
          const genId = tx.generalId || conceptToGeneralMap[tx.conceptId] || 'sin';
          const name = generalMap[genId] || 'Sin Categoría';
          if (!genData[name]) {
            genData[name] = { entradas: 0, salidas: 0, total: 0, count: 0 };
          }
          genData[name].salidas += tx.amount;
          genData[name].total += tx.amount;
          genData[name].count += 1;
        }
      });



      setSummary(summaryData);
      setConceptData(conceptsData);
      setGeneralData(genData);
      setMonthlyTrends(trendsData);
    } catch (err) {
      console.error("Error loading dashboard data:", err);
      error("Error al cargar los datos del dashboard");
    } finally {
      setLoading(false);
    }
  };

  const handleDateChange = (newDate) => {
    setCurrentDate(newDate);
  };

  if (loading) {
    return (
      <AdminLayout
        title="Dashboard"
        breadcrumbs={[{ name: "Inicio", href: "/finanzas/dashboard" }]}
      >
        <div className="space-y-6">
          {/* Loading skeleton */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
            {[...Array(4)].map((_, i) => (
              <div
                key={i}
                className="bg-background rounded-lg border border-border p-6"
              >
                <div className="animate-pulse">
                  <div className="h-4 bg-muted rounded w-3/4 mb-2"></div>
                  <div className="h-8 bg-muted rounded w-1/2"></div>
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-background rounded-lg border border-border p-6">
              <div className="animate-pulse h-64 bg-muted rounded"></div>
            </div>
            <div className="bg-background rounded-lg border border-border p-6">
              <div className="animate-pulse h-64 bg-muted rounded"></div>
            </div>
          </div>

          <div className="bg-background rounded-lg border border-border p-6">
            <div className="animate-pulse h-64 bg-muted rounded"></div>
          </div>
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      title="Dashboard"
      breadcrumbs={[{ name: "Inicio", href: "/finanzas/dashboard" }]}
    >
      <div className="space-y-6">
        {/* Month navigation section */}
        <div className="bg-cyan-100 rounded-lg border border-border p-6">
          <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4">
            <div>
              <div className="flex items-center gap-3 flex-wrap">
                <h2 className="text-2xl font-bold text-foreground mb-1">
                  {currentMonthName}
                </h2>
              </div>
              <p className="text-muted-foreground">
                Resumen de transacciones financieras
              </p>
            </div>
            <AdvancedDateSelector
              currentDate={currentDate}
              onDateChange={handleDateChange}
              onSuccess={success}
              onError={error}
            />
          </div>
        </div>

      

        {/* Summary Cards */}
        <SummaryCards summary={summary} />

        {/* Sección: Nómina de Coaches (independiente de Transacciones) */}
        {canViewPayroll && (
          <div className="bg-white rounded-xl border border-gray-200 p-5 sm:p-6">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-[#1c4040]">Nómina de Coaches</h3>
                <p className="text-sm text-gray-500 mt-0.5">
                  Administra tarifas por hora, calcula automáticamente las horas semanales desde Directorio, consulta históricos y exporta reportes PDF/Excel.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => router.push("/finanzas/nomina-coaches?tab=tarifario")}
                  className="px-3.5 py-2 rounded-lg bg-[#1c4040] hover:bg-[#143030] text-white text-xs sm:text-sm font-semibold transition-colors"
                >
                  Tarifario
                </button>
                <button
                  type="button"
                  onClick={() => router.push("/finanzas/nomina-coaches?tab=generador")}
                  className="px-3.5 py-2 rounded-lg bg-[#f4f8f8] hover:bg-[#e4eeee] text-[#1c4040] border border-[#c6dfdf] text-xs sm:text-sm font-semibold transition-colors"
                >
                  Nómina semanal
                </button>
                <button
                  type="button"
                  onClick={() => router.push("/finanzas/nomina-coaches?tab=historial")}
                  className="px-3.5 py-2 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-gray-700 text-xs sm:text-sm font-semibold transition-colors"
                >
                  Historial y exportaciones
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Charts Section */}
        <div className="space-y-6">
          {/* Gastos por General */}
          <div className="w-full">
            <h2 className="text-xl font-bold text-foreground mb-4">Gastos por Generales</h2>
            {Object.keys(generalData).length > 0 ? (
              <BarConceptChart data={generalData} type="salidas" chartType="general" />
            ) : (
              <div className="bg-background rounded-lg border border-border p-6">
                <div className="border-2 border-dashed border-border rounded-lg h-64 flex items-center justify-center">
                  <div className="text-center">
                    <p className="text-muted-foreground">No hay gastos registrados este mes</p>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Gastos por Concepto */}
          <div className="w-full">
            <h2 className="text-xl font-bold text-foreground mb-4">Gastos por Concepto</h2>
            {Object.keys(conceptData).length > 0 ? (
              <BarConceptChart data={conceptData}  />
            ) : (
              <div className="bg-background rounded-lg border border-border p-6">
                <div className="border-2 border-dashed border-border rounded-lg h-64 flex items-center justify-center">
                  <div className="text-center">
                    <p className="text-muted-foreground">No hay gastos registrados este mes</p>
                  </div>
                </div>
              </div>
            )}
          </div>


        </div>

        {/* Monthly Trends Chart */}
        {monthlyTrends.length > 0 ? (
          <MonthlyTrendsChart data={monthlyTrends} />
        ) : (
          <div className="bg-background rounded-lg border border-border p-6">
            <div className="border-2 border-dashed border-border rounded-lg h-64 flex items-center justify-center">
              <div className="text-center">
                <h3 className="text-lg font-semibold text-foreground mb-2">
                  Tendencias Mensuales
                </h3>
                <p className="text-muted-foreground">
                  No hay suficientes datos para mostrar tendencias
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Refresh Button */}
        <div className="flex justify-end">
          <button
            onClick={loadDashboardData}
            className="btn-secondary"
            disabled={loading}
          >
            {loading ? "Actualizando..." : "Actualizar Dashboard"}
          </button>
        </div>
      </div>
    </AdminLayout>
  );
};

export default Dashboard;
