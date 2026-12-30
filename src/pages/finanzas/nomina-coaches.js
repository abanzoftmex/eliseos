import FinanzasModuleWrapper from "@/core/components/FinanzasModuleWrapper";
import ViewComponent from "@/modules/finanzas/views/nomina-coaches";

export default function NominaCoachesPage(props) {
  return (
    <FinanzasModuleWrapper pageName="Nómina de Coaches">
      <ViewComponent {...props} />
    </FinanzasModuleWrapper>
  );
}
