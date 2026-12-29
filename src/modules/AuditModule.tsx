import { useCallback, useEffect, useState } from 'react';
import {
  collection,
  getDocs,
  limit,
  query,
  startAfter,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { useAuth } from '@/src/context/AuthContext';
import { getDb } from '@/src/services/firebase';
import { setCached } from '@/src/services/firestoreCache';
import { trackRead } from '@/src/services/quotaTracker';
import { extractFirestoreError, formatTimestamp } from '@/src/services/firestoreHelpers';
import {
  EmptyState,
  ErrorBanner,
  LoadingRows,
  LoadMoreBar,
  ModuleHeader,
} from '@/src/components/ui/Primitives';
import type { AuditLogDoc } from '@/src/types/ea';

const PAGE_SIZE = 30;

export function AuditModule() {
  const { email } = useAuth();
  const [rows, setRows] = useState<AuditLogDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [moduleFilter, setModuleFilter] = useState('ALL');
  const [userSearch, setUserSearch] = useState('');

  const fetchLogs = useCallback(
    async (mode: 'init' | 'more') => {
      if (!email) return;
      if (mode === 'more') setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const db = getDb();
        const constraints = [
          where('visibleToEmails', 'array-contains', email),
          limit(PAGE_SIZE),
        ];
        const q =
          mode === 'more' && lastDoc
            ? query(collection(db, 'audit_logs'), ...constraints, startAfter(lastDoc))
            : query(collection(db, 'audit_logs'), ...constraints);

        const snap = await getDocs(q);
        trackRead(snap.size);
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLogDoc, 'id'>) }))
          .sort((a, b) => {
            const ta = (a.createdAt as { seconds?: number } | null)?.seconds || 0;
            const tb = (b.createdAt as { seconds?: number } | null)?.seconds || 0;
            return tb - ta;
          });

        const merged = mode === 'more' ? [...rows, ...list] : list;
        setRows(merged);
        setLastDoc(snap.docs[snap.docs.length - 1] || null);
        setHasMore(snap.size === PAGE_SIZE);
        setCached('audit:list', merged);
      } catch (err) {
        setError(extractFirestoreError(err));
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [email, lastDoc, rows],
  );

  useEffect(() => {
    void fetchLogs('init');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [email]);

  const modules = Array.from(new Set(rows.map((r) => r.module))).filter(Boolean);
  const filtered = rows.filter((r) => {
    if (moduleFilter !== 'ALL' && r.module !== moduleFilter) return false;
    if (userSearch.trim()) {
      const q = userSearch.toLowerCase();
      return (
        String(r.actorEmail).toLowerCase().includes(q) ||
        String(r.summary).toLowerCase().includes(q) ||
        String(r.entityFolio || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Auditoría Inmutable"
        description="Consulta paginada de eventos audit_logs registrados por administradores y usuarios de EA v2.0.0."
        onRefresh={() => fetchLogs('init')}
        refreshing={loading}
      />

      {error && <ErrorBanner message={error} onRetry={() => fetchLogs('init')} />}

      <div className="flex flex-col sm:flex-row gap-3">
        <input
          className="ea-input sm:max-w-xs"
          placeholder="Buscar por usuario, folio o resumen…"
          value={userSearch}
          onChange={(e) => setUserSearch(e.target.value)}
        />
        <select
          className="ea-input sm:w-48"
          value={moduleFilter}
          onChange={(e) => setModuleFilter(e.target.value)}
        >
          <option value="ALL">Todos los módulos</option>
          {modules.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <LoadingRows cols={5} rows={6} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="Sin eventos registrados"
          description="Las acciones relevantes del panel quedarán registradas aquí de forma inmutable."
        />
      ) : (
        <>
          <div className="ea-card overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="ea-th">Fecha</th>
                  <th className="ea-th">Módulo</th>
                  <th className="ea-th">Acción</th>
                  <th className="ea-th">Resumen</th>
                  <th className="ea-th">Usuario</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((a) => (
                  <tr key={a.id}>
                    <td className="ea-td font-mono text-[11px] whitespace-nowrap">
                      {formatTimestamp(a.createdAt)}
                    </td>
                    <td className="ea-td font-mono text-[11px] text-[#1A1A1A] dark:text-[#E5E5E5]">
                      {a.module}
                    </td>
                    <td className="ea-td font-mono text-[11px]">{a.action}</td>
                    <td className="ea-td text-xs">
                      {a.entityFolio && (
                        <span className="font-mono mr-1.5 opacity-80">{a.entityFolio}</span>
                      )}
                      {a.summary}
                    </td>
                    <td className="ea-td font-mono text-[11px]">{a.actorEmail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <LoadMoreBar
            count={rows.length}
            hasMore={hasMore}
            loading={loadingMore}
            onLoadMore={() => fetchLogs('more')}
          />
        </>
      )}
    </div>
  );
}
