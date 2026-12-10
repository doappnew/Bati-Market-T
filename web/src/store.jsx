import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './api';

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

export function AppProvider({ children }) {
  const [user, setUser] = useState(undefined); // undefined = chargement
  const [cartCount, setCartCount] = useState(0);
  const [unread, setUnread] = useState(0);
  const [toasts, setToasts] = useState([]);

  const refresh = useCallback(async () => {
    try { const r = await api.get('/api/auth/me'); setUser(r.user); setCartCount(r.cart_count || 0); setUnread(r.unread || 0); }
    catch { setUser(null); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  const toast = useCallback((msg, kind = 'ok') => {
    const id = Math.random();
    setToasts(t => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 4200);
  }, []);

  const value = useMemo(() => ({ user, setUser, cartCount, setCartCount, unread, refresh, toast,
    isStaff: !!user && ['admin', 'manager', 'driver'].includes(user.role),
    isPro: !!user && user.role === 'pro' && user.pro_status === 'approved' }), [user, cartCount, unread, refresh, toast]);
  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">{toasts.map(t => <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>)}</div>
    </Ctx.Provider>
  );
}
