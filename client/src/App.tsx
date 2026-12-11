import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import Home from "@/pages/Home";
import Dashboard from "@/pages/Dashboard";
import StockPage from "@/pages/Stock";
import Login from "@/pages/Login";
import CustoObras from "@/pages/CustoObras";
import Licitacoes from "@/pages/Licitacoes";
import Alimentacao from "@/pages/Alimentacao";
import ControleUsuarios from "@/pages/ControleUsuarios";
import Rastreabilidade from "@/pages/Rastreabilidade";
import Compras from "@/pages/Compras";
import { Route, Router as WouterRouter, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import { useAuth } from "@/_core/hooks/useAuth";
import { Spinner } from "@/components/ui/spinner";
import { appBasePath } from "@/lib/app-base";
import { StockProvider } from "@/contexts/StockContext";
import "./stock.css";
import { useEffect, useRef } from "react";
import LicitacaoPregaoAlert from "@/components/LicitacaoPregaoAlert";
import { usePermissions } from "@/_core/hooks/usePermissions";

const SESSION_STORAGE_KEY = "minasfalto_active_session";
const INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000;
function normalizeUserKey(value: unknown) {
  return String(value || "").trim().toLowerCase();
}

function useSessionLifecycle(isAuthenticated: boolean, loading: boolean, logout: () => Promise<void>) {
  const logoutRef = useRef(logout);

  useEffect(() => {
    logoutRef.current = logout;
  }, [logout]);

  useEffect(() => {
    if (loading || !isAuthenticated) return;

    if (!sessionStorage.getItem(SESSION_STORAGE_KEY)) {
      void logoutRef.current().finally(() => {
        window.location.href = appBasePath ? `${appBasePath}/login` : "/login";
      });
      return;
    }

    let timeoutId: number | undefined;
    const logoutByInactivity = () => {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
      void logoutRef.current().finally(() => {
        window.location.href = appBasePath ? `${appBasePath}/login` : "/login";
      });
    };
    const resetTimer = () => {
      if (timeoutId) window.clearTimeout(timeoutId);
      timeoutId = window.setTimeout(logoutByInactivity, INACTIVITY_TIMEOUT_MS);
    };
    const events = ["click", "keydown", "mousemove", "scroll", "touchstart", "visibilitychange"];

    events.forEach((event) => window.addEventListener(event, resetTimer, { passive: true }));
    resetTimer();

    return () => {
      if (timeoutId) window.clearTimeout(timeoutId);
      events.forEach((event) => window.removeEventListener(event, resetTimer));
    };
  }, [isAuthenticated, loading]);
}

function Router() {
  const { user, isAuthenticated, loading, logout } = useAuth();
  const permissions = usePermissions();

  useSessionLifecycle(isAuthenticated, loading, logout);

  if (loading || (isAuthenticated && permissions.isLoading)) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Spinner />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <Switch>
        <Route path={"/login"} component={Login} />
        <Route component={Login} />
      </Switch>
    );
  }

  const isAdmfull = [user?.username, user?.profile, user?.name].some((value) => normalizeUserKey(value) === "admfull");
  const denied = <main className="users-denied"><h1>Acesso negado</h1><p>Você não possui permissão para acessar este módulo.</p></main>;
  const homologation = permissions.data?.commercialHomologation === true;
  const modulePage = (key: string, page: React.ReactNode) => {
    if (!permissions.can(key, "access")) return denied;
    if (!homologation || !["custo_obras", "licitacoes", "compras"].includes(key)) return page;
    return (
      <>
        <div role="status" className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          A fonte de dados deste m?dulo ainda n?o est? configurada na homologa??o.
        </div>
        {page}
      </>
    );
  };

  return (
    <>
      {!homologation && permissions.can("licitacoes", "access") && permissions.can("licitacoes", "alerts") && <LicitacaoPregaoAlert />}
      <Switch>
      <Route path={"/"}>
        {permissions.can("inicio", "access") ? <Home /> : denied}
      </Route>
      <Route path={"/comercial"}>{modulePage("comercial", <Dashboard />)}</Route>
      <Route path={"/custo-obras"}>{modulePage("custo_obras", <CustoObras />)}</Route>
      <Route path={"/licitacoes"}>
        {modulePage("licitacoes", <Licitacoes />)}
      </Route>
      <Route path={"/alimentacao"}>
        {modulePage("alimentacao", <Alimentacao />)}
      </Route>
      <Route path={"/estoque"}>
        {permissions.can("estoque", "access") && permissions.can("estoque", "read") ? <StockProvider>
          <StockPage />
        </StockProvider> : denied}
      </Route>
      <Route path={"/compras"}>{modulePage("compras", <Compras />)}</Route>
      <Route path={"/controle-usuarios"}>{permissions.can("usuarios", "access") ? <ControleUsuarios /> : denied}</Route>
      <Route path={"/rastreabilidade"}>{isAdmfull ? <Rastreabilidade /> : denied}</Route>
      <Route path={"/login"}>
        <Home />
      </Route>
      <Route path={"/404"} component={NotFound} />
      <Route component={NotFound} />
      </Switch>
    </>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light">
        <TooltipProvider>
          <Toaster />
          <WouterRouter base={appBasePath || undefined}>
            <Router />
          </WouterRouter>
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
