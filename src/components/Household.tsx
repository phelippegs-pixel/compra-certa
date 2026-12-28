import { useLiveQuery } from 'dexie-react-hooks';
import { liveQuery } from 'dexie';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, RefreshCw, Users } from 'lucide-react';
import { db } from '../db/database.ts';
import { connectHouse, exportSnapshot, readHouse, syncHouse, type Divergence } from '../db/household.ts';
import { formatDateTimeBR } from '../lib/format.ts';
import type { Resolution } from '../lib/household.ts';

function message(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError) && error.name === 'Error'
    ? error.message : 'Não foi possível conectar ao servidor. Os dados continuam salvos no aparelho.';
}

export function useHousehold(ready: boolean, online: boolean) {
  const state = useLiveQuery(async () => {
    if (!ready) return;
    const link = await db.household.get('main');
    if (link) return { code: link.code, lastSyncAt: link.lastSyncAt, backup: Boolean(link.beforeJoining) };
  }, [ready]);
  const [issue, setIssue] = useState('');
  const [conflict, setConflict] = useState<Divergence | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const lock = useRef(false);
  const update = useCallback(async (prefer?: Resolution) => {
    if (!state?.code || !online || lock.current || (conflict && !prefer)) return;
    lock.current = true;
    setBusy(true);
    try {
      const result = await syncHouse(prefer && conflict ? { prefer, previous: conflict } : undefined);
      setConflict(result);
      setIssue('');
      setDirty(false);
    } catch (e) { setIssue(message(e)); }
    finally { lock.current = false; setBusy(false); }
  }, [state?.code, online, conflict]);

  useEffect(() => {
    if (!state?.code) { setIssue(''); setConflict(null); setDirty(false); return; }
    if (!online || conflict) return;
    const refresh = () => { if (!document.hidden) void update(); };
    let timer: ReturnType<typeof setTimeout>;
    let initial = true;
    const watch = liveQuery(readHouse).subscribe({
      next() {
        if (initial) { initial = false; return; }
        setDirty(true);
        clearTimeout(timer);
        timer = setTimeout(() => void update(), 600);
      },
      error: e => setIssue(message(e)),
    });
    refresh();
    const poll = setInterval(refresh, 6000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearTimeout(timer); clearInterval(poll); watch.unsubscribe();
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [state?.code, online, conflict, update]);

  const status = !state ? 'Neste aparelho' : conflict ? 'Revisar diferenças' : !online
    ? 'Casa offline' : issue ? 'Envio pendente' : dirty ? 'Sincronizando' : 'Casa compartilhada';
  return { state, issue, conflict, busy, online, update, status };
}

export function HouseholdPanel({ house }: { house: ReturnType<typeof useHousehold> }) {
  const { state, issue, conflict, busy, online, update } = house;
  const [invite, setInvite] = useState('');
  const [reveal, setReveal] = useState(false);
  const [notice, setNotice] = useState('');
  const [working, setWorking] = useState(false);
  const connect = async (joining: boolean) => {
    if (working || state) return;
    if (joining && !window.confirm('Usar a base da casa neste celular? A lista e o estoque atuais serão substituídos. Uma cópia anterior ficará disponível para baixar neste aparelho.')) return;
    setWorking(true); setNotice('');
    try {
      await connectHouse(joining ? invite.trim() : undefined);
      setReveal(!joining); setInvite('');
      // Reopen forms from the new household so local draft values cannot overwrite it.
      if (joining) location.reload();
    } catch (err) { setNotice(message(err)); }
    finally { setWorking(false); }
  };
  const btn = 'min-h-11 text-xs font-semibold rounded-xl px-3 border border-slate-300 dark:border-slate-700 disabled:opacity-50';
  const primary = 'min-h-11 text-sm font-semibold rounded-xl px-4 bg-emerald-700 text-white disabled:opacity-50';
  return (
    <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3">
      <h2 className="flex items-center gap-2 font-bold"><Users className="w-5 h-5 text-emerald-600"/>Casa compartilhada</h2>
      <p className="text-sm text-slate-600 dark:text-slate-300">
        {state ? 'Os dois celulares usam a mesma base. Alterações sem internet serão enviadas ao reconectar.'
          : 'Crie a casa uma vez. No outro celular, abra este mesmo aplicativo e entre com o código. A casa inclui listas, estoque, compras, fotos de cupons, histórico e orçamento.'}
      </p>
      <p className="text-xs text-amber-800 dark:text-amber-300">Quem tiver o código poderá ver e editar todos os dados da casa. Compartilhe apenas em particular.</p>
      {!state ? <>
        <button type="button" className={primary} disabled={!online || working} onClick={() => connect(false)}>Criar casa com meus dados</button>
        <div className="border-t border-slate-200 dark:border-slate-800 pt-3 flex gap-2 flex-wrap">
          <input type="password" autoComplete="off" value={invite} onChange={e => setInvite(e.target.value)} placeholder="Código da casa" aria-label="Código da casa" className="flex-1 min-w-0 w-full border border-slate-300 dark:border-slate-700 rounded-xl px-3 bg-transparent min-h-11"/>
          <button type="button" className={btn} disabled={working || !online || !invite.trim()} onClick={() => connect(true)}>Entrar na casa</button>
        </div>
        {!online && <p className="text-xs">Conecte-se à internet para vincular os aparelhos.</p>}
      </> : <>
        <p className="text-xs">{house.status} · Última atualização em {formatDateTimeBR(state.lastSyncAt)}</p>
        {reveal && <code className="block break-all select-all text-sm bg-slate-100 dark:bg-slate-950 rounded-lg p-3">{state.code}</code>}
        <div className="flex gap-2 flex-wrap">
          <button type="button" className={btn} onClick={()=>setReveal(!reveal)}>{reveal ? 'Ocultar código' : 'Mostrar código'}</button>
          <button type="button" className={btn + ' flex items-center gap-1'} onClick={async () => {
            try { await navigator.clipboard.writeText(state.code); setNotice('Código copiado.'); }
            catch { setReveal(true); setNotice('Selecione o código para copiar.'); }
          }}><Copy className="w-4 h-4"/> Copiar código</button>
          <button type="button" className={btn + ' flex items-center gap-1'} disabled={!online || busy || !!conflict} onClick={()=>update()}><RefreshCw className="w-4 h-4"/> Sincronizar</button>
        </div>
        {issue && <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">{issue}</p>}
        {conflict && <div className="rounded-xl bg-amber-50 dark:bg-amber-950 p-3 space-y-2 text-sm">
          <h3 className="font-bold">Alterações nos dois celulares</h3>
          <p>{conflict.conflicts.join(' · ')}</p>
          <p>{conflict.whole ? 'As movimentações estão relacionadas. Escolha qual base inteira manter e salve a outra antes de continuar.' : 'Escolha qual versão manter nos campos em conflito. O restante será combinado.'}</p>
          <div className="flex gap-2 flex-wrap">
            <button type="button" className={btn} onClick={()=>exportSnapshot(conflict.local, 'local')}>Baixar deste celular</button>
            <button type="button" className={btn} onClick={()=>exportSnapshot(conflict.remote, 'casa')}>Baixar da casa</button>
          </div>
          <div className="flex gap-2 flex-wrap">
            {(['local','remote'] as const).map(side => <button type="button" key={side} className={btn} disabled={!online || busy}
              onClick={()=>{if(window.confirm('Aplicar a escolha aos dois celulares?')) void update(side);}}>
              {side === 'local' ? 'Manter deste celular' : 'Manter da casa'}
            </button>)}
          </div>
        </div>}
        {state.backup && <button type="button" className={btn} onClick={async()=>{
          const previous = (await db.household.get('main'))?.beforeJoining;
          if (previous) exportSnapshot(previous,'antes-da-casa');
        }}>Baixar dados anteriores deste celular</button>}
        <button type="button" disabled={busy} className="block min-h-11 text-xs underline" onClick={async()=>{
          if(window.confirm('Desconectar apenas este aparelho? Os dados atuais ficarão aqui. Baixe a cópia anterior antes de sair se precisar dela. Anote o código para reconectar.')) {
            await db.household.delete('main'); setNotice(''); setReveal(false);
          }
        }}>Desconectar este celular</button>
      </>}
      {notice && <p role="status" className="text-sm">{notice}</p>}
    </section>
  );
}
