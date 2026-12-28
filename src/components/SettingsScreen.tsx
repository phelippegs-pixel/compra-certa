import {
  ArrowLeft,
  Database,
  Download,
  Moon,
  Plus,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
  Upload,
  WifiOff,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { HouseholdPanel, type useHousehold } from './Household.tsx';
import {
  clearAllLocalData,
  clearDemoDataOnly,
  db,
  exportDatabaseJSON,
  exportProductsCSV,
  getStorageEstimate,
  importDatabaseJSON,
} from '../db/database.ts';
import { registerCestaBasica } from '../db/cestaBasica.ts';
import { loadDemoData } from '../db/demoData.ts';
import { prepareAppForOfflineMarket, useOnlineStatus, usePWAInstall } from '../hooks/usePWA.ts';
import { createId, currentMonthKey, formatDateTimeBR, parseNumberBR } from '../lib/format.ts';
import type {
  AppSettings,
  Category,
  FamilyMember,
  StorageLocation,
  Supermarket,
} from '../types/domain.ts';

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function SettingsScreen({
  settings,
  categories,
  locations,
  supermarkets,
  familyMembers,
  house,
  onBack,
  onToast,
}: {
  settings: AppSettings;
  categories: Category[];
  locations: StorageLocation[];
  supermarkets: Supermarket[];
  familyMembers: FamilyMember[];
  house: ReturnType<typeof useHousehold>;
  onBack: () => void;
  onToast: (msg: string, tone?: 'success' | 'warning' | 'error' | 'info') => void;
}) {
  const isOnline = useOnlineStatus();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const importRef = useRef<HTMLInputElement | null>(null);

  const [greetingName, setGreetingName] = useState(settings.greetingName);
  const [budgetInput, setBudgetInput] = useState(String(settings.defaultBudget).replace('.', ','));
  const [greenThresh, setGreenThresh] = useState(String(settings.stockGreenThreshold));
  const [yellowThresh, setYellowThresh] = useState(String(settings.stockYellowThreshold));
  const [cheapPct, setCheapPct] = useState(String(settings.priceCheapPct));
  const [expPct, setExpPct] = useState(String(settings.priceExpensivePct));
  const [safetyDays, setSafetyDays] = useState(String(settings.safetyStockDays));

  const [newMarket, setNewMarket] = useState('');
  const [newLoc, setNewLoc] = useState('');
  const [newCat, setNewCat] = useState('');
  const [newMember, setNewMember] = useState('');

  const [offlineStatusMsg, setOfflineStatusMsg] = useState<string | null>(null);
  const [offlineOk, setOfflineOk] = useState(false);
  const [preparingOffline, setPreparingOffline] = useState(false);
  const [storageInfo, setStorageInfo] = useState({ usageBytes: 0, quotaBytes: 0, persisted: false });
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    getStorageEstimate().then(setStorageInfo);
  }, []);

  // If the other phone edits a preference, refresh only the field that changed.
  useEffect(() => setGreetingName(settings.greetingName), [settings.greetingName]);
  useEffect(() => setBudgetInput(String(settings.defaultBudget).replace('.', ',')), [settings.defaultBudget]);
  useEffect(() => setGreenThresh(String(settings.stockGreenThreshold)), [settings.stockGreenThreshold]);
  useEffect(() => setYellowThresh(String(settings.stockYellowThreshold)), [settings.stockYellowThreshold]);
  useEffect(() => setCheapPct(String(settings.priceCheapPct)), [settings.priceCheapPct]);
  useEffect(() => setExpPct(String(settings.priceExpensivePct)), [settings.priceExpensivePct]);
  useEffect(() => setSafetyDays(String(settings.safetyStockDays)), [settings.safetyStockDays]);

  const handleSavePrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    const budgetVal = Math.max(0, parseNumberBR(budgetInput));
    await db.transaction('rw', db.settings, db.monthlyBudgets, async () => {
      await db.settings.update('main', {
        greetingName: greetingName.trim() || 'Família',
        defaultBudget: budgetVal,
        stockGreenThreshold: Math.max(20, Math.min(95, Number(greenThresh) || 40)),
        stockYellowThreshold: Math.max(5, Math.min(50, Number(yellowThresh) || 15)),
        priceCheapPct: Math.max(1, Math.min(50, Number(cheapPct) || 10)),
        priceExpensivePct: Math.max(1, Math.min(50, Number(expPct) || 10)),
        safetyStockDays: Math.max(0, Math.min(30, Number(safetyDays))),
      });
      await db.monthlyBudgets.put({
        monthKey: currentMonthKey(),
        amount: budgetVal,
        updatedAt: new Date().toISOString(),
      });
    });
    onToast('Preferências salvas.');
  };

  const handlePrepareMarket = async () => {
    setPreparingOffline(true);
    setOfflineStatusMsg(null);
    const result = await prepareAppForOfflineMarket();
    setOfflineStatusMsg(result.message);
    setOfflineOk(result.ok);
    setPreparingOffline(false);
    getStorageEstimate().then(setStorageInfo);
    onToast(result.message, result.ok ? 'success' : 'warning');
  };

  const handleExportJSON = async () => {
    const json = await exportDatabaseJSON();
    downloadTextFile(`compra-certa-backup-${new Date().toISOString().slice(0, 10)}.json`, json, 'application/json');
    onToast('Backup JSON exportado.');
  };

  const handleExportCSV = async () => {
    const csv = await exportProductsCSV();
    downloadTextFile(`compra-certa-estoque-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv;charset=utf-8');
    onToast('Planilha CSV exportada.');
  };

  const handleImportJSON = async (file?: File | null) => {
    if (!file) return;
    if (house.state && !window.confirm('Os dados restaurados serão compartilhados com os outros celulares da casa. Continuar?')) return;
    try {
      const text = await file.text();
      const res = await importDatabaseJSON(text);
      onToast(`Backup restaurado (${res.importedProducts} produto(s)).`);
    } catch {
      onToast('Arquivo de backup inválido.', 'error');
    }
  };

  const formatMB = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;

  return (
    <div className="space-y-5 max-w-2xl mx-auto pb-10">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl px-2 text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
        >
          <ArrowLeft className="w-5 h-5" /> Voltar
        </button>
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">Configurações</h1>
      </div>

      <HouseholdPanel house={house} />

      {/* Offline & Market Prep Card */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Uso offline e sincronização
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isOnline ? 'Conectado' : 'Sem internet (modo offline)'} · {house.status}
              {settings.lastOfflineReadyAt ? ` · Preparado em ${formatDateTimeBR(settings.lastOfflineReadyAt)}` : ''}
            </p>
          </div>
          {!isOnline && <WifiOff className="w-5 h-5 text-amber-500 shrink-0" />}
        </div>

        <button
          type="button"
          onClick={handlePrepareMarket}
          disabled={preparingOffline}
          className="w-full min-h-[48px] rounded-xl bg-emerald-600 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
        >
          <ShieldCheck className="w-4 h-4" />
          {preparingOffline ? 'Verificando recursos...' : 'Preparar para o mercado'}
        </button>

        {offlineStatusMsg && (
            <p role="status" className={'text-xs font-medium ' + (offlineOk ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-800 dark:text-amber-300')}>
            {offlineStatusMsg}
          </p>
        )}

        {!isInstalled && (isInstallable || isIOS) && (
          <button
            type="button"
            onClick={() => (isInstallable ? install() : setShowIOSGuide((v) => !v))}
            className="w-full min-h-[44px] rounded-xl border border-emerald-600/40 text-emerald-700 dark:text-emerald-400 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Smartphone className="w-4 h-4" /> Instalar Compra Certa no celular
          </button>
        )}
        {showIOSGuide && (
          <p className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3 text-xs text-slate-600 dark:text-slate-300">
            No Safari (iPhone/iPad), toque em <strong>Compartilhar</strong> e depois em <strong>Adicionar à Tela de Início</strong>.
          </p>
        )}
      </section>

      {/* Theme & General Preferences */}
      <form onSubmit={handleSavePrefs} className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Aparência e limites
          </h2>
          <button
            type="button"
            onClick={() => db.settings.update('main', { theme: settings.theme === 'dark' ? 'light' : 'dark' })}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            {settings.theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            {settings.theme === 'dark' ? 'Modo claro' : 'Modo escuro'}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Nome na saudação</label>
            <input
              type="text"
              value={greetingName}
              onChange={(e) => setGreetingName(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Orçamento mensal (R$)</label>
            <input
              type="text"
              inputMode="decimal"
              value={budgetInput}
              onChange={(e) => setBudgetInput(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Estoque verde acima (%)</label>
            <input
              type="number"
              value={greenThresh}
              onChange={(e) => setGreenThresh(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Estoque amarelo acima (%)</label>
            <input
              type="number"
              value={yellowThresh}
              onChange={(e) => setYellowThresh(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Barato abaixo da mediana (%)</label>
            <input
              type="number"
              value={cheapPct}
              onChange={(e) => setCheapPct(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Caro acima da mediana (%)</label>
            <input
              type="number"
              value={expPct}
              onChange={(e) => setExpPct(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono"
            />
          </div>
        </div>
        <div>
          <label className="block text-xs text-slate-500 mb-1">Estoque de segurança (dias)</label>
          <input
            type="number"
            value={safetyDays}
            onChange={(e) => setSafetyDays(e.target.value)}
            className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono"
          />
        </div>

        <button
          type="submit"
          className="min-h-[44px] rounded-xl bg-emerald-600 px-5 text-sm font-semibold text-white hover:bg-emerald-700 cursor-pointer"
        >
          Salvar preferências
        </button>
      </form>

      {/* Family Members */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 space-y-3">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Integrantes da família</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">Toque no nome para editar. Use nomes diferentes para dividir a lista entre vocês.</p>
        <div className="flex flex-wrap gap-2">
          {familyMembers.map((m) => (
            <span key={m.id} className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 px-3 py-1.5 text-xs font-medium">
              <button type="button" className="min-h-9 underline decoration-dotted" aria-label={'Renomear ' + m.name}
                onClick={async () => {
                  const name = window.prompt('Nome na lista compartilhada', m.name)?.trim();
                  if (name) await db.familyMembers.update(m.id, { name });
                }}>{m.name}</button>
              {m.role !== 'owner' && (
                <button
                  type="button"
                  aria-label={'Remover ' + m.name}
                  onClick={() => db.transaction('rw', db.shoppingListItems, db.familyMembers, async () => {
                    await db.shoppingListItems.where('assignedMemberId').equals(m.id).modify({ assignedMemberId: undefined });
                    await db.familyMembers.delete(m.id);
                  })}
                  className="text-slate-400 hover:text-rose-600 cursor-pointer"
                >
                  ×
                </button>
              )}
            </span>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={newMember}
            onChange={(e) => setNewMember(e.target.value)}
            placeholder="Adicionar integrante (ex.: Esposa)"
            className="flex-1 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
          />
          <button
            type="button"
            onClick={async () => {
              if (!newMember.trim()) return;
              await db.familyMembers.put({
                id: createId('mem'),
                name: newMember.trim(),
                role: 'member',
                color: '#0284c7',
                createdAt: new Date().toISOString(),
              });
              setNewMember('');
            }}
            className="min-h-[42px] px-4 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </section>

      {/* Supermarkets, Locations, Categories */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 space-y-5">
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Supermercados</h3>
          <div className="flex flex-wrap gap-1.5 text-xs text-slate-600 dark:text-slate-300">
            {supermarkets.length === 0 ? <span>Nenhum cadastrado</span> : supermarkets.map((m) => (
              <span key={m.id} className="rounded-lg bg-slate-100 dark:bg-slate-800 px-2.5 py-1">
                {m.name}
              </span>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={newMarket}
              onChange={(e) => setNewMarket(e.target.value)}
              placeholder="Novo supermercado"
              className="flex-1 min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
            />
            <button
              type="button"
              onClick={async () => {
                if (!newMarket.trim()) return;
                await db.supermarkets.put({ id: createId('mkt'), name: newMarket.trim(), createdAt: new Date().toISOString() });
                setNewMarket('');
              }}
              className="min-h-[40px] px-3 rounded-xl bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
            >
              Adicionar
            </button>
          </div>
        </div>

        <div className="space-y-2 pt-3 border-t border-slate-100 dark:border-slate-800">
          <h3 className="text-sm font-semibold">Locais de armazenamento</h3>
          <div className="flex flex-wrap gap-1.5 text-xs text-slate-600 dark:text-slate-300">
            {locations.map((l) => (
              <span key={l.id} className="rounded-lg bg-slate-100 dark:bg-slate-800 px-2.5 py-1">{l.name}</span>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={newLoc}
              onChange={(e) => setNewLoc(e.target.value)}
              placeholder="Novo local (ex.: Varanda, Adega)"
              className="flex-1 min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
            />
            <button
              type="button"
              onClick={async () => {
                if (!newLoc.trim()) return;
                await db.storageLocations.put({ id: createId('loc'), name: newLoc.trim(), iconKey: 'box', sortOrder: locations.length + 1 });
                setNewLoc('');
              }}
              className="min-h-[40px] px-3 rounded-xl bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
            >
              Adicionar
            </button>
          </div>
        </div>

        <div className="space-y-2 pt-3 border-t border-slate-100 dark:border-slate-800">
          <h3 className="text-sm font-semibold">Categorias</h3>
          <div className="flex flex-wrap gap-1.5 text-xs text-slate-600 dark:text-slate-300">
            {categories.map((c) => (
              <span key={c.id} className="rounded-lg bg-slate-100 dark:bg-slate-800 px-2.5 py-1">{c.name}</span>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={newCat}
              onChange={(e) => setNewCat(e.target.value)}
              placeholder="Nova categoria (ex.: Pet)"
              className="flex-1 min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
            />
            <button
              type="button"
              onClick={async () => {
                if (!newCat.trim()) return;
                await db.categories.put({ id: createId('cat'), name: newCat.trim(), iconKey: 'box', sortOrder: categories.length + 1, aisleOrder: categories.length + 1 });
                setNewCat('');
              }}
              className="min-h-[40px] px-3 rounded-xl bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
            >
              Adicionar
            </button>
          </div>
        </div>
      </section>

      {/* Backup, Storage, Cloud readiness & Demo toggle */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-2">
              <Database className="w-4 h-4 text-emerald-600" /> Backup e armazenamento local
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              Uso estimado: {formatMB(storageInfo.usageBytes)} · Persistência protegida: {storageInfo.persisted ? 'Sim' : 'Padrão do navegador'}
            </p>
          </div>
        </div>
        <p className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 rounded-xl p-3">
          {house.state ? 'Os dados da casa também ficam no servidor. O backup inclui as fotos e não contém o código de acesso.' : 'Seus dados ficam neste aparelho. Faça backups em JSON antes de limpar os dados do navegador.'}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <button
            type="button"
            onClick={handleExportJSON}
            className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" /> Backup JSON
          </button>
          <button
            type="button"
            onClick={handleExportCSV}
            className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" /> Exportar CSV
          </button>
          <input
            ref={importRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(e) => handleImportJSON(e.target.files?.[0])}
          />
          <button
            type="button"
            onClick={() => importRef.current?.click()}
            className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-4 h-4" /> Restaurar JSON
          </button>
        </div>



        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={async () => {
              const added = await registerCestaBasica();
              onToast(
                added > 0
                  ? `${added} item(ns) da cesta básica adicionados à despensa.`
                  : 'Todos os itens da cesta básica já estão cadastrados.',
                added > 0 ? 'success' : 'info',
              );
            }}
            className="min-h-[42px] rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 px-4 text-xs font-semibold cursor-pointer"
          >
            Adicionar itens da cesta básica
          </button>
          {settings.demoModeActive ? (
            <button
              type="button"
              onClick={async () => {
                await clearDemoDataOnly();
                onToast('Dados de demonstração removidos.');
              }}
              className="min-h-[42px] rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 px-4 text-xs font-semibold cursor-pointer"
            >
              Remover dados de exemplo
            </button>
          ) : (
            <button
              type="button"
              onClick={async () => {
                await loadDemoData();
                onToast('Dados de demonstração carregados (separados dos seus dados reais).');
              }}
              className="min-h-[42px] rounded-xl bg-slate-100 dark:bg-slate-800 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Carregar modo demonstração
            </button>
          )}
          <button
            type="button"
            onClick={async () => {
              if (house.state) { onToast('Desconecte este celular da casa antes de apagar os dados locais.', 'warning'); return; }
              if (window.confirm('Tem certeza que deseja apagar TODOS os dados locais deste aparelho? Esta ação não pode ser desfeita.')) {
                await clearAllLocalData();
                onToast('Dados locais apagados.', 'warning');
              }
            }}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-400 px-4 text-xs font-semibold cursor-pointer"
          >
            <Trash2 className="w-4 h-4" /> Apagar todos os dados
          </button>
        </div>
      </section>
    </div>
  );
}
