import { BrandContext, BrandHistory } from './components/Brands.tsx';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ClipboardList,
  History,
  Home,
  Package,
  Scale,
  Settings,
  ShoppingBasket,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { ComparatorScreen } from './components/ComparatorScreen.tsx';
import { HistoryFinanceScreen } from './components/HistoryFinanceScreen.tsx';
import { HomeScreen } from './components/HomeScreen.tsx';
import { useHousehold } from './components/Household.tsx';
import { PantryAuditScreen } from './components/PantryAuditScreen.tsx';
import { PantryScreen } from './components/PantryScreen.tsx';
import { ProductDetailView } from './components/ProductDetailView.tsx';
import { ProductFormModal } from './components/ProductFormModal.tsx';
import { ReceiptScreen } from './components/ReceiptScreen.tsx';
import { SettingsScreen } from './components/SettingsScreen.tsx';
import { ShoppingListScreen } from './components/ShoppingListScreen.tsx';
import { ShoppingModeScreen } from './components/ShoppingModeScreen.tsx';
import { ToastBanner } from './components/UIComponents.tsx';
import { db, DEFAULT_SETTINGS, ensureDbInitialized } from './db/database.ts';
import { loadDemoData } from './db/demoData.ts';
import { useOnlineStatus } from './hooks/usePWA.ts';
import type { NavTab, Product, SecondaryView } from './types/domain.ts';

export default function App() {
  const isOnline = useOnlineStatus();
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<NavTab>('home');
  const [secondary, setSecondary] = useState<SecondaryView | null>(() =>
    window.history.state?.receiptReturn?.expires > Date.now() ? 'receipt' : null);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [compareProduct, setCompareProduct] = useState<Product | null>(null);
  const [historyProductId, setHistoryProductId] = useState<string | null>(null);

  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [prefillBarcode, setPrefillBarcode] = useState<string | undefined>(undefined);
  const [toast, setToast] = useState<{ message: string; tone?: 'success' | 'warning' | 'error' | 'info' } | null>(null);

  const showToast = (message: string, tone: 'success' | 'warning' | 'error' | 'info' = 'success') => {
    setToast({ message, tone });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3600);
  };

  useEffect(() => {
    ensureDbInitialized().then(() => setReady(true));
  }, []);

  const settings = useLiveQuery(() => db.settings.get('main'), []) ?? DEFAULT_SETTINGS;
  const categories = useLiveQuery(() => db.categories.orderBy('sortOrder').toArray(), []) ?? [];
  const locations = useLiveQuery(() => db.storageLocations.orderBy('sortOrder').toArray(), []) ?? [];
  const supermarkets = useLiveQuery(() => db.supermarkets.orderBy('name').toArray(), []) ?? [];
  const familyMembers = useLiveQuery(() => db.familyMembers.toArray(), []) ?? [];
  const products = useLiveQuery(() => db.products.filter(p => !p.mergedIntoId).toArray(), []) ?? [];
  const batches = useLiveQuery(() => db.stockBatches.toArray(), []) ?? [];
  const movements = useLiveQuery(() => db.stockMovements.toArray(), []) ?? [];
  const lists = useLiveQuery(() => db.shoppingLists.toArray(), []) ?? [];
  const listItems = useLiveQuery(() => db.shoppingListItems.toArray(), []) ?? [];
  const purchases = useLiveQuery(() => db.purchases.toArray(), []) ?? [];
  const purchaseItems = useLiveQuery(() => db.purchaseItems.toArray(), []) ?? [];
  const priceRecords = useLiveQuery(() => db.priceRecords.toArray(), []) ?? [];
  const receipts = useLiveQuery(() => db.receipts.toArray(), []) ?? [];
  const aliases = useLiveQuery(() => db.receiptAliases.toArray(), []) ?? [];
  const monthlyBudgets = useLiveQuery(() => db.monthlyBudgets.toArray(), []) ?? [];
  const house = useHousehold(ready, isOnline);
  const [initialFilter, setInitialFilter] = useState<'low' | 'empty' | 'expiring'>();
  const [smartList, setSmartList] = useState(false);
  const [quickAudit, setQuickAudit] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [settings.theme]);

  const activeListId = settings.activeListId || lists[0]?.id || 'list_principal';
  const activeListItems = listItems.filter((i) => i.listId === activeListId);
  const selectedProduct = selectedProductId ? products.find((p) => p.id === selectedProductId) ?? null : null;

  const navigateTab = (next: NavTab) => {
    setInitialFilter(undefined);
    setSmartList(false);
    setQuickAudit(false);
    if (next !== 'compare') setCompareProduct(null);
    if (next !== 'history') setHistoryProductId(null);
    setSecondary(null);
    setSelectedProductId(null);
    setTab(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openProductDetail = (p: Product) => {
    setSelectedProductId(p.id);
    setSecondary('product_detail');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openCompareFor = (p: Product) => {
    setCompareProduct(p);
    navigateTab('compare');
  };

  if (!ready) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="flex flex-col items-center gap-3">
          <div className="h-12 w-12 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-sm">
            <ShoppingBasket className="w-6 h-6" />
          </div>
          <p className="text-sm font-medium text-slate-600 dark:text-slate-400">Abrindo Compra Certa...</p>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: NavTab; label: string; icon: typeof Home; center?: boolean }> = [
    { id: 'home', label: 'Início', icon: Home },
    { id: 'list', label: 'Lista', icon: ClipboardList },
    { id: 'compare', label: 'Comparar', icon: Scale, center: true },
    { id: 'pantry', label: 'Despensa', icon: Package },
    { id: 'history', label: 'Histórico', icon: History },
  ];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar Rail */}
      <aside className="hidden lg:flex lg:w-60 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 z-30">
        <div className="h-16 px-5 flex items-center gap-2.5 border-b border-slate-100 dark:border-slate-800">
          <div className="h-9 w-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
            <ShoppingBasket className="w-5 h-5" />
          </div>
          <span className="text-base font-bold tracking-tight whitespace-nowrap">Compra Certa</span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const active = !secondary && tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTab(item.id)}
                className={`w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <item.icon className="w-5 h-5 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
          <div className="px-3 py-1.5 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            {isOnline ? <Wifi className="w-3.5 h-3.5 text-emerald-600" /> : <WifiOff className="w-3.5 h-3.5 text-amber-500" />}
            <span>{isOnline ? 'Online · Local salvo' : 'Offline · Modo mercado'}</span>
          </div>
          <button
            type="button"
            onClick={() => setSecondary('settings')}
            className={`w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors cursor-pointer ${
              secondary === 'settings'
                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Settings className="w-5 h-5 shrink-0" />
            <span>Configurações</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 lg:pl-60 flex flex-col min-h-screen">
        {/* Compact Top Bar */}
        <header className="sticky top-0 z-30 min-h-14 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200/70 dark:border-slate-800 px-3 lg:px-8 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => navigateTab('home')}
            className="flex items-center gap-2 lg:hidden cursor-pointer"
          >
            <div className="h-8 w-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <ShoppingBasket className="w-4 h-4" />
            </div>
            <span className="text-base font-bold tracking-tight leading-tight">Compra Certa</span>
          </button>

          <div className="hidden lg:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>
              {isOnline ? 'Online' : 'Offline'} · {products.length} produtos na despensa
              {' · ' + house.status}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {house.state && (
              <button type="button" onClick={() => setSecondary('settings')}
                className={`text-xs font-semibold px-2 py-2 rounded-xl ${house.issue || house.conflict || !isOnline ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-900'}`}>
                <span className="inline-block max-w-[28vw] leading-tight">{house.status}</span>
              </button>
            )}
            {!isOnline && !house.state && (
              <span className="lg:hidden inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400">
                <WifiOff className="w-3.5 h-3.5" /> Offline
              </span>
            )}
            <button
              type="button"
              onClick={() => setSecondary('settings')}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label="Abrir configurações"
            >
              <Settings className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Scrollable Content */}
        <main className="flex-1 w-full max-w-6xl mx-auto px-4 lg:px-8 pt-5 pb-24 lg:pb-10">
          <BrandContext.Provider value={{ products, familyMembers, purchases, purchaseItems, priceRecords }}>
          {!secondary && tab === 'history' && <BrandHistory />}
          {secondary === 'settings' ? (
            <SettingsScreen
              settings={settings}
              categories={categories}
              locations={locations}
              supermarkets={supermarkets}
              familyMembers={familyMembers}
              house={house}
              onBack={() => setSecondary(null)}
              onToast={showToast}
            />
          ) : secondary === 'audit' ? (
            <PantryAuditScreen
              activeListItems={activeListItems}
              quickAudit={quickAudit}
              products={products}
              categories={categories}
              locations={locations}
              batches={batches}
              movements={movements}
              settings={settings}
              onBack={() => setSecondary(null)}
              onToast={showToast}
            />
          ) : secondary === 'receipt' ? (
            <ReceiptScreen
              products={products}
              supermarkets={supermarkets}
              locations={locations}
              receipts={receipts}
              aliases={aliases}
              onBack={() => setSecondary(null)}
              onToast={showToast}
            />
          ) : secondary === 'supermarket' ? (
            <ShoppingModeScreen
              key={activeListId}
              batches={batches}
              movements={movements}
              familyMembers={familyMembers}
              listId={activeListId}
              items={listItems}
              products={products}
              categories={categories}
              supermarkets={supermarkets}
              priceRecords={priceRecords}
              purchases={purchases}
              monthlyBudgets={monthlyBudgets}
              settings={settings}
              onBack={() => setSecondary(null)}
              onCompareProduct={openCompareFor}
              onFinished={() => navigateTab('history')}
              onToast={showToast}
            />
          ) : secondary === 'product_detail' && selectedProduct ? (
            <ProductDetailView
              product={selectedProduct}
              categories={categories}
              locations={locations}
              supermarkets={supermarkets}
              batches={batches}
              movements={movements}
              priceRecords={priceRecords}
              settings={settings}
              onBack={() => setSecondary(null)}
              onEdit={(p) => {
                setEditingProduct(p);
                setProductModalOpen(true);
              }}
              onCompare={openCompareFor}
              onToast={showToast}
            />
          ) : tab === 'home' ? (
            <HomeScreen
              shopping={lists.some(l => l.id === activeListId && l.status === 'shopping')}
              onFilter={(filter) => { navigateTab('pantry'); setInitialFilter(filter); }}
              onQuickAudit={() => {setQuickAudit(true); setSecondary('audit');}}
              settings={settings}
              products={products}
              categories={categories}
              batches={batches}
              movements={movements}
              purchases={purchases}
              priceRecords={priceRecords}
              activeListItems={activeListItems}
              monthlyBudgets={monthlyBudgets}
              onNavigateTab={(t) => navigateTab(t)}
              onOpenQuickAction={(act) => {
                if (act === 'smart_list') { navigateTab('list'); setSmartList(true); }
                else if (act === 'shopping_mode') setSecondary('supermarket');
                else if (act === 'compare') navigateTab('compare');
                else if (act === 'receipt') setSecondary('receipt');
                else if (act === 'audit') { setQuickAudit(false); setSecondary('audit'); }
                else if (act === 'new_product') {
                  setEditingProduct(null);
                  setPrefillBarcode(undefined);
                  setProductModalOpen(true);
                }
              }}
              onSelectProduct={openProductDetail}
              onLoadDemo={async () => {
                await loadDemoData();
                showToast('Dados de exemplo carregados! Você pode removê-los em Configurações.');
              }}
            />
          ) : tab === 'list' ? (
            <ShoppingListScreen
              openSmartOnMount={smartList}
              lists={lists}
              activeListId={activeListId}
              items={listItems}
              products={products}
              categories={categories}
              familyMembers={familyMembers}
              batches={batches}
              movements={movements}
              settings={settings}
              onStartShoppingMode={() => setSecondary('supermarket')}
              onSelectList={async (id) => {
                await db.settings.update('main', { activeListId: id });
              }}
              onToast={showToast}
            />
          ) : tab === 'compare' ? (
            <ComparatorScreen
              linkedProduct={compareProduct}
              activeListId={activeListId}
              onClearLinkedProduct={() => setCompareProduct(null)}
              onOpenProductHistory={(p) => {
                setHistoryProductId(p.id);
                navigateTab('history');
              }}
              onToast={showToast}
            />
          ) : tab === 'pantry' ? (
            <PantryScreen
              initialFilter={initialFilter}
              products={products}
              categories={categories}
              locations={locations}
              batches={batches}
              movements={movements}
              activeListItems={activeListItems}
              settings={settings}
              onSelectProduct={openProductDetail}
              onAddProduct={() => {
                setEditingProduct(null);
                setPrefillBarcode(undefined);
                setProductModalOpen(true);
              }}
              onOpenAudit={() => setSecondary('audit')}
              onScanNotFound={(code) => {
                setEditingProduct(null);
                setPrefillBarcode(code);
                setProductModalOpen(true);
                showToast(`Código ${code} não encontrado. Cadastre este produto!`, 'info');
              }}
              onToast={showToast}
            />
          ) : (
            <HistoryFinanceScreen
              products={products}
              categories={categories}
              supermarkets={supermarkets}
              batches={batches}
              movements={movements}
              purchases={purchases}
              purchaseItems={purchaseItems}
              priceRecords={priceRecords}
              activeListItems={activeListItems}
              monthlyBudgets={monthlyBudgets}
              settings={settings}
              initialProductId={historyProductId}
              onOpenReceipt={() => setSecondary('receipt')}
            />
          )}
          </BrandContext.Provider>
        </main>
      </div>

      {/* Fixed Bottom Navigation (Mobile / Tablet) — 5 items with highlighted center Comparar */}
      {secondary !== 'supermarket' && (
        <nav
          aria-label="Navegação principal"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200/80 dark:border-slate-800 pb-safe"
        >
          <div className="grid grid-cols-5 items-end h-16 max-w-lg mx-auto px-1">
            {navItems.map((item) => {
              const active = !secondary && tab === item.id;
              if (item.center) {
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTab(item.id)}
                    className="flex flex-col items-center justify-center -mt-4 cursor-pointer"
                    aria-label={item.label}
                  >
                    <div
                      className={`h-12 w-12 rounded-2xl flex items-center justify-center shadow-md transition-transform active:scale-95 ${
                        active
                          ? 'bg-emerald-700 text-white ring-4 ring-emerald-500/20'
                          : 'bg-emerald-600 text-white'
                      }`}
                    >
                      <item.icon className="w-6 h-6" />
                    </div>
                    <span
                      className={`text-[10px] font-semibold mt-0.5 ${
                        active ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {item.label}
                    </span>
                  </button>
                );
              }
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTab(item.id)}
                  className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                    active ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <item.icon className="w-5 h-5" />
                  <span className="text-[10px] font-medium leading-none">{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}

      <ProductFormModal
        open={productModalOpen}
        onClose={() => {
          setProductModalOpen(false);
          setEditingProduct(null);
          setPrefillBarcode(undefined);
        }}
        editingProduct={editingProduct}
        categories={categories}
        locations={locations}
        supermarkets={supermarkets}
        prefillBarcode={prefillBarcode}
        onToast={showToast}
      />

      <ToastBanner toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}
