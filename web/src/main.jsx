import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AppProvider } from './store';
import Layout from './Layout';
import Splash from './Splash';
import Home from './pages/Home';
import Catalog from './pages/Catalog';
import Product from './pages/Product';
import Cart from './pages/Cart';
import { Login, Register } from './pages/Auth';
import QuoteRequest from './pages/QuoteRequest';
import { ServicesList, ServiceRequestForm, ServiceRequestDetail } from './pages/Services';
import Orders from './pages/Orders';
import Profile from './pages/Profile';
import Track from './pages/Track';
import Account from './pages/Account';
import { Loading } from './ui';
import './styles.css';
import './theme.css';

const Admin = lazy(() => import('./pages/Admin'));

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <AppProvider>
        <Splash />
        <Routes>
          <Route path="/admin/*" element={<Suspense fallback={<Loading />}><Admin /></Suspense>} />
          <Route element={<Layout />}>
            <Route index element={<Home />} />
            <Route path="produits" element={<Catalog />} />
            <Route path="categorie/:slug" element={<Catalog />} />
            <Route path="produit/:slug" element={<Product />} />
            <Route path="panier" element={<Cart />} />
            <Route path="connexion" element={<Login />} />
            <Route path="inscription" element={<Register />} />
            <Route path="devis" element={<QuoteRequest />} />
            <Route path="services" element={<ServicesList />} />
            <Route path="services/nouveau" element={<ServiceRequestForm />} />
            <Route path="services/demandes/:id" element={<ServiceRequestDetail />} />
            <Route path="commandes" element={<Orders />} />
            <Route path="profil" element={<Profile />} />
            <Route path="suivi" element={<Track />} />
            <Route path="suivi/:code" element={<Track />} />
            <Route path="compte/*" element={<Account />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </AppProvider>
    </BrowserRouter>
  </StrictMode>
);
