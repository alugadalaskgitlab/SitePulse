import { Switch, Route } from "wouter";
import { useState, lazy, Suspense } from "react";
import type { ComponentType, ReactNode } from "react";
import { SplashScreen } from "@/components/SplashScreen";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { AuthProvider, useAuth } from "@/lib/auth-context";
import RequireAuth from "@/components/RequireAuth";
import { useFeatureFlags } from "@/lib/featureFlags";
import { AppErrorBoundary, AppUpdateNotice } from "@/components/AppRecovery";
import { DocumentPreviewHost } from "@/components/DocumentPreviewHost";
import type { SectionKey } from "@shared/permissions";
import type { FeatureAction, FeatureId } from "@shared/featureAccess";
import { HubShell } from "@/components/HubShell";

// ── Core pages (kept eager: always needed on first render) ───────────────────
import Login from "@/pages/Login";
import NotFound from "@/pages/not-found";
const DprSections = lazy(() => import("@/pages/DprSections"));
const DprEditEntry = lazy(() => import("@/pages/DprSections").then(module => ({ default: module.DprEditEntry })));
const DprWorkEntry = lazy(() => import("@/pages/DprSections").then(module => ({ default: module.DprWorkEntry })));

// ── Lazy page imports ────────────────────────────────────────────────────────

// Auth / account
const UserManagement    = lazy(() => import("@/pages/UserManagement"));
const DeviceApproval    = lazy(() => import("@/pages/DeviceApproval"));
const Account           = lazy(() => import("@/pages/Account"));
const NotificationPreferences = lazy(() => import("@/pages/NotificationPreferences"));
const EditRequestsPage  = lazy(() => import("@/pages/EditRequestsPage"));

// Home / hubs
const Home              = lazy(() => import("@/pages/Home"));
const DailyWorkLog      = lazy(() => import("@/pages/DailyWorkLog"));
const HmpHub            = lazy(() => import("@/pages/HmpHub"));
const EquipmentHub      = lazy(() => import("@/pages/EquipmentHub"));
const ReportsHub        = lazy(() => import("@/pages/ReportsHub"));
const EquipmentPerformanceReport = lazy(() => import("@/pages/EquipmentPerformanceReport"));
const EquipmentStatus   = lazy(() => import("@/pages/EquipmentStatus"));
const SiteHub           = lazy(() => import("@/pages/SiteHub"));
const MastersHub        = lazy(() => import("@/pages/MastersHub"));
const AdminMastersHub   = lazy(() => import("@/pages/AdminMastersHub"));
const VendorMaster      = lazy(() => import("@/pages/VendorMaster"));
const StoresHub         = lazy(() => import("@/pages/StoresHub"));
const FinanceHub        = lazy(() => import("@/pages/FinanceHub"));
const RmcHub            = lazy(() => import("@/pages/RmcHub"));

// Site pages
const SiteHome              = lazy(() => import("@/pages/SiteHome"));
const SiteDashboard         = lazy(() => import("@/pages/SiteDashboard"));
const SiteEntry             = lazy(() => import("@/pages/SiteEntry"));
const GuidedDpr             = lazy(() => import("@/pages/GuidedDpr"));
const SiteEdit              = lazy(() => import("@/pages/SiteEdit"));
const DprWorkHub            = lazy(() => import("@/pages/DprWorkHub"));
const SiteMaterialStock     = lazy(() => import("@/pages/SiteMaterialStock"));
const SiteSuccess           = lazy(() => import("@/pages/SiteSuccess"));
const SiteReport            = lazy(() => import("@/pages/SiteReport"));
const ProgressReport        = lazy(() => import("@/pages/ProgressReport"));
const DprActualTheoreticalReport = lazy(() => import("@/pages/DprActualTheoreticalReport"));
const MaterialBalanceReport = lazy(() => import("@/pages/MaterialBalanceReport"));
const SiteMaterialTrips     = lazy(() => import("@/pages/SiteMaterialTrips"));
const TripArrangementReviewPage = lazy(() => import("@/pages/SiteMaterialTripReviewTools").then(module => ({ default: module.TripArrangementReviewPage })));
const MaterialSourceBackfillPage = lazy(() => import("@/pages/SiteMaterialTripReviewTools").then(module => ({ default: module.MaterialSourceBackfillPage })));
const SourceTransportReviewPage = lazy(() => import("@/pages/SiteMaterialTripReviewTools").then(module => ({ default: module.SourceTransportReviewPage })));
const SiteMaterialsReceived = lazy(() => import("@/pages/SiteMaterialsReceived"));
const SitePurchasesReport   = lazy(() => import("@/pages/SitePurchasesReport"));
const SiteRequirementNew    = lazy(() => import("@/pages/SiteRequirementNew"));
const SiteRequirementsList  = lazy(() => import("@/pages/SiteRequirementsList"));
const MyPlans               = lazy(() => import("@/pages/MyPlans"));
const SiteBackfill          = lazy(() => import("@/pages/SiteBackfill"));
const LabTests              = lazy(() => import("@/pages/LabTests"));
const LevelSheets           = lazy(() => import("@/pages/LevelSheets"));

// Plant pages
const Plant                         = lazy(() => import("@/pages/Plant"));
const PlantHome                     = lazy(() => import("@/pages/PlantHome"));
const PlantNew                      = lazy(() => import("@/pages/PlantNew"));
const PlantDetails                  = lazy(() => import("@/pages/PlantDetails"));
const PlantMaterialReceipts         = lazy(() => import("@/pages/PlantMaterialReceipts"));
const PlantMaterialIssues           = lazy(() => import("@/pages/PlantMaterialIssues"));
const PlantMaterialReturns          = lazy(() => import("@/pages/PlantMaterialReturns"));
const PlantDispatches               = lazy(() => import("@/pages/PlantDispatches"));
const PlantSupplyOrders             = lazy(() => import("@/pages/PlantSupplyOrders"));
const LocalSales                    = lazy(() => import("@/pages/LocalSales"));
const MoneyHeld                     = lazy(() => import("@/pages/MoneyHeld"));
const PlantSupplyAlertSettings      = lazy(() => import("@/pages/PlantSupplyAlertSettings"));
const PlantEquipmentUsage           = lazy(() => import("@/pages/PlantEquipmentUsage"));
const PlantGeneratorLogs            = lazy(() => import("@/pages/PlantGeneratorLogs"));
const PlantStock                    = lazy(() => import("@/pages/PlantStock"));
const PlantVarianceReport           = lazy(() => import("@/pages/PlantVarianceReport"));
const PlantAuditReport              = lazy(() => import("@/pages/PlantAuditReport"));
const PlantDieselProcurementReport  = lazy(() => import("@/pages/PlantDieselProcurementReport"));
const PlantBitumenStock             = lazy(() => import("@/pages/PlantBitumenStock"));
const PlantLdoFlowMeter             = lazy(() => import("@/pages/PlantLdoFlowMeter"));
const PlantLdoBackfill              = lazy(() => import("@/pages/PlantLdoBackfill"));
const PlantLdoDipBackfill           = lazy(() => import("@/pages/PlantLdoDipBackfill"));
const PlantStockReassign            = lazy(() => import("@/pages/PlantStockReassign"));
const PlantStockReconciliation      = lazy(() => import("@/pages/PlantStockReconciliation"));
const PlantStockTransfer            = lazy(() => import("@/pages/PlantStockTransfer"));
const PlantLedgerRebuild            = lazy(() => import("@/pages/PlantLedgerRebuild"));
const PlantShiftLogManpowerReview   = lazy(() => import("@/pages/PlantShiftLogManpowerReview"));
const PlantShiftLog                 = lazy(() => import("@/pages/PlantShiftLog"));
const PlantDailyReport              = lazy(() => import("@/pages/PlantDailyReport"));
const PlantDailyReports             = lazy(() => import("@/pages/PlantDailyReports"));
const PlantNormActualReport         = lazy(() => import("@/pages/PlantNormActualReport"));
const PlantHeatingSessions          = lazy(() => import("@/pages/PlantHeatingSessions"));
const PlantHeatingTrends            = lazy(() => import("@/pages/PlantHeatingTrends"));
const PlantProjectReport            = lazy(() => import("@/pages/PlantProjectReport"));
const PlantHeatingMismatch          = lazy(() => import("@/pages/PlantHeatingMismatch"));
const PlantLdoMismatch              = lazy(() => import("@/pages/PlantLdoMismatch"));
const PlantLdoReconciliation        = lazy(() => import("@/pages/PlantLdoReconciliation"));
const PlantMaintenance              = lazy(() => import("@/pages/PlantMaintenance"));
const PlantMasters                  = lazy(() => import("@/pages/PlantMasters"));

// RMC pages
const RmcMixDesigns       = lazy(() => import("@/pages/RmcMixDesigns"));
const RmcBatchRecords     = lazy(() => import("@/pages/RmcBatchRecords"));
const RmcRawMaterials     = lazy(() => import("@/pages/RmcRawMaterials"));
const RmcCubeTests        = lazy(() => import("@/pages/RmcCubeTests"));
const RmcDailyReport      = lazy(() => import("@/pages/RmcDailyReport"));
const RmcDeliveryChallans = lazy(() => import("@/pages/RmcDeliveryChallans"));

// Stores pages
const StoresHome              = lazy(() => import("@/pages/StoresHome"));
const StoresItems             = lazy(() => import("@/pages/StoresItems"));
const StoresGrn               = lazy(() => import("@/pages/StoresGrn"));
const StoresIssue             = lazy(() => import("@/pages/StoresIssue"));
const StoresLedger            = lazy(() => import("@/pages/StoresLedger"));
const PendingPlantReceipts    = lazy(() => import("@/pages/PendingPlantReceipts"));
const StoresDieselRegister    = lazy(() => import("@/pages/StoresDieselRegister"));

// Finance / procurement pages
const PurchaseIndents    = lazy(() => import("@/pages/PurchaseIndents"));
const DieselRequirements = lazy(() => import("@/pages/DieselRequirements"));
const VendorBills        = lazy(() => import("@/pages/VendorBills"));
const VendorTallyReadiness = lazy(() => import("@/pages/VendorTallyReadiness"));
const VendorBillsAttention = lazy(() => import("@/pages/VendorBillsAttention"));
const VendorPayables     = lazy(() => import("@/pages/VendorPayables"));
const RateCards          = lazy(() => import("@/pages/RateCards"));
const EquipmentHireBilling = lazy(() => import("@/pages/EquipmentHireBilling"));

// Admin pages
const AdminSettings    = lazy(() => import("@/pages/AdminSettings"));
const AccessRoles      = lazy(() => import("@/pages/AccessRoles"));
const AdminReports     = lazy(() => import("@/pages/AdminReports"));
const ManagementReport = lazy(() => import("@/pages/ManagementReport"));
const DataSync         = lazy(() => import("@/pages/DataSync"));

// IRN pages
const IrnListPage   = lazy(() => import("@/pages/irn/IrnListPage"));
const IrnRaisePage  = lazy(() => import("@/pages/irn/IrnRaisePage"));
const IrnDetailPage = lazy(() => import("@/pages/irn/IrnDetailPage"));

// BOQ / Work Programme pages
const BoqProjects        = lazy(() => import("@/pages/BoqProjects"));
const BoqProjectDetail   = lazy(() => import("@/pages/BoqProjectDetail"));
const BoqProgramSettings = lazy(() => import("@/pages/BoqProgramSettings"));
const WorkProgramme      = lazy(() => import("@/pages/WorkProgramme"));
const WorkDemand         = lazy(() => import("@/pages/WorkDemand"));
const ResourceReview     = lazy(() => import("@/pages/ResourceReview"));
const PlanningMasters    = lazy(() => import("@/pages/PlanningMasters"));
const BoqItemReview      = lazy(() => import("@/pages/BoqItemReview"));
const NormsLibrary       = lazy(() => import("@/pages/NormsLibrary"));
const EarthworkControl   = lazy(() => import("@/pages/EarthworkControl"));
const DprLayerAssignment = lazy(() => import("@/pages/DprLayerAssignment"));
const ExecutionArrangements = lazy(() => import("@/pages/ExecutionArrangements"));
const ScopeSetup         = lazy(() => import("@/pages/ScopeSetup"));
const RoadGeometry       = lazy(() => import("@/pages/RoadGeometry"));

// Estimator / calculator pages
const EstimatorLogin         = lazy(() => import("@/pages/EstimatorLogin"));
const EstimatorHub           = lazy(() => import("@/pages/EstimatorHub"));
const MixEstimates           = lazy(() => import("@/pages/MixEstimates"));
const Quotations             = lazy(() => import("@/pages/Quotations"));
const MixImpact              = lazy(() => import("@/pages/MixImpact"));
const MixComparativeReport   = lazy(() => import("@/pages/MixComparativeReport"));
const ScenarioComparison     = lazy(() => import("@/pages/ScenarioComparison"));
const ConcreteEstimates      = lazy(() => import("@/pages/ConcreteEstimates"));
const ConcreteCalculator     = lazy(() => import("@/pages/ConcreteCalculator"));
const ConcreteCalculatorV2   = lazy(() => import("@/pages/ConcreteCalculatorV2"));

// ── Loading fallback ─────────────────────────────────────────────────────────
function PageLoader() {
  return (
    <div className="flex items-center justify-center min-h-[40vh] text-sm text-slate-400">
      Loading page…
    </div>
  );
}


// ── Feature flag ─────────────────────────────────────────────────────────────
const WP_ENABLED = import.meta.env.VITE_ENABLE_WORK_PROGRAM === "true";

// ── Permission helpers ───────────────────────────────────────────────────────

function gated(Component: ComponentType<any>, section?: SectionKey) {
  return function GatedRoute(params: any): ReactNode {
    return (
      <RequireAuth section={section}>
        <Component {...params} />
      </RequireAuth>
    );
  };
}

function gatedEither(Component: ComponentType<any>, ...sections: SectionKey[]) {
  return function GatedEitherRoute(params: any): ReactNode {
    const { sectionVisible } = useAuth();
    const canAccess = sections.some((s) => sectionVisible(s));
    if (!canAccess) {
      return (
        <div className="mx-auto max-w-md text-center py-20 space-y-3">
          <h2 className="text-xl font-semibold">No access</h2>
          <p className="text-sm text-muted-foreground">
            You don't have permission to view this section. Contact an
            administrator if you think this is wrong.
          </p>
        </div>
      );
    }
    return (
      <RequireAuth>
        <Component {...params} />
      </RequireAuth>
    );
  };
}

function featureGated(Component: ComponentType<any>, feature: FeatureId, action: FeatureAction = "view") {
  function FeatureContent(params: any): ReactNode {
    const { featureCan } = useAuth();
    if (!featureCan(feature, action)) {
      return (
        <div className="mx-auto max-w-md text-center py-20 space-y-3">
          <h2 className="text-xl font-semibold">No access</h2>
          <p className="text-sm text-muted-foreground">You don't have the required feature permission.</p>
        </div>
      );
    }
    return <Component {...params} />;
  }
  return function GatedFeatureRoute(params: any): ReactNode {
    return <RequireAuth><FeatureContent {...params} /></RequireAuth>;
  };
}

function featureGatedAnyAction(Component: ComponentType<any>, feature: FeatureId, actions: FeatureAction[]) {
  function FeatureContent(params: any): ReactNode {
    const { featureCan } = useAuth();
    if (!actions.some(action => featureCan(feature, action))) {
      return (
        <div className="mx-auto max-w-md text-center py-20 space-y-3">
          <h2 className="text-xl font-semibold">No access</h2>
          <p className="text-sm text-muted-foreground">You don't have the required feature permission.</p>
        </div>
      );
    }
    return <Component {...params} />;
  }
  return function GatedFeatureRoute(params: any): ReactNode {
    return <RequireAuth><FeatureContent {...params} /></RequireAuth>;
  };
}

function featureGatedAny(Component: ComponentType<any>, features: FeatureId[]) {
  function FeatureContent(params: any): ReactNode {
    const { featureCan } = useAuth();
    if (!features.some(feature => featureCan(feature, "view"))) {
      return (
        <div className="mx-auto max-w-md text-center py-20 space-y-3">
          <h2 className="text-xl font-semibold">No access</h2>
          <p className="text-sm text-muted-foreground">You don't have the required feature permission.</p>
        </div>
      );
    }
    return <Component {...params} />;
  }
  return function GatedFeatureRoute(params: any): ReactNode {
    return <RequireAuth><FeatureContent {...params} /></RequireAuth>;
  };
}

function reportGated(Component: ComponentType<any>, ...sourceFeatures: FeatureId[]) {
  function ReportContent(params: any): ReactNode {
    const { featureCan } = useAuth();
    const canView = featureCan("reports", "view") &&
      sourceFeatures.every(feature => featureCan(feature, "view"));
    if (!canView) {
      return (
        <div className="mx-auto max-w-md text-center py-20 space-y-3">
          <h2 className="text-xl font-semibold">No access</h2>
          <p className="text-sm text-muted-foreground">Reports and source-feature View access are required.</p>
        </div>
      );
    }
    return <Component {...params} />;
  }
  return function GatedReportRoute(params: any): ReactNode {
    return <RequireAuth><ReportContent {...params} /></RequireAuth>;
  };
}

function ownerGated(Component: ComponentType<any>) {
  return function OwnerGatedRoute(params: any): ReactNode {
    const { isOwner, isLoading } = useAuth();
    if (isLoading) return null;
    if (!isOwner) {
      return (
        <div className="mx-auto max-w-md py-20 text-center">
          <h2 className="text-xl font-semibold">Owner access required</h2>
        </div>
      );
    }
    return <RequireAuth><Component {...params} /></RequireAuth>;
  };
}

const GatedVendorPayables = gatedEither(VendorPayables, "vendor_bills_view", "vendor_bills");

function AuthenticatedVendorPayablesRoute() {
  return (
    <RequireAuth>
      <GatedVendorPayables />
    </RequireAuth>
  );
}

// ── Router ───────────────────────────────────────────────────────────────────
function Router() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Switch>
        {/* Public routes */}
        <Route path="/login" component={Login} />
        <Route path="/estimator-login" component={EstimatorLogin} />
        <Route path="/estimator-hub" component={gated(EstimatorHub, "estimator_portal")} />
        <Route path="/concrete-calculator" component={gated(ConcreteCalculator, "concrete_calculator")} />
        <Route path="/concrete-calculator-v2" component={gated(ConcreteCalculatorV2, "concrete_calculator")} />
        <Route path="/admin/mix-estimates" component={gated(MixEstimates, "mix_calculator")} />
        <Route path="/admin/quotations" component={gated(Quotations, "mix_calculator")} />
        <Route path="/admin/mix-impact" component={gated(MixImpact, "mix_calculator")} />
        <Route path="/admin/mix-comparison" component={gated(MixComparativeReport, "mix_calculator")} />
        <Route path="/admin/scenario-comparison" component={gated(ScenarioComparison, "mix_calculator")} />

        {/* Hub pages (HubShell layout) */}
        <Route path="/">
          <RequireAuth section="dashboard">
            <Home />
          </RequireAuth>
        </Route>
        <Route path="/plant/hub">
          <RequireAuth section="hmp_hub">
            <HmpHub />
          </RequireAuth>
        </Route>
        <Route path="/equipment/hub" component={gatedEither(EquipmentHub, "equipment_hub", "equipment_performance_report", "plant_equipment")} />
        <Route path="/reports/hub" component={gated(ReportsHub, "reports_hub")} />
        <Route path="/site/hub" component={gated(SiteHub, "site_hub")} />
        <Route path="/admin/hub">
          <RequireAuth section="admin_hub">
            <MastersHub />
          </RequireAuth>
        </Route>
        <Route path="/masters/hub">
          <RequireAuth section="masters_hub">
            <AdminMastersHub />
          </RequireAuth>
        </Route>
        <Route path="/stores/hub" component={gatedEither(StoresHub, "stores_hub", "stores_inventory")} />
        <Route path="/finance/hub" component={gated(FinanceHub, "finance_hub")} />
        <Route path="/rmc/hub">
          <RequireAuth section="rmc_hub">
            <RmcHub />
          </RequireAuth>
        </Route>

        {/* Standalone report shell; do not nest it inside AuthedShell's HubShell/container. */}
        <Route path="/reports/vendor-payables/vendor/:vendorId" component={AuthenticatedVendorPayablesRoute} />
        <Route path="/reports/vendor-payables/unlinked/:billId" component={AuthenticatedVendorPayablesRoute} />
        <Route path="/reports/vendor-payables" component={AuthenticatedVendorPayablesRoute} />

        {/* All other authenticated routes */}
        <Route>
          <RequireAuth>
            <AuthedShell />
          </RequireAuth>
        </Route>
      </Switch>
    </Suspense>
  );
}

// ── Authed shell (inner routes) ───────────────────────────────────────────────
function AuthedShell() {
  const { rmcEnabled } = useFeatureFlags();
  return (
    <HubShell>
      <Suspense fallback={<PageLoader />}>
        <div className="container mx-auto p-4 md:p-8 pt-6 max-w-7xl">
          <Switch>
          <Route path="/reports/equipment-performance" component={reportGated(EquipmentPerformanceReport, "equipment_usage")} />
           <Route path="/equipment/status" component={reportGated(EquipmentStatus, "equipment_usage")} />
          {/* Site pages */}
          <Route path="/site" component={gated(SiteHome, "site_hub")} />
          <Route path="/daily-work-log" component={gated(DailyWorkLog, "daily_work_log")} />
          <Route path="/site/dashboard" component={gated(SiteDashboard, "site_dprs")} />
          <Route path="/site/new" component={gated(DprSections, "site_dprs")} />
          <Route path="/site/guided" component={gated(DprSections, "site_dprs")} />
          <Route path="/site/combined" component={gated(SiteEntry, "site_dprs")} />
          <Route path="/site/guided/combined" component={gated(GuidedDpr, "site_dprs")} />
          <Route path="/site/work/:id" component={gated(DprWorkEntry, "site_dprs")} />
          <Route path="/site/edit/:id" component={gated(DprEditEntry, "site_dprs")} />
          <Route path="/site/success/:id" component={gated(SiteSuccess, "site_dprs")} />
          <Route path="/site/report/:id" component={gated(SiteReport, "site_dprs")} />
          <Route path="/site/tests" component={gated(LabTests, "lab_tests")} />
          <Route path="/site/level-sheets" component={gated(LevelSheets, "level_sheets")} />
          <Route path="/reports/progress" component={gated(ProgressReport, "site_dprs")} />
          <Route path="/reports/material-balance" component={featureGated(MaterialBalanceReport, "boq_programme")} />
          <Route path="/reports/dpr-actual-vs-theoretical" component={gated(DprActualTheoreticalReport, "site_dprs")} />
          <Route path="/site/material-trips/review/arrangement" component={gated(TripArrangementReviewPage, "site_materials")} />
          <Route path="/site/material-trips/review/material-source" component={gated(MaterialSourceBackfillPage, "site_materials")} />
          <Route path="/site/material-trips/review/source-transport" component={gated(SourceTransportReviewPage, "site_materials")} />
          <Route path="/site/material-trips/review" component={gated(SiteMaterialTrips, "site_materials")} />
          <Route path="/site/material-trips" component={gated(SiteMaterialTrips, "site_materials")} />
          <Route path="/site/materials-received" component={gated(SiteMaterialsReceived, "site_materials")} />
          <Route path="/site/material-stock" component={gated(SiteMaterialStock, "site_materials")} />
          <Route path="/site/purchases" component={reportGated(SitePurchasesReport, "purchase_orders")} />
          <Route path="/site/requirements/new" component={featureGated(SiteRequirementNew, "site_requirements", "add")} />
          <Route path="/site/requirements" component={featureGatedAny(SiteRequirementsList, ["site_requirements", "requirement_allocation_material", "requirement_allocation_equipment", "requirement_allocation_labour"])} />
          <Route path="/my-plans" component={gated(MyPlans, "site_dprs")} />

          {/* Plant pages */}
          <Route path="/plant" component={gated(PlantHome, "hmp_hub")} />
          <Route path="/plant/dashboard" component={gated(Plant, "hmp_hub")} />
          <Route path="/plant/new" component={featureGated(PlantNew, "masters", "add")} />
          <Route path="/plant/material-receipts" component={featureGated(PlantMaterialReceipts, "plant_receipts")} />
          <Route path="/plant/material-issues" component={featureGated(PlantMaterialIssues, "issues_stock")} />
          <Route path="/plant/material-returns" component={featureGated(PlantMaterialReturns, "issues_stock")} />
          <Route path="/plant/dispatches" component={featureGated(PlantDispatches, "hmp_rmc")} />
          <Route path="/plant/supply-orders" component={gated(PlantSupplyOrders, "plant_supply_orders")} />
          <Route path="/plant/local-sales" component={featureGatedAnyAction(LocalSales, "local_sales", ["view", "add"])} />
          <Route path="/plant/money-held" component={featureGatedAnyAction(MoneyHeld, "money_held", ["view_own", "view_all", "add", "confirm_received", "cancel"])} />
          <Route path="/plant/supply-orders/alerts" component={gated(PlantSupplyAlertSettings, "plant_supply_alert_settings")} />
          <Route path="/plant/equipment-usage" component={featureGated(PlantEquipmentUsage, "equipment_usage")} />
          <Route path="/plant/generator-logs" component={featureGated(PlantGeneratorLogs, "maintenance")} />
          <Route path="/plant/maintenance" component={featureGated(PlantMaintenance, "maintenance")} />
          {rmcEnabled && <Route path="/plant/rmc" component={featureGated(RmcHub, "hmp_rmc")} />}
          {rmcEnabled && <Route path="/plant/rmc/mix-designs" component={featureGated(RmcMixDesigns, "hmp_rmc")} />}
          {rmcEnabled && <Route path="/plant/rmc/batch-records" component={featureGated(RmcBatchRecords, "hmp_rmc")} />}
          {rmcEnabled && <Route path="/plant/rmc/raw-materials" component={featureGated(RmcRawMaterials, "hmp_rmc")} />}
          {rmcEnabled && <Route path="/plant/rmc/cube-tests" component={featureGated(RmcCubeTests, "hmp_rmc")} />}
          {rmcEnabled && <Route path="/plant/rmc/daily-report" component={featureGated(RmcDailyReport, "hmp_rmc")} />}
          {rmcEnabled && <Route path="/plant/rmc/delivery-challans" component={featureGated(RmcDeliveryChallans, "hmp_rmc")} />}
          <Route path="/plant/stock" component={featureGated(PlantStock, "issues_stock")} />
          <Route path="/plant/stock-reconciliation" component={featureGated(PlantStockReconciliation, "issues_stock", "view")} />
          <Route path="/plant/variance-report" component={reportGated(PlantVarianceReport, "hmp_rmc")} />
          <Route path="/plant/audit-report" component={reportGated(PlantAuditReport, "hmp_rmc", "plant_receipts")} />
          <Route path="/plant/diesel-procurement" component={reportGated(PlantDieselProcurementReport, "diesel_issue", "plant_receipts")} />
          <Route path="/plant/bitumen-stock" component={featureGated(PlantBitumenStock, "plant_receipts")} />
          <Route path="/plant/ldo-flow-meter" component={featureGated(PlantLdoFlowMeter, "plant_receipts")} />
          <Route path="/plant/ldo-backfill" component={ownerGated(PlantLdoBackfill)} />
          <Route path="/plant/ldo-dip-backfill" component={ownerGated(PlantLdoDipBackfill)} />
          <Route path="/plant/stock-reassign" component={ownerGated(PlantStockReassign)} />
          <Route path="/plant/stock-transfer" component={featureGated(PlantStockTransfer, "issues_stock", "add")} />
          <Route path="/stores/pending-plant-receipts" component={featureGated(PendingPlantReceipts, "plant_receipts")} />
          <Route path="/plant/ledger-rebuild" component={ownerGated(PlantLedgerRebuild)} />
          <Route path="/plant/shift-log-manpower-review" component={featureGated(PlantShiftLogManpowerReview, "labour_attendance", "verify")} />
          <Route path="/plant/shift-log" component={gated(PlantShiftLog, "plant_shift_logs")} />
          <Route path="/plant/shift-log/:date" component={gated(PlantShiftLog, "plant_shift_logs")} />
          <Route path="/plant/daily-reports" component={gated(PlantDailyReports, "plant_daily_reports")} />
          <Route path="/plant/norm-vs-actual" component={gated(PlantNormActualReport, "plant_norm_vs_actual")} />
          <Route path="/plant/daily-report" component={gated(PlantDailyReport, "plant_daily_reports")} />
          <Route path="/plant/daily-report/:date" component={gated(PlantDailyReport, "plant_daily_reports")} />
          <Route path="/plant/heating-sessions" component={gated(PlantHeatingSessions, "plant_heating")} />
          <Route path="/plant/heating-sessions/:date" component={gated(PlantHeatingSessions, "plant_heating")} />
          <Route path="/plant/heating-trends" component={reportGated(PlantHeatingTrends, "hmp_rmc")} />
          <Route path="/plant/dispatch-summary" component={reportGated(PlantProjectReport, "hmp_rmc")} />
          <Route path="/plant/heating-mismatch/:date" component={gated(PlantHeatingMismatch, "plant_heating")} />
          <Route path="/plant/ldo-mismatch/:date" component={reportGated(PlantLdoMismatch, "plant_receipts")} />
          <Route path="/plant/ldo-reconciliation" component={ownerGated(PlantLdoReconciliation)} />

          {/* Finance / procurement pages */}
          <Route path="/plant/purchase-indents" component={featureGated(PurchaseIndents, "purchase_indent")} />
          <Route path="/plant/diesel-requirements" component={featureGated(DieselRequirements, "diesel_requirement")} />
          <Route path="/plant/vendor-bills" component={featureGated(VendorBills, "vendor_bills")} />
          <Route path="/finance/vendor-bills/attention" component={ownerGated(VendorBillsAttention)} />
          <Route path="/finance/vendor-bills/tally-readiness" component={featureGated(VendorTallyReadiness, "vendor_bills")} />
          <Route path="/finance/vendor-bills" component={featureGated(VendorBills, "vendor_bills")} />
          <Route path="/plant/rate-cards" component={featureGated(RateCards, "rate_cards")} />
          <Route path="/equipment/hire-billing" component={featureGated(EquipmentHireBilling, "equipment_usage")} />
          <Route path="/plant/data-sync" component={ownerGated(DataSync)} />
          <Route path="/plant/:id" component={featureGated(PlantDetails, "masters")} />

          {/* IRN pages */}
          <Route path="/irn" component={featureGated(IrnListPage, "irn")} />
          <Route path="/irn/new" component={featureGated(IrnRaisePage, "irn", "add")} />
          <Route path="/irn/:id" component={featureGated(IrnDetailPage, "irn")} />

          {/* BOQ / Work Programme pages */}
          {WP_ENABLED && <Route path="/work-program" component={featureGated(BoqProjects, "boq_programme")} />}
          {WP_ENABLED && <Route path="/work-program/planning-masters" component={featureGated(PlanningMasters, "boq_programme", "edit")} />}
          {WP_ENABLED && <Route path="/work-program/:id/assign-layers" component={gated(ownerGated(DprLayerAssignment), "dpr_layer_assignment")} />}
          {WP_ENABLED && <Route path="/work-program/:id" component={featureGated(BoqProjectDetail, "boq_programme")} />}
          {WP_ENABLED && <Route path="/work-program/:id/settings" component={featureGated(BoqProgramSettings, "boq_programme", "edit")} />}
          {WP_ENABLED && <Route path="/work-program/:id/programme" component={featureGated(WorkProgramme, "boq_programme")} />}
          {WP_ENABLED && <Route path="/work-program/:id/demand" component={featureGated(WorkDemand, "boq_programme")} />}
          {WP_ENABLED && <Route path="/work-program/:id/earthwork" component={featureGated(EarthworkControl, "boq_programme")} />}
          {WP_ENABLED && <Route path="/work-program/:id/execution-arrangements" component={featureGated(ExecutionArrangements, "boq_programme")} />}
          {WP_ENABLED && <Route path="/work-program/:id/scope" component={featureGated(ScopeSetup, "boq_programme")} />}
          {WP_ENABLED && <Route path="/work-program/:id/geometry" component={featureGated(RoadGeometry, "boq_programme")} />}
          {WP_ENABLED && <Route path="/work-program/:id/resource-review" component={featureGated(ResourceReview, "boq_programme")} />}
          {WP_ENABLED && <Route path="/work-program/:id/item-review" component={featureGated(BoqItemReview, "boq_programme")} />}
          {WP_ENABLED && <Route path="/norms" component={featureGated(NormsLibrary, "boq_programme")} />}

          {/* Stores pages */}
          <Route path="/stores" component={gated(StoresHome, "stores_inventory")} />
          <Route path="/stores/items" component={gated(StoresItems, "stores_inventory")} />
          <Route path="/stores/grns" component={featureGated(StoresGrn, "grn")} />
          <Route path="/stores/grns/new" component={featureGated(() => <StoresGrn isNew />, "grn", "add")} />
          <Route path="/stores/grns/:id" component={featureGated((p: any) => <StoresGrn detailId={parseInt(p.id)} />, "grn")} />
          <Route path="/stores/issues" component={featureGated(StoresIssue, "issues_stock")} />
          <Route path="/stores/issues/new" component={featureGated(() => <StoresIssue isNew />, "issues_stock", "add")} />
          <Route path="/stores/issues/:id" component={featureGated((p: any) => <StoresIssue detailId={parseInt(p.id)} />, "issues_stock")} />
          <Route path="/stores/ledger/:itemId" component={featureGated(StoresLedger, "issues_stock")} />
          <Route path="/stores/diesel-register" component={featureGated(StoresDieselRegister, "diesel_issue")} />

          {/* Admin pages */}
          <Route path="/admin/site-backfill" component={ownerGated(SiteBackfill)} />
          <Route path="/admin/settings/roles" component={ownerGated(AccessRoles)} />
          <Route path="/admin/settings" component={ownerGated(AdminSettings)} />
          <Route path="/admin/users" component={featureGated(UserManagement, "users_permissions")} />
          <Route path="/admin/devices" component={ownerGated(DeviceApproval)} />
          <Route path="/admin/reports" component={ownerGated(AdminReports)} />
          <Route path="/admin/management-report" component={reportGated(ManagementReport, "dpr", "boq_programme", "vendor_bills")} />
          <Route path="/admin/concrete-estimates" component={featureGated(ConcreteEstimates, "estimating")} />

          {/* Masters */}
          <Route path="/masters/vendors" component={featureGated(VendorMaster, "masters")} />
          <Route path="/masters/section/:section" component={featureGated(PlantMasters, "masters")} />

          {/* Edit requests — /edit-requests is the admin review queue; /mine is open to any authenticated user */}
          <Route path="/edit-requests" component={ownerGated(EditRequestsPage)} />
          <Route path="/edit-requests/mine" component={EditRequestsPage} />
          <Route path="/notifications/preferences" component={NotificationPreferences} />
          <Route path="/account" component={Account} />
          <Route component={NotFound} />
          </Switch>
        </div>
      </Suspense>
    </HubShell>
  );
}

// ── App root ─────────────────────────────────────────────────────────────────
function App() {
  const [showSplash, setShowSplash] = useState(() => {
    if (typeof window === "undefined") return false;
    if (sessionStorage.getItem("sp_splash_shown")) return false;
    sessionStorage.setItem("sp_splash_shown", "1");
    return true;
  });

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <Toaster />
        <AppUpdateNotice />
        <DocumentPreviewHost />
        {showSplash && <SplashScreen onDone={() => setShowSplash(false)} />}
        <AppErrorBoundary>
          <Router />
        </AppErrorBoundary>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
