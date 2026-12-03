import React, { useState } from 'react';
import { Cloud, CloudOff, RefreshCw, CheckCircle2, AlertCircle } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useApp } from '../contexts/AppContext';
import { uploadFileToDrive } from '../lib/googleWorkspace';
import { GoogleSignInButton } from './GoogleSignInButton';

export default function CloudSync() {
  const { hasWorkspaceAuth, connectGoogleWorkspace } = useAuth();
  const { works, frentes, employees, equipments, schedules, productivityLogs } = useApp();
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleConnect = async () => {
    setError(null);
    try {
      await connectGoogleWorkspace();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Falha ao autenticar com Google');
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setError(null);
    try {
      const payload = {
        exportedAt: new Date().toISOString(),
        works,
        frentes,
        employees,
        equipments,
        schedules,
        productivityLogs,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const dateTag = new Date().toISOString().split('T')[0];
      await uploadFileToDrive({
        file: blob,
        fileName: `nivelar-obras-backup-${dateTag}.json`,
        mimeType: 'application/json',
      });
      setLastSync(new Date().toLocaleString('pt-BR'));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao sincronizar');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="bg-white p-6 rounded-2xl border border-slate-100 shadow-sm">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <div className={`p-2 rounded-lg ${hasWorkspaceAuth ? 'bg-blue-50 text-blue-600' : 'bg-slate-50 text-slate-400'}`}>
            <Cloud size={20} />
          </div>
          <div>
            <h3 className="font-bold text-slate-900">Sincronização em Nuvem</h3>
            <p className="text-xs text-slate-500">Backup direto no Google Drive</p>
          </div>
        </div>
        {hasWorkspaceAuth ? (
          <span className="flex items-center gap-1 text-[10px] font-bold text-emerald-600 bg-emerald-50 px-2 py-1 rounded-full uppercase">
            <CheckCircle2 size={10} /> Conectado
          </span>
        ) : (
          <span className="flex items-center gap-1 text-[10px] font-bold text-slate-400 bg-slate-50 px-2 py-1 rounded-full uppercase">
            <CloudOff size={10} /> Desconectado
          </span>
        )}
      </div>

      <div className="space-y-4">
        {!hasWorkspaceAuth ? (
          <div className="bg-slate-50 p-4 rounded-xl border border-dashed border-slate-200 flex flex-col items-center">
            <p className="text-sm text-slate-600 mb-4 text-center">
              Conecte sua conta do Google para manter seus backups no Google Drive.
            </p>
            <GoogleSignInButton onClick={handleConnect} label="Sign in with Google" />
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between text-sm">
              <span className="text-slate-500">Último Backup</span>
              <span className="font-medium text-slate-700">{lastSync || 'Nunca'}</span>
            </div>

            <button
              onClick={handleSync}
              disabled={syncing}
              className={`w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-bold transition-all ${
                syncing
                  ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                  : 'bg-blue-600 text-white hover:bg-blue-700 shadow-lg shadow-blue-600/20'
              }`}
            >
              <RefreshCw size={16} className={syncing ? 'animate-spin' : ''} />
              {syncing ? 'Sincronizando...' : 'Sincronizar Agora'}
            </button>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 p-3 bg-red-50 text-red-600 rounded-xl text-xs border border-red-100">
            <AlertCircle size={14} className="shrink-0 mt-0.5" />
            <p>{error}</p>
          </div>
        )}
      </div>
    </div>
  );
}
