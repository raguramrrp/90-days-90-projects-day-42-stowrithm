import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Bell, LogOut, ShieldCheck, User as UserIcon } from 'lucide-react';
import { apiFetch } from '../api';
import { useAppStore } from '../store';
import { BrandLogo } from '../components/Layout';

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const { setAuth } = useAppStore();
  const [email, setEmail] = useState('admin@stowrithm.local');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const loginMut = useMutation({
    mutationFn: () =>
      apiFetch('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      }),
    onSuccess: (res) => {
      setAuth(res.user, res.access_token);
      navigate('/warehouse');
    },
    onError: (e: any) => setError(e.message || 'Authentication failed'),
  });

  return (
    <div className="min-h-screen app-bg flex items-center justify-center p-4">
      <div className="glass-card rounded-3xl max-w-md w-full p-7 border border-slate-600/30 space-y-5">
        <BrandLogo />
        <div>
          <h1 className="text-xl font-extrabold text-white">Operator Sign In</h1>
          <p className="text-xs text-slate-400 mt-1">
            Role-based access controls govern inventory adjustments, plan approvals, and warehouse administration.
          </p>
        </div>
        {error && <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-300">{error}</div>}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            loginMut.mutate();
          }}
          className="space-y-3"
        >
          <div>
            <label className="text-xs text-slate-300 block mb-1">Work Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full h-10 px-3 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white focus:outline-none focus:border-amber-500/60"
            />
          </div>
          <div>
            <label className="text-xs text-slate-300 block mb-1">Password</label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              className="w-full h-10 px-3 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white focus:outline-none focus:border-amber-500/60"
            />
          </div>
          <button type="submit" disabled={loginMut.isPending} className="amber-btn w-full h-10 rounded-xl text-sm">
            {loginMut.isPending ? 'Verifying...' : 'Sign In'}
          </button>
        </form>
        <div className="text-[11px] text-slate-400 border-t border-slate-800 pt-3">
          Local development accounts are documented in <span className="font-mono text-slate-300">QUICKSTART.md</span>.
        </div>
      </div>
    </div>
  );
};

export const NotificationsPage: React.FC = () => {
  const qc = useQueryClient();
  const { data: notes = [] } = useQuery({
    queryKey: ['notifications-list'],
    queryFn: () => apiFetch<any[]>('/notifications'),
  });
  const markAll = useMutation({
    mutationFn: () => apiFetch('/notifications/read-all', { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notifications-list'] });
      qc.invalidateQueries({ queryKey: ['notifications-count'] });
    },
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
          <Bell className="w-6 h-6 text-amber-400" /> Operational Notices
        </h1>
        <button type="button" onClick={() => markAll.mutate()} className="px-3.5 h-9 rounded-xl bg-slate-800 border border-slate-600 text-xs font-semibold text-slate-200 hover:border-amber-400/50">
          Mark All Read
        </button>
      </div>
      <div className="space-y-2.5">
        {notes.map((n) => (
          <div key={n.id} className={`glass-card rounded-2xl p-4 border ${n.read ? 'border-slate-700/30 opacity-75' : 'border-amber-500/35'}`}>
            <div className="flex items-center justify-between">
              <div className="text-sm font-bold text-white">{n.title}</div>
              <span className="text-[10px] uppercase px-2 py-0.5 rounded bg-slate-800 text-amber-300">{n.notification_type}</span>
            </div>
            <p className="text-xs text-slate-300 mt-1">{n.message}</p>
          </div>
        ))}
      </div>
    </div>
  );
};

export const UsersPage: React.FC = () => {
  const { data: users, error } = useQuery({
    queryKey: ['users'],
    queryFn: () => apiFetch<any[]>('/users'),
    retry: false,
  });

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
        <ShieldCheck className="w-6 h-6 text-amber-400" /> Accounts & Role Permissions
      </h1>
      {error ? (
        <div className="glass-card rounded-2xl p-5 text-xs text-amber-300 border border-amber-500/30">
          Administrator or Warehouse Manager sign-in is required to view account management records.
        </div>
      ) : (
        <div className="glass-card rounded-2xl overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900/80 text-slate-400 uppercase text-[10.5px]">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {(users || []).map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-2.5 text-white font-semibold">{u.name}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-300">{u.email}</td>
                  <td className="px-4 py-2.5 capitalize text-amber-300">{u.role.replace('_', ' ')}</td>
                  <td className="px-4 py-2.5 text-emerald-400">{u.active ? 'Active' : 'Disabled'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export const ProfilePage: React.FC = () => {
  const navigate = useNavigate();
  const { user, logout } = useAppStore();
  return (
    <div className="max-w-lg space-y-4">
      <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
        <UserIcon className="w-6 h-6 text-amber-400" /> Account Profile
      </h1>
      <div className="glass-card rounded-2xl p-5 space-y-3 text-xs">
        {user ? (
          <>
            <div className="text-lg font-extrabold text-white">{user.name}</div>
            <div className="font-mono text-slate-300">{user.email}</div>
            <div className="inline-block px-3 py-1 rounded-full bg-amber-500/20 text-amber-300 font-semibold capitalize">
              {user.role.replace('_', ' ')}
            </div>
            <div className="pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => {
                  logout();
                  navigate('/login');
                }}
                className="px-4 h-9 rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-300 font-semibold flex items-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" /> Sign Out
              </button>
            </div>
          </>
        ) : (
          <button type="button" onClick={() => navigate('/login')} className="amber-btn px-4 h-9 rounded-xl">
            Go to Sign In
          </button>
        )}
      </div>
    </div>
  );
};
