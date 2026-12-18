import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import Catalog from './pages/Catalog';

const Layout = lazy(() => import('./components/Layout'));
const Login = lazy(() => import('./pages/Login'));
const SalesReport = lazy(() => import('./pages/SalesReport'));
const Inventory = lazy(() => import('./pages/Inventory'));
// const Kardex = lazy(() => import('./pages/Kardex'));
const POS = lazy(() => import('./pages/POS'));
const Users = lazy(() => import('./pages/Users'));
const Alerts = lazy(() => import('./pages/Alerts'));
const Entregas = lazy(() => import('./pages/Entregas'));
const Movimientos = lazy(() => import('./pages/Movimientos'));

function RouteFallback() {
  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center">
      <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-teal-600" />
    </div>
  );
}

function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <BrowserRouter>
          <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route path="/" element={<Navigate to="/catalogo" replace />} />
              <Route path="/login" element={<Login />} />
              <Route path="/catalogo" element={<Catalog />} />
              <Route element={<Layout />}>
                <Route path="/inventory" element={<Inventory />} />
                <Route path="/pos" element={<POS />} />
                {/* <Route path="/kardex" element={<Kardex />} /> */}
                <Route path="/reports" element={<SalesReport />} />
                <Route path="/users" element={<Users />} />
                <Route path="/alerts" element={<Alerts />} />
                <Route path="/entregas" element={<Entregas />} />
                <Route path="/movimientos" element={<Movimientos />} />
              </Route>
              <Route path="*" element={<Navigate to="/catalogo" replace />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
}

export default App;