import { evaluateAlertStatus } from './AlertEvaluator';
import { getStocks, addStocks, updateStock, removeStock, fetchQuotes, StockConfig, QuoteData } from './ApiClient';
import { changeBand, changeDir, clampNote, dayRangeMarker, isAnomaly, turnoverBand } from './boardMetrics';

// ── State ────────────────────────────────────────────────────────────────────
let allStocks: StockConfig[] = [];

// Cache keyed by stock.ticker (exact match). Stores quote + previous price for S2 momentum.
type CachedQuote = QuoteData & { prevPrice?: number };
let quoteCache = new Map<string, CachedQuote>();

let currentPage = 1;
let gridRows    = parseInt(localStorage.getItem('twstock-rows') ?? '5', 10) as 4 | 5 | 6;

function cardsPerPage() { return 6 * gridRows; }

// Restore persisted sensitivity; default 0.05%
const _savedSens = parseFloat(localStorage.getItem('twstock-sensitivity') ?? '0.05');
let nearingBandFraction = _savedSens / 100;

const VOLUME_THRESHOLD    = 5.0;  // S1: 5% turnover rate = notable volume
const MOMENTUM_MIN_PCT    = 0.05; // S2: show velocity indicator when ≥ 0.05% move per refresh
const REFRESH_OPEN_MS     = 15_000;   // poll interval during market hours
const REFRESH_CLOSED_MS   = 300_000;  // poll interval when market is closed
const FLASH_DURATION_MS   = 1_500;    // search not-found flash duration
const HIGHLIGHT_MS        = 1_600;    // card highlight after search jump

type SortMode = 'none' | 'change-desc' | 'change-asc' | 'volume-desc';
const SORT_MODES: SortMode[] = ['none', 'change-desc', 'change-asc', 'volume-desc'];
function loadSortMode(): SortMode {
  const saved = localStorage.getItem('twstock-sort');
  return SORT_MODES.includes(saved as SortMode) ? saved as SortMode : 'none';
}
let sortMode: SortMode = loadSortMode();
let anomalyOnly = localStorage.getItem('twstock-anomaly') === '1';
let refreshTimer: number;

// ── Custom order (drag-and-drop) ──────────────────────────────────────────────
let dragSrcTicker: string | null = null;
let _cachedOrder: string[] | null = null;

function loadCustomOrder(): string[] {
  if (_cachedOrder !== null) return _cachedOrder;
  try { _cachedOrder = JSON.parse(localStorage.getItem('twstock-order') ?? '[]'); }
  catch { _cachedOrder = []; }
  return _cachedOrder!;
}
function saveCustomOrder(tickers: string[]) {
  _cachedOrder = tickers;
  localStorage.setItem('twstock-order', JSON.stringify(tickers));
}
function loadPins(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem('twstock-pins') ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
}
function savePins(tickers: string[]) {
  localStorage.setItem('twstock-pins', JSON.stringify(tickers));
}
function togglePin(ticker: string) {
  const pins = loadPins();
  const idx = pins.indexOf(ticker);
  if (idx === -1) pins.push(ticker);
  else pins.splice(idx, 1);
  savePins(pins);
}

function applyCustomOrder(stocks: StockConfig[]): StockConfig[] {
  const saved = loadCustomOrder();
  if (saved.length === 0) return stocks;
  const map      = new Map(stocks.map(s => [s.ticker, s]));
  const savedSet = new Set(saved);                                   // O(1) lookup
  const ordered  = saved.filter(t => map.has(t)).map(t => map.get(t)!);
  const rest     = stocks.filter(s => !savedSet.has(s.ticker));     // was O(n²)
  return [...ordered, ...rest];
}

// ── Market Status ─────────────────────────────────────────────────────────────
function getMarketStatus(): 'open' | 'closed' {
  const now   = new Date();
  const utc   = now.getTime() + now.getTimezoneOffset() * 60000;
  const taipei = new Date(utc + 8 * 3600000);
  const day   = taipei.getDay();
  const mins  = taipei.getHours() * 60 + taipei.getMinutes();
  if (day === 0 || day === 6) return 'closed';
  return mins >= 9 * 60 && mins < 13 * 60 + 30 ? 'open' : 'closed';
}

let _lastKnownMarketStatus: 'open' | 'closed' | null = null;

function updateMarketStatus() {
  const status = getMarketStatus();
  const dot    = document.getElementById('market-dot')!;
  const label  = document.getElementById('market-label')!;
  dot.className  = `market-dot ${status}`;
  label.textContent = status === 'open' ? '盤中' : '休市';

  // Only reset the refresh timer when the market status actually changes,
  // to avoid restarting the interval every 10s even if nothing changed.
  if (status !== _lastKnownMarketStatus) {
    _lastKnownMarketStatus = status;
    clearInterval(refreshTimer);
    const interval = status === 'open' ? REFRESH_OPEN_MS : REFRESH_CLOSED_MS;
    refreshTimer   = window.setInterval(doRefresh, interval);
  }
}

// ── Sorting ───────────────────────────────────────────────────────────────────
function compareQuotes(a: StockConfig, b: StockConfig): number {
  const qa = quoteCache.get(a.ticker);
  const qb = quoteCache.get(b.ticker);
  const va = qa ? (sortMode === 'volume-desc' ? (qa.volumeRatio ?? 0) : qa.changePercent) : -999;
  const vb = qb ? (sortMode === 'volume-desc' ? (qb.volumeRatio ?? 0) : qb.changePercent) : -999;
  return sortMode === 'change-asc' ? va - vb : vb - va;
}

function getSortedStocks(): StockConfig[] {
  const known = new Set(allStocks.map(s => s.ticker));
  const pinSet = new Set(loadPins().filter(t => known.has(t)));
  const pinned = loadPins().filter(t => pinSet.has(t)).map(t => allStocks.find(s => s.ticker === t)!);
  const rest = allStocks.filter(s => !pinSet.has(s.ticker));
  const orderedRest = sortMode === 'none' ? applyCustomOrder(rest) : [...rest].sort(compareQuotes);
  return [...pinned, ...orderedRest];
}

function stockIsAnomaly(stock: StockConfig): boolean {
  const q = quoteCache.get(stock.ticker);
  if (!q) return false;
  const status = evaluateAlertStatus(
    q.price, stock.buyTarget, stock.sellTarget, nearingBandFraction,
    q.volumeRatio, VOLUME_THRESHOLD,
  );
  return isAnomaly(q.changePercent, q.volumeRatio, status);
}

function getVisibleStocks(): StockConfig[] {
  const sorted = getSortedStocks();
  if (!anomalyOnly) return sorted;
  const pinSet = new Set(loadPins());
  return sorted.filter(s => pinSet.has(s.ticker) || stockIsAnomaly(s));
}

function syncSortButtons() {
  SORT_MODES.forEach(m => document.getElementById(`sort-${m}`)?.classList.remove('active'));
  document.getElementById(`sort-${sortMode}`)?.classList.add('active');
  document.getElementById('anomaly-btn')?.classList.toggle('active', anomalyOnly);
}

function updateStockCount() {
  const el = document.getElementById('stock-count');
  if (!el) return;
  const total = allStocks.length;
  if (!anomalyOnly) {
    el.textContent = `共 ${total} 檔`;
    return;
  }
  const known = new Set(allStocks.map(s => s.ticker));
  const pinCount = loadPins().filter(t => known.has(t)).length;
  const anomalyHits = allStocks.filter(stockIsAnomaly).length;
  el.textContent = `異動 ${anomalyHits} · 釘選 ${pinCount} · 共 ${total}`;
}

function setSortMode(mode: SortMode) {
  sortMode = mode;
  localStorage.setItem('twstock-sort', mode);
  syncSortButtons();
  renderGrid();
}

// ── Toast notifications ───────────────────────────────────────────────────────
function showToast(msg: string, type: 'info' | 'error' = 'info') {
  const container = document.getElementById('toast-container')!;
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = msg;
  container.appendChild(el);
  // Trigger transition on next frame
  requestAnimationFrame(() => el.classList.add('toast-visible'));
  setTimeout(() => {
    el.classList.remove('toast-visible');
    el.addEventListener('transitionend', () => el.remove(), { once: true });
  }, 3500);
}

// ── Grid & Cards ──────────────────────────────────────────────────────────────
function renderGrid() {
  const grid = document.getElementById('grid-container')!;
  grid.className = `grid rows-${gridRows}`;
  grid.innerHTML = '';
  const visible    = getVisibleStocks();
  const totalPages = Math.max(1, Math.ceil(visible.length / cardsPerPage()));
  if (currentPage > totalPages) currentPage = totalPages;

  (document.getElementById('current-page') as HTMLElement).textContent = String(currentPage);
  (document.getElementById('total-pages')  as HTMLElement).textContent = String(totalPages);
  updateStockCount();

  const pageSlice = visible.slice((currentPage - 1) * cardsPerPage(), currentPage * cardsPerPage());
  if (pageSlice.length === 0 && anomalyOnly) {
    const empty = document.createElement('div');
    empty.className = 'grid-empty';
    empty.textContent = '目前沒有達標的異動。釘選的股票會留在畫面上。';
    grid.appendChild(empty);
    return;
  }
  pageSlice.forEach(stock => grid.appendChild(buildCard(stock)));
}

function setGridRows(rows: 4 | 5 | 6) {
  gridRows = rows;
  localStorage.setItem('twstock-rows', String(rows));
  const grid = document.getElementById('grid-container')!;
  grid.className = `grid rows-${rows}`;
  document.querySelectorAll('.rows-btn').forEach(b => b.classList.remove('active'));
  document.getElementById(`rows-${rows}`)?.classList.add('active');
  currentPage = 1;
  renderGrid();
}

function buildCard(stock: StockConfig): HTMLElement {
  const card      = document.createElement('div');
  card.className  = 'card';
  card.id         = `card-${stock.ticker}`;
  card.setAttribute('draggable', 'true');
  const tickerShort = stock.ticker.replace(/\.(TW|TWO)$/i, '');

  const pinned = loadPins().includes(stock.ticker);
  if (pinned) card.classList.add('is-pinned');
  card.innerHTML = `
    <div class="card-header">
      <span class="symbol"></span>
      <span class="card-actions">
        <button class="pin-btn${pinned ? ' active' : ''}" type="button" title="釘選，固定在最前面">釘</button>
        <button class="remove-btn" type="button" title="移除">✕</button>
      </span>
    </div>
    <div class="name" title="">讀取中...</div>
    <input class="note-input" type="text" maxlength="80" placeholder="備註" autocomplete="off" value="">
    <div class="price-row">
      <span class="price">--</span>
      <span class="change flat">--</span>
    </div>
    <div class="day-range is-empty" title="">
      <div class="day-range-track"><div class="day-range-mark"></div></div>
    </div>
    <div class="turnover is-empty">週轉 —</div>
    <div class="volume">--</div>
    <div class="targets">
      <label>買<input type="number" class="buy-input"  placeholder="--" step="0.5"></label>
      <label>賣<input type="number" class="sell-input" placeholder="--" step="0.5"></label>
    </div>`;
  (card.querySelector('.symbol') as HTMLElement).textContent = tickerShort;
  const noteInput = card.querySelector('.note-input') as HTMLInputElement;
  noteInput.value = stock.note ?? '';
  const saveNote = () => {
    const next = clampNote(noteInput.value);
    if ((stock.note ?? null) === next) {
      noteInput.value = next ?? '';
      return;
    }
    updateStock(stock.ticker, { note: next })
      .then(() => { stock.note = next; noteInput.value = next ?? ''; })
      .catch(() => showToast(`備註儲存失敗 ${tickerShort}`, 'error'));
  };
  noteInput.addEventListener('change', saveNote);
  noteInput.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter') { e.preventDefault(); noteInput.blur(); }
  });
  card.querySelector('.pin-btn')!.addEventListener('click', (e) => {
    e.stopPropagation();
    togglePin(stock.ticker);
    renderGrid();
  });
  const buyInput  = card.querySelector('.buy-input')  as HTMLInputElement;
  const sellInput = card.querySelector('.sell-input') as HTMLInputElement;
  if (stock.buyTarget  != null) buyInput.value  = String(stock.buyTarget);
  if (stock.sellTarget != null) sellInput.value = String(stock.sellTarget);

  buyInput.addEventListener('change', (e: Event) => {
    const v = parseFloat((e.target as HTMLInputElement).value);
    const next = isNaN(v) ? null : v;
    updateStock(stock.ticker, { buyTarget: next }).catch(() => showToast(`買價儲存失敗 ${tickerShort}`, 'error'));
    stock.buyTarget = next;
  });
  sellInput.addEventListener('change', (e: Event) => {
    const v = parseFloat((e.target as HTMLInputElement).value);
    const next = isNaN(v) ? null : v;
    updateStock(stock.ticker, { sellTarget: next }).catch(() => showToast(`賣價儲存失敗 ${tickerShort}`, 'error'));
    stock.sellTarget = next;
  });
  card.querySelector('.remove-btn')!.addEventListener('click', async () => {
    if (!confirm(`確認移除 ${tickerShort}？目標價設定將一併刪除。`)) return;
    await removeStock(stock.ticker);
    allStocks = allStocks.filter(s => s.ticker !== stock.ticker);
    quoteCache.delete(stock.ticker);
    savePins(loadPins().filter(t => t !== stock.ticker));
    renderGrid();
    showToast(`已移除 ${tickerShort}`);
  });

  // Drag-and-drop reorder
  card.addEventListener('dragstart', (e) => {
    dragSrcTicker = stock.ticker;
    card.classList.add('dragging');
    e.dataTransfer!.effectAllowed = 'move';
  });
  card.addEventListener('dragend', () => {
    card.classList.remove('dragging');
    dragSrcTicker = null;
    document.querySelectorAll('.card').forEach(c => c.classList.remove('drag-over'));
  });
  card.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.dataTransfer!.dropEffect = 'move';
    if (dragSrcTicker && dragSrcTicker !== stock.ticker) card.classList.add('drag-over');
  });
  card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
  card.addEventListener('drop', (e) => {
    e.preventDefault();
    card.classList.remove('drag-over');
    if (!dragSrcTicker || dragSrcTicker === stock.ticker) return;
    // Reorder within the full allStocks list
    const ordered = applyCustomOrder([...allStocks]);
    const srcIdx  = ordered.findIndex(s => s.ticker === dragSrcTicker);
    const dstIdx  = ordered.findIndex(s => s.ticker === stock.ticker);
    if (srcIdx === -1 || dstIdx === -1) return;
    const srcPinned = loadPins().includes(dragSrcTicker);
    const dstPinned = loadPins().includes(stock.ticker);
    if (srcPinned !== dstPinned) return;
    if (srcPinned && dstPinned) {
      const pins = loadPins();
      const pSrc = pins.indexOf(dragSrcTicker);
      const pDst = pins.indexOf(stock.ticker);
      if (pSrc === -1 || pDst === -1) return;
      pins.splice(pDst, 0, pins.splice(pSrc, 1)[0]);
      savePins(pins);
      renderGrid();
      return;
    }
    ordered.splice(dstIdx, 0, ordered.splice(srcIdx, 1)[0]);
    // Sync allStocks to the new order
    const newOrder = ordered.map(s => s.ticker);
    allStocks = newOrder.map(t => allStocks.find(s => s.ticker === t)!);
    saveCustomOrder(newOrder);
    if (sortMode !== 'none') {
      sortMode = 'none';
      localStorage.setItem('twstock-sort', 'none');
      syncSortButtons();
    }
    renderGrid();
  });

  const q = quoteCache.get(stock.ticker);
  if (q) applyQuoteToCard(card, stock, q);
  return card;
}

function applyQuoteToCard(card: HTMLElement, stock: StockConfig, q: CachedQuote) {
  const status = evaluateAlertStatus(
    q.price, stock.buyTarget, stock.sellTarget, nearingBandFraction,
    q.volumeRatio, VOLUME_THRESHOLD,
  );
  const highlighted = card.classList.contains('card-highlight');
  const dragging = card.classList.contains('dragging');
  const pinned = loadPins().includes(stock.ticker);
  card.className = 'card'
    + (pinned ? ' is-pinned' : '')
    + (status !== 'normal' ? ` status-${status}` : '')
    + (highlighted ? ' card-highlight' : '')
    + (dragging ? ' dragging' : '');
  card.querySelector('.pin-btn')?.classList.toggle('active', pinned);

  (card.querySelector('.name')  as HTMLElement).textContent = q.name;
  (card.querySelector('.name')  as HTMLElement).title       = q.name;
  (card.querySelector('.price') as HTMLElement).textContent = q.price.toLocaleString();

  const changeEl  = card.querySelector('.change') as HTMLElement;
  const sign      = q.changePercent > 0 ? '+' : '';
  const dir = changeDir(q.changePercent);
  changeEl.className = dir === 'flat' ? 'change flat' : `change ${dir} band-${changeBand(q.changePercent)}`;
  changeEl.textContent = `${sign}${q.changePercent.toFixed(2)}%`;
  if (q.prevPrice != null && q.prevPrice > 0) {
    const vel = ((q.price - q.prevPrice) / q.prevPrice) * 100;
    if (Math.abs(vel) >= MOMENTUM_MIN_PCT) {
      const momentum = document.createElement('span');
      momentum.className = `momentum ${vel > 0 ? 'up' : 'down'}`;
      momentum.textContent = vel > 0 ? ` ▲${vel.toFixed(2)}%` : ` ▼${Math.abs(vel).toFixed(2)}%`;
      changeEl.appendChild(momentum);
    }
  }

  const turnoverEl = card.querySelector('.turnover') as HTMLElement;
  const tBand = turnoverBand(q.volumeRatio);
  if (tBand == null) {
    turnoverEl.textContent = '週轉 —';
    turnoverEl.className = 'turnover is-empty';
  } else {
    turnoverEl.textContent = `週轉 ${q.volumeRatio!.toFixed(2)}%`;
    turnoverEl.className = `turnover band-${tBand}`;
  }

  const rangeEl = card.querySelector('.day-range') as HTMLElement;
  const markEl = rangeEl.querySelector('.day-range-mark') as HTMLElement;
  const marker = dayRangeMarker(q.price, q.dayLow, q.dayHigh);
  if (marker == null) {
    rangeEl.classList.add('is-empty');
    rangeEl.removeAttribute('title');
  } else {
    rangeEl.classList.remove('is-empty');
    markEl.style.left = `${marker * 100}%`;
    rangeEl.title = `低 ${q.dayLow}　現 ${q.price}　高 ${q.dayHigh}`;
  }

  const volumeEl = card.querySelector('.volume') as HTMLElement;
  volumeEl.textContent = `${q.volume.toLocaleString()}張`;
  volumeEl.title = q.totalSharesK != null ? `發行 ${q.totalSharesK.toLocaleString()} 張` : '';
}

// ── Fetch prices ──────────────────────────────────────────────────────────────
async function doRefresh() {
  const per   = cardsPerPage();
  const start = (currentPage - 1) * per;
  // Anomaly membership depends on quotes for the whole book, so load every ticker.
  // The normal view keeps the previous page-only fetch.
  const scope = anomalyOnly ? getSortedStocks() : getVisibleStocks().slice(start, start + per);
  if (scope.length === 0) return;

  const refreshBtn = document.getElementById('refresh-btn');
  refreshBtn?.classList.add('loading');

  try {
    const before = getVisibleStocks().slice(start, start + per).map(s => s.ticker).join(',');
    const symbols = scope.map(s => s.ticker);
    for (let i = 0; i < symbols.length; i += 50) {
      const quotes = await fetchQuotes(symbols.slice(i, i + 50));
      quotes.forEach((q: QuoteData) => {
        const prev = quoteCache.get(q.symbol);
        quoteCache.set(q.symbol, { ...q, prevPrice: prev?.price });
      });
    }
    const pageStocks = getVisibleStocks().slice(start, start + per);
    const after = pageStocks.map(s => s.ticker).join(',');
    if (after !== before) {
      renderGrid();
    } else {
      pageStocks.forEach(stock => {
        const card = document.getElementById(`card-${stock.ticker}`);
        const q    = quoteCache.get(stock.ticker);
        if (card && q) applyQuoteToCard(card, stock, q);
      });
      updateStockCount();
    }

    // Update last-refreshed timestamp
    const now = new Date();
    const hh  = String(now.getHours()).padStart(2, '0');
    const mm  = String(now.getMinutes()).padStart(2, '0');
    const ss  = String(now.getSeconds()).padStart(2, '0');
    const el  = document.getElementById('last-updated');
    if (el) el.textContent = `更新 ${hh}:${mm}:${ss}`;

    // Clear any prior error banner
    const banner = document.getElementById('error-banner');
    if (banner) banner.style.display = 'none';
  } catch (e) {
    console.error('Failed to fetch prices', e);
    const banner = document.getElementById('error-banner');
    if (banner) banner.style.display = 'flex';
  } finally {
    refreshBtn?.classList.remove('loading');
  }
}

// ── Search ────────────────────────────────────────────────────────────────────
function searchStock() {
  const input = document.getElementById('search-input') as HTMLInputElement;
  const raw   = input.value.trim().toUpperCase();
  if (!raw) return;

  const normalize = (t: string) => t.replace(/\.(TW|TWO)$/i, '');
  const query  = normalize(raw);
  const matchIndex = (list: StockConfig[]) => list.findIndex(s => normalize(s.ticker) === query);
  let list = getVisibleStocks();
  let idx  = matchIndex(list);
  let expanded = false;

  if (idx === -1) {
    const allIdx = matchIndex(getSortedStocks());
    if (allIdx === -1) {
      input.classList.add('not-found');
      setTimeout(() => input.classList.remove('not-found'), FLASH_DURATION_MS);
      return;
    }
    if (anomalyOnly) {
      anomalyOnly = false;
      expanded = true;
      localStorage.setItem('twstock-anomaly', '0');
      syncSortButtons();
      showToast('已顯示全部，以便定位該股票');
    }
    list = getSortedStocks();
    idx = allIdx;
  }

  const targetPage = Math.ceil((idx + 1) / cardsPerPage());
  if (currentPage !== targetPage || expanded) {
    currentPage = targetPage;
    renderGrid();
    doRefresh();
  }

  const card = document.getElementById(`card-${list[idx].ticker}`);
  if (card) {
    card.classList.remove('card-highlight');
    void (card as HTMLElement).offsetWidth; // restart animation
    card.classList.add('card-highlight');
    setTimeout(() => card.classList.remove('card-highlight'), HIGHLIGHT_MS);
  }
}

// ── Batch import modal ────────────────────────────────────────────────────────
function openBatchModal()  { (document.getElementById('batch-modal') as HTMLElement).style.display = 'flex'; (document.getElementById('batch-input') as HTMLTextAreaElement).value = ''; }
function closeBatchModal() { (document.getElementById('batch-modal') as HTMLElement).style.display = 'none'; }

async function submitBatch() {
  const raw     = (document.getElementById('batch-input') as HTMLTextAreaElement).value;
  const tickers = raw.split(/[\s,，\n]+/).map(t => t.trim().toUpperCase()).filter(Boolean);
  if (tickers.length === 0) return closeBatchModal();
  const prevCount = allStocks.length;
  await addStocks(tickers);
  allStocks = await getStocks();
  const added = allStocks.length - prevCount;
  const dup   = tickers.length - added;
  closeBatchModal();
  renderGrid();
  doRefresh();
  const msg = added > 0
    ? `已新增 ${added} 檔${dup > 0 ? `，${dup} 檔已存在略過` : ''}`
    : `${dup} 檔已存在，無新增`;
  showToast(msg);
}

// ── Events ────────────────────────────────────────────────────────────────────
async function setupEvents() {
  const addBtn      = document.getElementById('add-btn')!;
  const tickerInput = document.getElementById('ticker-input') as HTMLInputElement;
  const doAdd = async () => {
    const raw = tickerInput.value.trim().toUpperCase();
    if (!raw) return;
    await addStocks([raw]);
    allStocks = await getStocks();
    tickerInput.value = '';
    renderGrid();
    doRefresh();
    showToast(`已新增 ${raw.replace(/\.(TW|TWO)$/i, '')}`);
  };
  addBtn.addEventListener('click', doAdd);
  tickerInput.addEventListener('keydown', (e: KeyboardEvent) => { if (e.key === 'Enter') doAdd(); });

  document.getElementById('batch-btn')!.addEventListener('click', openBatchModal);
  document.getElementById('batch-cancel')!.addEventListener('click', closeBatchModal);
  document.getElementById('batch-submit')!.addEventListener('click', submitBatch);
  document.getElementById('refresh-btn')!.addEventListener('click', doRefresh);

  const slider = document.getElementById('sensitivity-slider') as HTMLInputElement;
  // Restore persisted value into the slider UI on startup
  slider.value = String(_savedSens);
  (document.getElementById('sensitivity-val') as HTMLElement).textContent = `${_savedSens}%`;
  slider.addEventListener('input', (e: any) => {
    const v = parseFloat((e.target as HTMLInputElement).value);
    (document.getElementById('sensitivity-val') as HTMLElement).textContent = `${v}%`;
    nearingBandFraction = v / 100;
    localStorage.setItem('twstock-sensitivity', String(v));
  });

  SORT_MODES.forEach(m => {
    document.getElementById(`sort-${m}`)?.addEventListener('click', () => setSortMode(m));
  });
  syncSortButtons();
  document.getElementById('anomaly-btn')?.addEventListener('click', () => {
    anomalyOnly = !anomalyOnly;
    localStorage.setItem('twstock-anomaly', anomalyOnly ? '1' : '0');
    syncSortButtons();
    currentPage = 1;
    renderGrid();
    doRefresh();
  });

  ([4, 5, 6] as const).forEach(r => {
    document.getElementById(`rows-${r}`)?.addEventListener('click', () => setGridRows(r));
  });
  document.getElementById(`rows-${gridRows}`)?.classList.add('active');

  const searchInput = document.getElementById('search-input') as HTMLInputElement;
  document.getElementById('search-btn')!.addEventListener('click', searchStock);
  searchInput.addEventListener('keydown', (e: KeyboardEvent) => { if (e.key === 'Enter') searchStock(); });

  document.getElementById('first-page')!.addEventListener('click', () => {
    if (currentPage !== 1) { currentPage = 1; renderGrid(); doRefresh(); }
  });
  document.getElementById('prev-page')!.addEventListener('click', () => {
    if (currentPage > 1) { currentPage--; renderGrid(); doRefresh(); }
  });
  document.getElementById('next-page')!.addEventListener('click', () => {
    const totalPages = Math.ceil(getVisibleStocks().length / cardsPerPage());
    if (currentPage < totalPages) { currentPage++; renderGrid(); doRefresh(); }
  });
  document.getElementById('last-page')!.addEventListener('click', () => {
    const totalPages = Math.ceil(getVisibleStocks().length / cardsPerPage());
    if (currentPage !== totalPages) { currentPage = totalPages; renderGrid(); doRefresh(); }
  });
}

// ── Init ──────────────────────────────────────────────────────────────────────
async function init() {
  syncSortButtons();
  allStocks = await getStocks();
  renderGrid();
  updateMarketStatus();
  // Check every 10s so open/close transitions take effect within 10s rather than 60s.
  setInterval(updateMarketStatus, 10_000);
  doRefresh();
  await setupEvents();
}

init();
