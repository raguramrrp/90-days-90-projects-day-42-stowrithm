import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppLayout } from './components/Layout';
import { ToastProvider } from './components/ToastProvider';
import { WarehousePage } from './pages/WarehousePage';
import { WarehouseLayoutPage } from './pages/WarehouseLayoutPage';
import { ProductDetailPage } from './pages/ProductDetailPage';
import { DemandPage } from './pages/DemandPage';
import { OptimizationPage } from './pages/OptimizationPage';
import { PickPathsPage } from './pages/PickPathsPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { ConfigurationPage } from './pages/ConfigurationPage';
import { StockProductsPage } from './pages/StockProductsPage';
import { MoveTasksPage } from './pages/MoveTasksPage';
import { AutomationPage } from './pages/AutomationPage';
import { YardDocksPage } from './pages/YardDocksPage';
import { CamerasPage } from './pages/CamerasPage';
import { SecurityCenterPage } from './pages/SecurityCenterPage';
import { LoginPage, NotificationsPage, ProfilePage, UsersPage } from './pages/AdminPages';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 15_000, retry: 1 },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route
              path="*"
              element={
                <AppLayout>
                  <Routes>
                    <Route path="/" element={<Navigate to="/warehouse" replace />} />
                    <Route path="/warehouse" element={<WarehousePage />} />
                    <Route path="/warehouse/layout" element={<WarehouseLayoutPage />} />
                    <Route path="/stock" element={<StockProductsPage />} />
                    <Route path="/inventory" element={<StockProductsPage />} />
                    <Route path="/inventory/:id" element={<StockProductsPage />} />
                    <Route path="/products" element={<StockProductsPage />} />
                    <Route path="/products/:id" element={<ProductDetailPage />} />
                    <Route path="/demand" element={<DemandPage />} />
                    <Route path="/demand/abc-xyz" element={<DemandPage />} />
                    <Route path="/demand/affinity" element={<DemandPage />} />
                    <Route path="/optimization" element={<OptimizationPage />} />
                    <Route path="/optimization/runs" element={<OptimizationPage />} />
                    <Route path="/optimization/:id" element={<OptimizationPage />} />
                    <Route path="/pick-paths" element={<PickPathsPage />} />
                    <Route path="/automation" element={<AutomationPage />} />
                    <Route path="/cameras" element={<CamerasPage />} />
                    <Route path="/security" element={<SecurityCenterPage />} />
                    <Route path="/docks" element={<YardDocksPage />} />
                    <Route path="/tasks" element={<MoveTasksPage />} />
                    <Route path="/fleet" element={<MoveTasksPage />} />
                    <Route path="/fleet/:id" element={<MoveTasksPage />} />
                    <Route path="/replenishment" element={<MoveTasksPage />} />
                    <Route path="/execution" element={<MoveTasksPage />} />
                    <Route path="/execution/:id" element={<MoveTasksPage />} />
                    <Route path="/analytics" element={<AnalyticsPage />} />
                    <Route path="/configuration" element={<ConfigurationPage />} />
                    <Route path="/configuration/warehouse" element={<ConfigurationPage />} />
                    <Route path="/configuration/zones" element={<ConfigurationPage />} />
                    <Route path="/configuration/racks" element={<ConfigurationPage />} />
                    <Route path="/configuration/locations" element={<ConfigurationPage />} />
                    <Route path="/users" element={<UsersPage />} />
                    <Route path="/notifications" element={<NotificationsPage />} />
                    <Route path="/profile" element={<ProfilePage />} />
                    <Route path="*" element={<Navigate to="/warehouse" replace />} />
                  </Routes>
                </AppLayout>
              }
            />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}

export default App;
