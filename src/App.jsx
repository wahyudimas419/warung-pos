// Phase 2: sales persist to Supabase; Buka Kas / Summarize / Tutup Kas work.
// All money is integer Rupiah. Business-day spans midnight; groups by day, not clock.

import React, { useState, useEffect, useCallback, useMemo } from 'react'
import {
  ShoppingBag, LayoutDashboard, Plus, Minus, Trash2, Store, Receipt,
  TrendingUp, Banknote, Package, X, Check, Tag, Settings, Users, Utensils,
  Lock, Pencil, UserPlus, QrCode, Coins, ArrowUp, ArrowDown,
  Minus as MinusIcon, Calculator, CalendarDays, Printer, RotateCcw, Percent,
  Sun, Moon, AlertCircle, Clock,
} from 'lucide-react'
import { fetchWarungs, fetchMenuWithPrices, fetchEmployees } from './lib/queries'
import { fetchOpenDay, bukaKas, summarize, tutupKas } from './lib/cashday'
import { recordSale as dbRecordSale, voidSale as dbVoidSale, fetchBusinessDaySales } from './lib/sales'

// ---- Money helpers (integer Rupiah — no floats) -------------------------
const rp = (n) => 'Rp ' + Math.round(n).toLocaleString('id-ID')
const roundCash = (n) => Math.round(n / 1000) * 1000
const fmtTime = (ts) =>
  new Date(ts).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
const fmtDateLong = (d) =>
  d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const fmtDateShort = (d) =>
  d.toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short' })
const sameDay = (ts, d) => {
  const a = new Date(ts)
  return a.getFullYear() === d.getFullYear() && a.getMonth() === d.getMonth() && a.getDate() === d.getDate()
}
const METHOD_LABEL = { cash: 'Tunai', qris: 'QRIS' }
const CATEGORIES = ['Makanan', 'Minuman', 'Tambahan']
const newId = (p) => p + Math.random().toString(36).slice(2, 8)

// ---- Root ---------------------------------------------------------------
export default function App() {
  const [warungs, setWarungs] = useState([])
  const [warungId, setWarungId] = useState(null)
  const [menu, setMenu] = useState([])
  const [employees, setEmployees] = useState([])

  // Business-day state — openDay is { day, session } | null
  const [openDay, setOpenDay] = useState(undefined) // undefined = still loading
  const [daySales, setDaySales] = useState([])       // all sales for current business day

  const [view, setView] = useState('pos')
  const [adminUnlocked, setAdminUnlocked] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  // Load warungs once on mount
  useEffect(() => {
    fetchWarungs().then(({ data, error }) => {
      if (error) { setLoadError(error.message); setLoading(false); return }
      setWarungs(data)
      if (data.length > 0) setWarungId(data[0].id)
      setLoading(false)
    })
  }, [])

  // Re-load menu, employees, and open-day state whenever warung changes
  useEffect(() => {
    if (!warungId) return
    setMenu([])
    setEmployees([])
    setOpenDay(undefined) // loading
    setDaySales([])

    fetchMenuWithPrices(warungId).then(({ data, error }) => {
      if (!error) setMenu(data)
    })
    fetchEmployees(warungId).then(({ data, error }) => {
      if (!error) setEmployees(data)
    })
    loadDayData(warungId)
  }, [warungId]) // eslint-disable-line

  async function loadDayData(wId) {
    const { data, error } = await fetchOpenDay(wId)
    if (error) { console.error('fetchOpenDay:', error); setOpenDay(null); return }
    setOpenDay(data) // null = no open day; { day, session } = open

    if (data?.day?.id) {
      const { data: sales } = await fetchBusinessDaySales(data.day.id)
      setDaySales(sales || [])
    } else {
      setDaySales([])
    }
  }

  const reloadSales = useCallback(async () => {
    if (!openDay?.day?.id) return
    const { data } = await fetchBusinessDaySales(openDay.day.id)
    setDaySales(data || [])
  }, [openDay?.day?.id]) // eslint-disable-line

  // ---- Handlers passed to child screens --------------------------------

  // Called by POSScreen's BukaKasModal. Opens a new business day.
  const handleBukaKas = async (wId, openingFloat) => {
    const { data, error } = await bukaKas(wId, openingFloat)
    if (error) return { success: false, error }
    setOpenDay(data)
    setDaySales([])
    return { success: true, openDay: data }
  }

  // Called when a sale is completed. Writes to DB, then reloads.
  const handleSale = async (sale) => {
    if (!openDay?.day?.id || !openDay?.session?.id) {
      return { success: false, error: { message: 'Tidak ada hari kerja aktif.' } }
    }
    const { data, error } = await dbRecordSale({
      warungId:       sale.warungId,
      businessDayId:  openDay.day.id,
      cashSessionId:  openDay.session.id,
      orderType:      sale.type,
      method:         sale.method,
      subtotal:       sale.subtotal,
      discount:       sale.discount,
      tax:            sale.tax,
      taxRate:        sale.taxRate,
      rounding:       sale.rounding,
      total:          sale.total,
      cashGiven:      sale.cashGiven,
      items:          sale.items,
    })
    if (error) return { success: false, error }
    await reloadSales()
    return { success: true, saleId: data }
  }

  // Called when staff void a transaction.
  const handleVoid = async (saleId, reason) => {
    const { error } = await dbVoidSale(saleId, reason)
    if (error) { console.error('voidSale:', error); return }
    await reloadSales()
  }

  // Siang → malam handover. Closes siang session, opens malam.
  const handleSummarize = async (sessionId, dayId, wId, countedCash) => {
    const { data: newSession, error } = await summarize(sessionId, dayId, wId, countedCash)
    if (error) return { success: false, error }
    // Update openDay: same business day, new malam session
    setOpenDay((prev) => prev ? { day: prev.day, session: newSession } : null)
    await reloadSales()
    return { success: true }
  }

  // Close the malam session and business day.
  const handleTutupKas = async (sessionId, dayId, countedCash) => {
    const { error } = await tutupKas(sessionId, dayId, countedCash)
    if (error) return { success: false, error }
    setOpenDay(null)
    setDaySales([])
    return { success: true }
  }

  const goAdmin = () => setView(adminUnlocked ? 'admin' : 'adminlock')

  const NAV = [
    ['pos', 'Kasir', ShoppingBag],
    ['dashboard', 'Dashboard', LayoutDashboard],
    ['reconcile', 'Tutup Kas', Calculator],
    ['admin', 'Admin', Settings],
  ]

  if (loading) return (
    <div style={styles.loadWrap}><p style={styles.loadText}>Memuat data…</p></div>
  )
  if (loadError) return (
    <div style={styles.loadWrap}>
      <div style={styles.loadError}>
        <strong>Gagal memuat data dari Supabase</strong>
        <pre style={{ fontSize: 12, marginTop: 8 }}>{loadError}</pre>
      </div>
    </div>
  )

  const currentWarung = warungs.find((w) => w.id === warungId)

  return (
    <div style={styles.app}>
      <style>{globalCSS}</style>

      <header style={styles.topbar}>
        <div style={styles.brand}>
          <div style={styles.logoMark}>W</div>
          <div>
            <div style={styles.brandName}>Warung POS</div>
            <div style={styles.brandSub}>Sistem Kasir &amp; Laporan</div>
          </div>
        </div>

        <div style={styles.warungSwitch}>
          <Store size={16} style={{ opacity: 0.6 }} />
          <select value={warungId || ''} onChange={(e) => setWarungId(Number(e.target.value))} style={styles.select}>
            {warungs.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </div>

        {/* Shift status chip in header */}
        {openDay?.session && (
          <div style={styles.shiftChip}>
            {openDay.session.shift === 'siang' ? <Sun size={13} /> : <Moon size={13} />}
            Shift {openDay.session.shift === 'siang' ? 'Siang' : 'Malam'}
          </div>
        )}

        <nav style={styles.nav}>
          {NAV.map(([key, label, Icon]) => {
            const active = view === key || (key === 'admin' && view === 'adminlock')
            const onClick = key === 'admin' ? goAdmin : () => setView(key)
            return (
              <button key={key} onClick={onClick}
                style={{ ...styles.navBtn, ...(active ? styles.navBtnActive : {}) }}
                className="nav-btn">
                <Icon size={18} /><span className="nav-label">{label}</span>
              </button>
            )
          })}
        </nav>
      </header>

      {view === 'pos' && (
        <POSScreen
          warung={currentWarung}
          menu={menu}
          employees={employees}
          daySales={daySales}
          openDay={openDay}
          onBukaKas={handleBukaKas}
          onSale={handleSale}
          onVoid={handleVoid}
        />
      )}
      {view === 'dashboard' && (
        <Dashboard sales={daySales} warungId={warungId} warungs={warungs} openDay={openDay} />
      )}
      {view === 'reconcile' && (
        <Reconcile
          daySales={daySales}
          warungId={warungId}
          warungs={warungs}
          openDay={openDay}
          onSummarize={handleSummarize}
          onTutupKas={handleTutupKas}
        />
      )}
      {view === 'adminlock' && (
        <AdminLock onUnlock={() => { setAdminUnlocked(true); setView('admin') }} />
      )}
      {view === 'admin' && <AdminPanel warungs={warungs} />}
    </div>
  )
}

// ---- POS / Cashier ------------------------------------------------------
function POSScreen({ warung, menu, employees, daySales, openDay, onBukaKas, onSale, onVoid }) {
  const [cat, setCat] = useState('Makanan')
  const [cart, setCart] = useState([])
  const [type, setType] = useState('dinein')
  const [discount, setDiscount] = useState(0)
  const [paying, setPaying] = useState(false)
  const [showBukaKas, setShowBukaKas] = useState(false)
  const [receipt, setReceipt] = useState(null)
  const [showHistory, setShowHistory] = useState(false)
  const [voidTarget, setVoidTarget] = useState(null)

  const taxAvailable = !!warung?.tax_enabled
  const taxRate = warung?.tax_rate || 0
  const [applyTax, setApplyTax] = useState(false)
  const roundingEnabled = !!warung?.cash_rounding
  const warungId = warung?.id

  React.useEffect(() => { setApplyTax(false) }, [warungId])

  const [cashierId, setCashierId] = useState(employees[0]?.id || null)
  React.useEffect(() => {
    if (!employees.find((e) => e.id === cashierId)) setCashierId(employees[0]?.id || null)
  }, [warungId, employees]) // eslint-disable-line

  const addItem = (m) =>
    setCart((c) => {
      const found = c.find((x) => x.id === m.id)
      if (found) return c.map((x) => x.id === m.id ? { ...x, qty: x.qty + 1 } : x)
      return [...c, { ...m, qty: 1 }]
    })
  const changeQty = (id, d) =>
    setCart((c) => c.map((x) => x.id === id ? { ...x, qty: x.qty + d } : x).filter((x) => x.qty > 0))
  const removeItem = (id) => setCart((c) => c.filter((x) => x.id !== id))

  const subtotal = cart.reduce((s, x) => s + x.price * x.qty, 0)
  const costTotal = cart.reduce((s, x) => s + x.cost * x.qty, 0)
  const afterDiscount = Math.max(0, subtotal - discount)
  const taxOn = taxAvailable && applyTax
  const tax = taxOn ? Math.round(afterDiscount * (taxRate / 100)) : 0
  const exactTotal = afterDiscount + tax
  const itemCount = cart.reduce((s, x) => s + x.qty, 0)

  const handleBayar = () => {
    // If no open business day, intercept and prompt Buka Kas first.
    if (!openDay) {
      setShowBukaKas(true)
    } else {
      setPaying(true)
    }
  }

  const completeSale = async ({ method, cashGiven }) => {
    const roundedTotal = (method === 'cash' && roundingEnabled) ? roundCash(exactTotal) : exactTotal
    const rounding = roundedTotal - exactTotal
    const sale = {
      id: newId('s'), ts: Date.now(), warungId, type, items: cart,
      cashierId, method, discount, subtotal, cost: costTotal,
      tax, taxRate: taxOn ? taxRate : 0, rounding, total: roundedTotal,
      cashGiven: method === 'cash' ? cashGiven : roundedTotal,
    }

    const result = await onSale(sale)
    if (!result.success) {
      alert('Gagal menyimpan transaksi: ' + (result.error?.message || 'Coba lagi.'))
      return
    }

    const cashierName = employees.find((e) => e.id === cashierId)?.name || '—'
    setReceipt({ ...sale, cashierName, warungName: warung?.name || '', cashGiven })
    setCart([]); setDiscount(0); setType('dinein'); setApplyTax(false); setPaying(false)
  }

  const visible = menu.filter((m) => m.category === cat)

  return (
    <div style={styles.posWrap} className="pos-wrap">
      <section style={styles.menuPanel}>
        <div style={styles.catRow}>
          {CATEGORIES.map((c) => (
            <button key={c} onClick={() => setCat(c)}
              style={{ ...styles.catBtn, ...(cat === c ? styles.catBtnActive : {}) }}>{c}</button>
          ))}
        </div>
        <div style={styles.menuGrid} className="menu-grid">
          {visible.length === 0 && <p style={styles.muted}>Belum ada menu di kategori ini.</p>}
          {visible.map((m) => (
            <button key={m.id} onClick={() => addItem(m)} style={styles.menuCard} className="menu-card">
              <div style={styles.menuCardName}>{m.name}</div>
              <div style={styles.menuCardPrice}>{rp(m.price)}</div>
              <div style={styles.menuCardAdd}><Plus size={16} /></div>
            </button>
          ))}
        </div>
      </section>

      <aside style={styles.orderPanel} className="order-panel">
        <div style={styles.orderHead}>
          <Receipt size={18} /><span>Pesanan</span>
          {itemCount > 0 && <span style={styles.orderCount}>{itemCount}</span>}
          <button onClick={() => setShowHistory(true)} style={styles.historyBtn}>
            <RotateCcw size={15} /> Riwayat
          </button>
        </div>

        <div style={styles.cashierRow}>
          <span style={styles.cashierLabel}>Kasir</span>
          {employees.length === 0
            ? <span style={styles.muted}>Belum ada pegawai</span>
            : (
              <select value={cashierId || ''} onChange={(e) => setCashierId(Number(e.target.value))} style={styles.cashierSelect}>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>{e.name} ({e.shift})</option>
                ))}
              </select>
            )}
        </div>

        <div style={styles.typeRow}>
          {[['dinein', 'Makan di Tempat'], ['takeaway', 'Bungkus']].map(([v, label]) => (
            <button key={v} onClick={() => setType(v)}
              style={{ ...styles.typeBtn, ...(type === v ? styles.typeBtnActive : {}) }}>{label}</button>
          ))}
        </div>

        <div style={styles.cartList}>
          {cart.length === 0
            ? (
              <div style={styles.emptyCart}>
                <Package size={40} style={{ opacity: 0.25 }} />
                <p>Belum ada pesanan.<br />Ketuk menu untuk menambah.</p>
              </div>
            )
            : cart.map((x) => (
              <div key={x.id} style={styles.cartItem}>
                <div style={{ flex: 1 }}>
                  <div style={styles.cartName}>{x.name}</div>
                  <div style={styles.cartPrice}>{rp(x.price)} × {x.qty} = {rp(x.price * x.qty)}</div>
                </div>
                <div style={styles.qtyCtrl}>
                  <button onClick={() => changeQty(x.id, -1)} style={styles.qtyBtn}><Minus size={14} /></button>
                  <span style={styles.qtyNum}>{x.qty}</span>
                  <button onClick={() => changeQty(x.id, 1)} style={styles.qtyBtn}><Plus size={14} /></button>
                </div>
                <button onClick={() => removeItem(x.id)} style={styles.trashBtn}><Trash2 size={15} /></button>
              </div>
            ))}
        </div>

        <div style={styles.totalsBox}>
          <div style={styles.totalRow}><span>Subtotal</span><span>{rp(subtotal)}</span></div>
          <div style={styles.totalRow}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Tag size={13} /> Diskon</span>
            <div style={styles.discInputWrap}>
              <span style={{ opacity: 0.5, fontSize: 13 }}>Rp</span>
              <input type="number" min="0" value={discount || ''} placeholder="0"
                onChange={(e) => setDiscount(Math.max(0, Number(e.target.value) || 0))}
                style={styles.discInput} />
            </div>
          </div>
          {taxAvailable && (
            <div style={styles.totalRow}>
              <button onClick={() => setApplyTax((v) => !v)} style={styles.taxToggle}>
                <span style={{ ...styles.taxCheck, ...(applyTax ? styles.taxCheckOn : {}) }}>
                  {applyTax && <Check size={12} strokeWidth={3} />}
                </span>
                Pajak {taxRate}%
              </button>
              <span style={{ color: taxOn ? '#6a5c48' : '#bbb0a0' }}>{rp(tax)}</span>
            </div>
          )}
          <div style={styles.grandTotal}><span>Total</span><span>{rp(exactTotal)}</span></div>
        </div>

        <button disabled={cart.length === 0 || !cashierId} onClick={handleBayar}
          style={{ ...styles.payBtn, ...((cart.length === 0 || !cashierId) ? styles.payBtnDisabled : {}) }}
          className="pay-btn">
          <Banknote size={20} /> Bayar {cart.length > 0 && '· ' + rp(exactTotal)}
        </button>
      </aside>

      {/* Buka Kas intercept: shown instead of payment modal when no day is open */}
      {showBukaKas && (
        <BukaKasModal
          warung={warung}
          onBukaKas={onBukaKas}
          onClose={() => setShowBukaKas(false)}
          onProceedToPayment={() => { setShowBukaKas(false); setPaying(true) }}
        />
      )}

      {paying && (
        <PaymentModal
          exactTotal={exactTotal}
          roundingEnabled={roundingEnabled}
          onClose={() => setPaying(false)}
          onConfirm={completeSale}
        />
      )}

      {receipt && <ReceiptModal sale={receipt} onClose={() => setReceipt(null)} />}

      {showHistory && (
        <HistoryModal
          sales={daySales.filter((s) => s.warungId === warungId)}
          onClose={() => setShowHistory(false)}
          onAskVoid={(s) => setVoidTarget(s)}
          onReprint={(s) => {
            setReceipt({
              ...s,
              cashierName: '—',
              warungName: warung?.name || '',
              cashGiven: s.cashGiven || s.total,
            })
          }}
        />
      )}

      {voidTarget && (
        <VoidModal
          sale={voidTarget}
          onClose={() => setVoidTarget(null)}
          onConfirm={(reason) => { onVoid(voidTarget.id, reason); setVoidTarget(null) }}
        />
      )}
    </div>
  )
}

// ---- Buka Kas modal (shown when staff try to pay with no open day) ------
function BukaKasModal({ warung, onBukaKas, onClose, onProceedToPayment }) {
  const [float, setFloat] = useState(200000)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const confirm = async () => {
    setLoading(true)
    setError('')
    const result = await onBukaKas(warung.id, float)
    setLoading(false)
    if (!result.success) {
      setError(result.error?.message || 'Gagal membuka hari kerja. Coba lagi.')
      return
    }
    onProceedToPayment()
  }

  return (
    <div style={styles.modalOverlay} onClick={onClose}>
      <div style={{ ...styles.modal, maxWidth: 400 }} onClick={(e) => e.stopPropagation()}>
        <div style={styles.modalHead}>
          <span>Buka Kas Dulu</span>
          <button onClick={onClose} style={styles.modalClose}><X size={20} /></button>
        </div>

        <div style={{ background: '#fff0e2', borderRadius: 12, padding: '14px 16px', marginBottom: 18 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>{warung?.name}</div>
          <div style={{ fontSize: 13, opacity: 0.6, marginTop: 3 }}>
            {new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' })}
          </div>
        </div>

        <p style={{ fontSize: 13.5, lineHeight: 1.5, color: '#6a5c48', margin: '0 0 16px' }}>
          Belum ada hari kerja yang terbuka. Hitung uang di laci, lalu konfirmasi jumlah modal awal.
        </p>

        <label style={styles.modalLabel}>Modal awal di laci (Rp)</label>
        <div style={styles.cashInputWrap}>
          <span style={{ opacity: 0.5 }}>Rp</span>
          <input type="number" autoFocus value={float || ''} placeholder="200000"
            onChange={(e) => setFloat(Number(e.target.value) || 0)} style={styles.cashInput} />
        </div>
        <div style={styles.quickRow}>
          {[200000, 150000, 250000, 300000].map((q) => (
            <button key={q} onClick={() => setFloat(q)} style={styles.quickBtn}>{rp(q)}</button>
          ))}
        </div>

        {error && (
          <div style={{ color: '#c0392b', fontSize: 13, marginTop: 10, display: 'flex', gap: 6 }}>
            <AlertCircle size={14} />{error}
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, marginTop: 20 }}>
          <button onClick={onClose} style={styles.ghostBtn}>Batal</button>
          <button onClick={confirm} disabled={loading || float < 0}
            style={{ ...styles.primaryBtn, ...((loading || float < 0) ? styles.payBtnDisabled : {}) }}>
            {loading ? 'Membuka…' : <><Check size={17} /> Buka Kas &amp; Lanjut Bayar</>}
          </button>
        </div>
      </div>
    </div>
  )
}

// ---- History modal ------------------------------------------------------
function HistoryModal({ sales, onClose, onAskVoid, onReprint }) {
  return (
    <div style={styles.modalOverlay} onClick={onClose}>
      <div style={{ ...styles.modal, maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
        <div style={styles.modalHead}>
          <span>Riwayat Transaksi Hari Ini</span>
          <button onClick={onClose} style={styles.modalClose}><X size={20} /></button>
        </div>
        <p style={styles.histHint}>Ketuk transaksi yang salah untuk dibatalkan atau cetak ulang struk.</p>
        <div style={styles.histList}>
          {sales.length === 0
            ? <p style={styles.muted}>Belum ada transaksi hari ini.</p>
            : sales.slice(0, 30).map((s) => (
              <div key={s.id} style={{ ...styles.histRow, ...(s.voided ? { opacity: 0.6 } : {}) }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ ...styles.histItems, ...(s.voided ? styles.txVoided : {}) }}>
                    {s.items.map((i) => i.name + ' ×' + i.qty).join(', ')}
                    {s.voided && <span style={styles.voidBadge}>DIBATALKAN</span>}
                  </div>
                  <div style={styles.histMeta}>
                    {fmtTime(s.ts)} · {METHOD_LABEL[s.method]} · <b>{rp(s.total)}</b>
                  </div>
                  {s.voided && s.voidReason && <div style={styles.voidReason}>Alasan: {s.voidReason}</div>}
                </div>
                {!s.voided && (
                  <div style={styles.histActions}>
                    <button onClick={() => onReprint(s)} style={styles.iconBtn} title="Cetak ulang"><Printer size={15} /></button>
                    <button onClick={() => onAskVoid(s)} style={{ ...styles.iconBtn, color: '#c0392b', borderColor: '#f0c9c0' }} title="Batalkan"><Trash2 size={15} /></button>
                  </div>
                )}
              </div>
            ))}
        </div>
      </div>
    </div>
  )
}

// ---- Void modal ---------------------------------------------------------
function VoidModal({ sale, onClose, onConfirm }) {
  const [reason, setReason] = useState('')
  const reasons = ['Salah input menu', 'Salah jumlah', 'Pelanggan batal', 'Lainnya']
  return (
    <div style={styles.modalOverlay} onClick={onClose}>
      <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div style={styles.modalHead}>
          <span>Batalkan Transaksi?</span>
          <button onClick={onClose} style={styles.modalClose}><X size={20} /></button>
        </div>
        <div style={styles.voidSummary}>
          <div style={styles.histItems}>{sale.items.map((i) => i.name + ' ×' + i.qty).join(', ')}</div>
          <div style={styles.voidTotal}>{rp(sale.total)} · {METHOD_LABEL[sale.method]}</div>
        </div>
        <label style={styles.modalLabel}>Alasan pembatalan</label>
        <div style={styles.reasonRow}>
          {reasons.map((r) => (
            <button key={r} onClick={() => setReason(r)}
              style={{ ...styles.reasonBtn, ...(reason === r ? styles.reasonBtnActive : {}) }}>{r}</button>
          ))}
        </div>
        <p style={styles.voidWarn}>Transaksi akan ditandai dibatalkan dan dikeluarkan dari total pendapatan.</p>
        <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
          <button onClick={onClose} style={styles.ghostBtn}>Tidak Jadi</button>
          <button disabled={!reason} onClick={() => onConfirm(reason)}
            style={{ ...styles.dangerBtn, ...(!reason ? styles.payBtnDisabled : {}) }}>
            <Trash2 size={16} /> Ya, Batalkan
          </button>
        </div>
      </div>
    </div>
  )
}

// ---- Payment modal ------------------------------------------------------
function PaymentModal({ exactTotal, roundingEnabled, onClose, onConfirm }) {
  const [method, setMethod] = useState('cash')
  const [cash, setCash] = useState(0)

  const due = (method === 'cash' && roundingEnabled) ? roundCash(exactTotal) : exactTotal
  const rounding = due - exactTotal
  const change = cash - due
  const quick = [due, 50000, 100000, 150000, 200000].filter((v, i, a) => a.indexOf(v) === i)
  const canConfirm = method === 'qris' || cash >= due

  return (
    <div style={styles.modalOverlay} onClick={onClose}>
      <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div style={styles.modalHead}>
          <span>Pembayaran</span>
          <button onClick={onClose} style={styles.modalClose}><X size={20} /></button>
        </div>

        <div style={styles.modalTotal}>
          <span style={{ opacity: 0.6, fontSize: 14 }}>Total Tagihan</span>
          <span style={styles.modalTotalNum}>{rp(due)}</span>
          {rounding !== 0 && (
            <span style={styles.roundNote}>
              {rp(exactTotal)} dibulatkan {rounding < 0 ? 'turun' : 'naik'} {rp(Math.abs(rounding))}
            </span>
          )}
        </div>

        <div style={styles.methodRow}>
          <button onClick={() => setMethod('cash')}
            style={{ ...styles.methodBtn, ...(method === 'cash' ? styles.methodBtnActive : {}) }}>
            <Coins size={18} /> Tunai
          </button>
          <button onClick={() => setMethod('qris')}
            style={{ ...styles.methodBtn, ...(method === 'qris' ? styles.methodBtnActive : {}) }}>
            <QrCode size={18} /> QRIS
          </button>
        </div>

        {method === 'cash' ? (
          <>
            <label style={styles.modalLabel}>Uang Diterima</label>
            <div style={styles.cashInputWrap}>
              <span style={{ opacity: 0.5 }}>Rp</span>
              <input type="number" autoFocus value={cash || ''} placeholder="0"
                onChange={(e) => setCash(Number(e.target.value) || 0)} style={styles.cashInput} />
            </div>
            <div style={styles.quickRow}>
              {quick.map((q) => (
                <button key={q} onClick={() => setCash(q)} style={styles.quickBtn}>
                  {q === due ? 'Uang Pas' : rp(q)}
                </button>
              ))}
            </div>
            <div style={{ ...styles.changeBox, opacity: cash > 0 ? 1 : 0.4 }}>
              <span>Kembalian</span>
              <span style={{ color: change < 0 ? '#c0392b' : '#1c7a3e', fontWeight: 700 }}>
                {change < 0 ? 'Kurang ' + rp(-change) : rp(change)}
              </span>
            </div>
          </>
        ) : (
          <div style={styles.qrisBox}>
            <div style={styles.qrisFrame}><QrCode size={72} strokeWidth={1.2} /></div>
            <p style={styles.qrisText}>Pelanggan memindai QRIS GoPay di meja kasir.</p>
            <p style={styles.qrisNote}>QRIS dibayar pas {rp(exactTotal)} (tanpa pembulatan). Setelah pembayaran masuk, tekan konfirmasi.</p>
          </div>
        )}

        <button disabled={!canConfirm} onClick={() => onConfirm({ method, cashGiven: method === 'cash' ? cash : due })}
          style={{ ...styles.payBtn, marginTop: 16, ...(!canConfirm ? styles.payBtnDisabled : {}) }}
          className="pay-btn">
          <Check size={20} /> {method === 'qris' ? 'Konfirmasi Pembayaran QRIS' : 'Selesaikan Transaksi'}
        </button>
      </div>
    </div>
  )
}

// ---- Receipt modal ------------------------------------------------------
function ReceiptModal({ sale, onClose }) {
  const change = (sale.cashGiven || 0) - sale.total
  return (
    <div style={styles.modalOverlay} onClick={onClose}>
      <div style={styles.receipt} className="receipt-print" onClick={(e) => e.stopPropagation()}>
        <div style={styles.receiptTop}>
          <div style={styles.receiptCheck}><Check size={24} /></div>
          <div style={styles.receiptName}>{sale.warungName}</div>
          <div style={styles.receiptMeta}>
            {fmtDateShort(new Date(sale.ts))} · {fmtTime(sale.ts)}<br />
            Kasir: {sale.cashierName} · {sale.type === 'dinein' ? 'Makan di tempat' : 'Bungkus'}
          </div>
        </div>
        <div style={styles.receiptDivider} />
        <div style={styles.receiptItems}>
          {sale.items.map((it, idx) => (
            <div key={idx} style={styles.receiptItemRow}>
              <div>
                <div style={styles.receiptItemName}>{it.name}</div>
                <div style={styles.receiptItemSub}>{it.qty} × {rp(it.price)}</div>
              </div>
              <div style={styles.receiptItemAmt}>{rp(it.price * it.qty)}</div>
            </div>
          ))}
        </div>
        <div style={styles.receiptDivider} />
        <div style={styles.receiptTotals}>
          <div style={styles.receiptLine}><span>Subtotal</span><span>{rp(sale.subtotal)}</span></div>
          {sale.discount > 0 && <div style={styles.receiptLine}><span>Diskon</span><span>-{rp(sale.discount)}</span></div>}
          {sale.tax > 0 && <div style={styles.receiptLine}><span>Pajak ({sale.taxRate}%)</span><span>{rp(sale.tax)}</span></div>}
          {sale.rounding !== 0 && sale.rounding !== undefined && (
            <div style={styles.receiptLine}>
              <span>Pembulatan</span>
              <span>{sale.rounding < 0 ? '-' : '+'}{rp(Math.abs(sale.rounding))}</span>
            </div>
          )}
          <div style={styles.receiptGrand}><span>Total</span><span>{rp(sale.total)}</span></div>
          <div style={styles.receiptLine}><span>Metode</span><span>{METHOD_LABEL[sale.method]}</span></div>
          {sale.method === 'cash' && (
            <>
              <div style={styles.receiptLine}><span>Tunai</span><span>{rp(sale.cashGiven)}</span></div>
              <div style={styles.receiptLine}><span>Kembalian</span><span>{rp(Math.max(0, change))}</span></div>
            </>
          )}
        </div>
        <div style={styles.receiptThanks}>Terima kasih &amp; selamat menikmati!</div>
        <div style={styles.receiptBtns} className="no-print">
          <button onClick={() => window.print()} style={styles.ghostBtn}><Printer size={16} /> Cetak</button>
          <button onClick={onClose} style={styles.primaryBtn}><Check size={17} /> Selesai</button>
        </div>
      </div>
    </div>
  )
}

// ---- Dashboard ----------------------------------------------------------
function Dashboard({ sales, warungId, warungs, openDay }) {
  const [scope, setScope] = useState('this')
  const [dayOffset, setDayOffset] = useState(0)

  const selectedDate = useMemo(() => {
    const d = new Date(); d.setDate(d.getDate() - dayOffset); return d
  }, [dayOffset])
  const prevDate = useMemo(() => {
    const d = new Date(selectedDate); d.setDate(d.getDate() - 1); return d
  }, [selectedDate])

  const inScope = (s) => scope === 'all' || s.warungId === warungId

  const dayAgg = (date) => {
    const allRows = sales.filter((s) => inScope(s) && sameDay(s.ts, date))
    const rows = allRows.filter((s) => !s.voided)
    const sales_ = rows.reduce((a, x) => a + (x.total - (x.tax || 0)), 0)
    const tax = rows.reduce((a, x) => a + (x.tax || 0), 0)
    const rounding = rows.reduce((a, x) => a + (x.rounding || 0), 0)
    const cost = rows.reduce((a, x) => a + x.cost, 0)
    const cash = rows.filter((x) => x.method === 'cash').reduce((a, x) => a + x.total, 0)
    const qris = rows.filter((x) => x.method === 'qris').reduce((a, x) => a + x.total, 0)
    const items = rows.reduce((a, x) => a + x.items.reduce((b, i) => b + i.qty, 0), 0)
    return { rows, allRows, revenue: sales_, tax, rounding, cost, profit: sales_ - cost, orders: rows.length, items, cash, qris }
  }

  const today = useMemo(() => dayAgg(selectedDate), [sales, scope, warungId, selectedDate]) // eslint-disable-line
  const prev = useMemo(() => dayAgg(prevDate), [sales, scope, warungId, prevDate]) // eslint-disable-line
  const margin = today.revenue > 0 ? (today.profit / today.revenue) * 100 : 0
  const scopeName = scope === 'all' ? 'Semua Warung' : warungs.find((w) => w.id === warungId)?.name

  const trend = useMemo(() => {
    const arr = []
    for (let i = 6; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i)
      arr.push({ date: d, ...dayAgg(d) })
    }
    return arr
  }, [sales, scope, warungId]) // eslint-disable-line
  const maxTrend = Math.max(1, ...trend.map((t) => t.revenue))

  const byItem = useMemo(() => {
    const map = {}
    today.rows.forEach((s) => s.items.forEach((it) => {
      if (!map[it.id ?? it.name]) map[it.id ?? it.name] = { name: it.name, qty: 0, revenue: 0, profit: 0 }
      map[it.id ?? it.name].qty += it.qty
      map[it.id ?? it.name].revenue += it.price * it.qty
      map[it.id ?? it.name].profit += (it.price - it.cost) * it.qty
    }))
    return Object.values(map).sort((a, b) => b.qty - a.qty)
  }, [today.rows])
  const maxQty = Math.max(1, ...byItem.map((i) => i.qty))

  const label = dayOffset === 0 ? 'Hari Ini' : dayOffset === 1 ? 'Kemarin' : fmtDateShort(selectedDate)
  const compareLabel = dayOffset === 0 ? 'vs kemarin' : 'vs hari sebelumnya'
  const isOpenDay = !!openDay && dayOffset === 0

  return (
    <div style={styles.dashWrap}>
      <div style={styles.dashHead}>
        <div>
          <h2 style={styles.dashTitle}>
            Laporan {label}
            {isOpenDay && <span style={styles.liveChip}>● LIVE</span>}
          </h2>
          <p style={styles.dashDate}>{fmtDateLong(selectedDate)} · {scopeName}</p>
        </div>
        <div style={styles.headControls}>
          <div style={styles.scopeSwitch}>
            <button onClick={() => setScope('this')} style={{ ...styles.scopeBtn, ...(scope === 'this' ? styles.scopeBtnActive : {}) }}>Warung Ini</button>
            <button onClick={() => setScope('all')} style={{ ...styles.scopeBtn, ...(scope === 'all' ? styles.scopeBtnActive : {}) }}>Gabungan</button>
          </div>
          <div style={styles.dayNav}>
            <button onClick={() => setDayOffset((o) => o + 1)} style={styles.dayNavBtn}>‹ Sebelumnya</button>
            <span style={styles.dayNavLabel}><CalendarDays size={14} /> {label}</span>
            <button onClick={() => setDayOffset((o) => Math.max(0, o - 1))} disabled={dayOffset === 0}
              style={{ ...styles.dayNavBtn, ...(dayOffset === 0 ? styles.dayNavBtnDisabled : {}) }}>Berikutnya ›</button>
          </div>
        </div>
      </div>

      <div style={styles.kpiGrid} className="kpi-grid">
        <KPI label="Pendapatan" value={rp(today.revenue)} sub="penjualan sebelum pajak" accent="#b8531f" icon={<Banknote size={20} />} delta={pctDelta(today.revenue, prev.revenue)} compareLabel={compareLabel} />
        <KPI label="Modal / Biaya" value={rp(today.cost)} accent="#8a6d3b" icon={<Package size={20} />} delta={pctDelta(today.cost, prev.cost)} compareLabel={compareLabel} invertColor />
        <KPI label="Keuntungan" value={rp(today.profit)} sub={margin.toFixed(0) + '% margin'} accent="#1c7a3e" icon={<TrendingUp size={20} />} delta={pctDelta(today.profit, prev.profit)} compareLabel={compareLabel} />
        <KPI label="Transaksi" value={today.orders.toString()} sub={today.items + ' item terjual'} accent="#3a5a8c" icon={<Receipt size={20} />} delta={pctDelta(today.orders, prev.orders)} compareLabel={compareLabel} />
      </div>

      <div style={styles.payMixRow} className="kpi-grid">
        <div style={styles.payMixCard}>
          <div style={{ ...styles.kpiIcon, background: '#1c7a3e1a', color: '#1c7a3e' }}><Coins size={18} /></div>
          <div><div style={styles.kpiLabel}>Tunai</div><div style={styles.payMixVal}>{rp(today.cash)}</div></div>
        </div>
        <div style={styles.payMixCard}>
          <div style={{ ...styles.kpiIcon, background: '#3a5a8c1a', color: '#3a5a8c' }}><QrCode size={18} /></div>
          <div><div style={styles.kpiLabel}>QRIS</div><div style={styles.payMixVal}>{rp(today.qris)}</div></div>
        </div>
        <div style={styles.payMixCard}>
          <div style={{ ...styles.kpiIcon, background: '#8a6d3b1a', color: '#8a6d3b' }}><Receipt size={18} /></div>
          <div><div style={styles.kpiLabel}>Pajak Terkumpul</div><div style={styles.payMixVal}>{rp(today.tax)}</div></div>
        </div>
      </div>

      {today.rounding !== 0 && (
        <div style={styles.roundingBar}>
          <Coins size={14} />
          Pembulatan tunai hari ini: <b>{today.rounding < 0 ? '-' : '+'}{rp(Math.abs(today.rounding))}</b>
          <span style={{ opacity: 0.6 }}>(sudah termasuk dalam pendapatan)</span>
        </div>
      )}

      <div style={{ ...styles.panel, marginBottom: 16 }}>
        <h3 style={styles.panelTitle}>Tren Pendapatan 7 Hari</h3>
        <p style={{ ...styles.muted, fontSize: 12, marginBottom: 12 }}>Data hari-hari sebelumnya akan tampil di Phase 4 (realtime + history).</p>
        <div style={styles.trendChart}>
          {trend.map((t, i) => {
            const isSel = sameDay(t.date.getTime(), selectedDate)
            return (
              <div key={i} style={styles.trendCol} title={rp(t.revenue)}>
                <div style={styles.trendBarWrap}>
                  <div style={{ ...styles.trendBar, height: Math.max(4, (t.revenue / maxTrend) * 120) + 'px', background: isSel ? 'linear-gradient(180deg,#d97b2e,#b8531f)' : '#e7d4bd' }} />
                </div>
                <div style={{ ...styles.trendLabel, fontWeight: isSel ? 700 : 500, color: isSel ? '#b8531f' : '#9a8d78' }}>
                  {t.date.toLocaleDateString('id-ID', { weekday: 'short' })}
                </div>
                <div style={styles.trendVal}>{(t.revenue / 1000).toFixed(0)}k</div>
              </div>
            )
          })}
        </div>
      </div>

      <div style={styles.dashCols} className="dash-cols">
        <div style={styles.panel}>
          <h3 style={styles.panelTitle}>Penjualan per Menu</h3>
          {byItem.length === 0
            ? <p style={styles.muted}>Belum ada penjualan pada tanggal ini.</p>
            : byItem.map((it) => (
              <div key={it.name} style={styles.itemRow}>
                <div style={styles.itemBarLabel}>
                  <span style={styles.itemName}>{it.name}</span>
                  <span style={styles.itemQty}>{it.qty} terjual</span>
                </div>
                <div style={styles.barTrack}><div style={{ ...styles.barFill, width: (it.qty / maxQty) * 100 + '%' }} /></div>
                <div style={styles.itemMoney}>
                  <span>{rp(it.revenue)}</span>
                  <span style={styles.itemProfit}>+{rp(it.profit)} untung</span>
                </div>
              </div>
            ))}
        </div>

        <div style={styles.panel}>
          <h3 style={styles.panelTitle}>Transaksi {label}</h3>
          {today.allRows.length === 0
            ? <p style={styles.muted}>Belum ada transaksi.</p>
            : (
              <div style={styles.txList}>
                {today.allRows.slice(0, 16).map((s) => (
                  <div key={s.id} style={styles.txRow}>
                    <div>
                      <div style={{ ...styles.txItems, ...(s.voided ? styles.txVoided : {}) }}>
                        {s.items.map((i) => i.name.split(' ')[0] + ' ×' + i.qty).join(', ')}
                        {s.voided && <span style={styles.voidBadge}>DIBATALKAN</span>}
                      </div>
                      <div style={styles.txMeta}>{fmtTime(s.ts)} · {METHOD_LABEL[s.method]}</div>
                    </div>
                    <div style={{ ...styles.txTotal, ...(s.voided ? styles.txVoided : {}) }}>{rp(s.total)}</div>
                  </div>
                ))}
              </div>
            )}
        </div>
      </div>
    </div>
  )
}

function pctDelta(now, before) {
  if (before === 0) return now === 0 ? 0 : 100
  return ((now - before) / before) * 100
}

function KPI({ label, value, sub, accent, icon, delta, compareLabel, invertColor }) {
  const up = delta > 0, flat = Math.abs(delta) < 0.5
  const good = invertColor ? !up : up
  const color = flat ? '#9a8d78' : good ? '#1c7a3e' : '#c0392b'
  const Icon = flat ? MinusIcon : up ? ArrowUp : ArrowDown
  return (
    <div style={styles.kpiCard}>
      <div style={{ ...styles.kpiIcon, background: accent + '1a', color: accent }}>{icon}</div>
      <div style={styles.kpiLabel}>{label}</div>
      <div style={{ ...styles.kpiValue, color: accent }}>{value}</div>
      {sub && <div style={styles.kpiSub}>{sub}</div>}
      {delta !== undefined && (
        <div style={{ ...styles.kpiDelta, color }}>
          <Icon size={13} /> {flat ? '0%' : Math.abs(delta).toFixed(0) + '%'} <span style={styles.kpiDeltaLbl}>{compareLabel}</span>
        </div>
      )}
    </div>
  )
}

// ---- Reconcile / Shift operations screen --------------------------------
function Reconcile({ daySales, warungId, warungs, openDay, onSummarize, onTutupKas }) {
  const [showSummarize, setShowSummarize] = useState(false)
  const [showTutupKas, setShowTutupKas] = useState(false)
  const [counted, setCounted] = useState('')

  const warungName = warungs.find((w) => w.id === warungId)?.name || ''

  // No open day
  if (openDay === null) {
    return (
      <div style={styles.dashWrap}>
        <div style={{ ...styles.panel, textAlign: 'center', padding: 48, maxWidth: 480, margin: '40px auto' }}>
          <div style={{ fontSize: 40, marginBottom: 16 }}>🌙</div>
          <h3 style={{ ...styles.panelTitle, marginBottom: 8 }}>Belum ada shift aktif</h3>
          <p style={{ color: '#7a6b56', lineHeight: 1.5, margin: 0 }}>
            Saat kasir membuka hari kerja lewat layar <b>Kasir → Bayar</b>, ringkasan dan tombol Tutup Kas akan muncul di sini.
          </p>
        </div>
      </div>
    )
  }

  // Still loading
  if (openDay === undefined) {
    return (
      <div style={styles.dashWrap}>
        <p style={styles.loadText}>Memuat data shift…</p>
      </div>
    )
  }

  const { day, session } = openDay
  const isSiang = session?.shift === 'siang'
  const shiftLabel = isSiang ? 'Siang' : 'Malam'
  const ShiftIcon = isSiang ? Sun : Moon

  // Sales for the current session only
  const sessionSales = daySales.filter((s) => s.cashSessionId === session?.id)
  const activeSales = sessionSales.filter((s) => !s.voided)

  // Cash reconciliation (integer Rupiah throughout)
  const cashSales = activeSales.filter((s) => s.method === 'cash').reduce((a, x) => a + x.total, 0)
  const qrisSales = activeSales.filter((s) => s.method === 'qris').reduce((a, x) => a + x.total, 0)
  const revenue = activeSales.reduce((a, x) => a + (x.total - x.tax), 0)
  const tax = activeSales.reduce((a, x) => a + x.tax, 0)
  const cost = activeSales.reduce((a, x) => a + x.cost, 0)
  const startingCash = session?.starting_cash || 0
  const expectedDrawer = startingCash + cashSales
  const countedNum = counted === '' ? null : Number(counted) || 0
  const diff = countedNum !== null ? countedNum - expectedDrawer : null

  return (
    <div style={styles.dashWrap}>
      <div style={styles.dashHead}>
        <div>
          <h2 style={styles.dashTitle}>Ringkasan Shift</h2>
          <p style={styles.dashDate}>{warungName} · {fmtDateLong(new Date(day.opened_at))}</p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ ...styles.shiftChip, fontSize: 14, padding: '8px 16px' }}>
            <ShiftIcon size={15} /> Shift {shiftLabel} · Aktif
          </div>
        </div>
      </div>

      {/* Shift stats */}
      <div style={styles.kpiGrid} className="kpi-grid">
        <KPI label="Pendapatan Shift" value={rp(revenue)} accent="#b8531f" icon={<Banknote size={20} />} />
        <KPI label="Tunai Masuk" value={rp(cashSales)} accent="#1c7a3e" icon={<Coins size={20} />} />
        <KPI label="QRIS Masuk" value={rp(qrisSales)} accent="#3a5a8c" icon={<QrCode size={20} />} />
        <KPI label="Transaksi" value={activeSales.length.toString()} sub={sessionSales.filter((s) => s.voided).length + ' dibatalkan'} accent="#8a6d3b" icon={<Receipt size={20} />} />
      </div>

      <div style={styles.reconCols} className="dash-cols">
        {/* Cash reconciliation */}
        <div style={styles.panel}>
          <h3 style={styles.panelTitle}>Hitung Kas Shift {shiftLabel}</h3>

          <div style={styles.reconSummary}>
            <div style={styles.reconLine}>
              <span>Modal awal{isSiang ? ' pagi' : ' (dari shift siang)'}</span>
              <span>{rp(startingCash)}</span>
            </div>
            <div style={styles.reconLine}><span>+ Penjualan tunai</span><span>{rp(cashSales)}</span></div>
            <div style={styles.reconExpected}><span>Kas seharusnya</span><span>{rp(expectedDrawer)}</span></div>
          </div>

          <label style={styles.fieldLabel}>Uang Tunai Dihitung (opsional)</label>
          <div style={styles.field2}>
            <span style={{ opacity: 0.5 }}>Rp</span>
            <input type="number" value={counted} placeholder="kosongkan jika belum dihitung"
              onChange={(e) => setCounted(e.target.value)} style={styles.field2Input} />
          </div>

          {diff !== null && (
            <div style={{ ...styles.reconResult, background: Math.abs(diff) < 1 ? '#eef7f0' : '#fbecec', color: Math.abs(diff) < 1 ? '#1c7a3e' : '#c0392b' }}>
              {Math.abs(diff) < 1
                ? <><Check size={20} /><span>Pas! Kas sesuai.</span></>
                : diff > 0
                  ? <span>Lebih {rp(diff)} dari seharusnya</span>
                  : <span>Kurang {rp(-diff)} dari seharusnya</span>}
            </div>
          )}
          <p style={styles.reconHint}>Hanya penjualan tunai yang dihitung. QRIS masuk rekening, bukan laci kas.</p>
        </div>

        {/* Action & transaction list */}
        <div style={styles.panel}>
          <h3 style={styles.panelTitle}>Transaksi Shift {shiftLabel}</h3>
          {sessionSales.length === 0
            ? <p style={styles.muted}>Belum ada transaksi shift ini.</p>
            : (
              <div style={styles.txList}>
                {sessionSales.slice(0, 12).map((s) => (
                  <div key={s.id} style={styles.txRow}>
                    <div>
                      <div style={{ ...styles.txItems, ...(s.voided ? styles.txVoided : {}) }}>
                        {s.items.map((i) => i.name.split(' ')[0] + ' ×' + i.qty).join(', ')}
                        {s.voided && <span style={styles.voidBadge}>DIBATALKAN</span>}
                      </div>
                      <div style={styles.txMeta}>{fmtTime(s.ts)} · {METHOD_LABEL[s.method]}</div>
                    </div>
                    <div style={{ ...styles.txTotal, ...(s.voided ? styles.txVoided : {}) }}>{rp(s.total)}</div>
                  </div>
                ))}
              </div>
            )}

          {/* Action button */}
          <div style={{ marginTop: 20 }}>
            {isSiang ? (
              <button onClick={() => setShowSummarize(true)} style={{ ...styles.primaryBtn, width: '100%' }}>
                <Moon size={18} /> Ringkasan &amp; Serah Terima Shift Malam →
              </button>
            ) : (
              <button onClick={() => setShowTutupKas(true)}
                style={{ ...styles.primaryBtn, width: '100%', background: 'linear-gradient(145deg,#2b2118,#4a3728)' }}>
                <Lock size={18} /> Tutup Kas — Akhir Hari Kerja →
              </button>
            )}
          </div>
        </div>
      </div>

      {showSummarize && (
        <SummarizeModal
          day={day}
          session={session}
          warungName={warungName}
          sessionSales={sessionSales}
          cashSales={cashSales}
          qrisSales={qrisSales}
          revenue={revenue}
          cost={cost}
          tax={tax}
          expectedDrawer={expectedDrawer}
          onConfirm={async (counted) => {
            const result = await onSummarize(session.id, day.id, warungId, counted)
            if (!result.success) {
              alert('Gagal: ' + (result.error?.message || 'Coba lagi.'))
              return
            }
            setShowSummarize(false)
            setCounted('')
          }}
          onClose={() => setShowSummarize(false)}
        />
      )}

      {showTutupKas && (
        <TutupKasModal
          day={day}
          session={session}
          warungName={warungName}
          daySales={daySales}
          sessionSales={sessionSales}
          cashSales={cashSales}
          qrisSales={qrisSales}
          revenue={revenue}
          cost={cost}
          tax={tax}
          expectedDrawer={expectedDrawer}
          onConfirm={async (counted) => {
            const result = await onTutupKas(session.id, day.id, counted)
            if (!result.success) {
              alert('Gagal: ' + (result.error?.message || 'Coba lagi.'))
              return
            }
            setShowTutupKas(false)
          }}
          onClose={() => setShowTutupKas(false)}
        />
      )}
    </div>
  )
}

// ---- Summarize modal (siang → malam handover) ---------------------------
function SummarizeModal({ day, session, warungName, sessionSales, cashSales, qrisSales, revenue, cost, tax, expectedDrawer, onConfirm, onClose }) {
  const [counted, setCounted] = useState('')
  const [loading, setLoading] = useState(false)
  const activeSales = sessionSales.filter((s) => !s.voided)
  const countedNum = counted === '' ? null : Number(counted) || 0

  const confirm = async () => {
    setLoading(true)
    await onConfirm(countedNum)
    setLoading(false)
  }

  return (
    <div style={styles.modalOverlay} onClick={onClose}>
      <div style={{ ...styles.modal, maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
        <div style={styles.modalHead}>
          <span>Serah Terima Shift Siang</span>
          <button onClick={onClose} style={styles.modalClose}><X size={20} /></button>
        </div>

        <div style={{ background: '#fff0e2', borderRadius: 12, padding: '12px 16px', marginBottom: 16 }}>
          <div style={{ fontWeight: 700 }}>{warungName}</div>
          <div style={{ fontSize: 12.5, opacity: 0.6 }}>
            {new Date(day.opened_at).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' })} ·
            Shift Siang mulai {fmtTime(new Date(session.opened_at).getTime())}
          </div>
        </div>

        <div style={styles.reconSummary}>
          <div style={styles.reconLine}><span>Total transaksi</span><span>{activeSales.length}</span></div>
          <div style={styles.reconLine}><span>Pendapatan (sebelum pajak)</span><span>{rp(revenue)}</span></div>
          <div style={styles.reconLine}><span>Modal / HPP</span><span>{rp(cost)}</span></div>
          <div style={styles.reconLine}><span>Pajak terkumpul</span><span>{rp(tax)}</span></div>
          <div style={styles.reconLine}><span>Penjualan QRIS</span><span>{rp(qrisSales)}</span></div>
          <div style={{ ...styles.reconLine, paddingTop: 10, marginTop: 6, borderTop: '1px dashed #ece3d6' }}>
            <span>Modal awal pagi</span><span>{rp(session.starting_cash || 0)}</span>
          </div>
          <div style={styles.reconLine}><span>+ Penjualan tunai</span><span>{rp(cashSales)}</span></div>
          <div style={styles.reconExpected}><span>Kas seharusnya</span><span>{rp(expectedDrawer)}</span></div>
        </div>

        <label style={styles.fieldLabel}>Jumlah tunai yang dihitung &amp; ditinggal untuk shift malam (opsional)</label>
        <div style={styles.field2}>
          <span style={{ opacity: 0.5 }}>Rp</span>
          <input type="number" value={counted} placeholder="kosongkan jika belum dihitung"
            onChange={(e) => setCounted(e.target.value)} style={styles.field2Input} autoFocus />
        </div>
        {countedNum !== null && (
          <p style={{ fontSize: 12.5, color: '#6a5c48', margin: '6px 0 0' }}>
            Jumlah ini akan menjadi modal awal shift malam.
          </p>
        )}

        <div style={{ display: 'flex', gap: 8, marginTop: 20 }}>
          <button onClick={onClose} style={styles.ghostBtn}>Batal</button>
          <button onClick={confirm} disabled={loading}
            style={{ ...styles.primaryBtn, ...( loading ? styles.payBtnDisabled : {}) }}>
            {loading ? 'Menyimpan…' : <><Moon size={17} /> Konfirmasi Serah Terima</>}
          </button>
        </div>
      </div>
    </div>
  )
}

// ---- Tutup Kas modal (end of business day) ------------------------------
function TutupKasModal({ day, session, warungName, daySales, sessionSales, cashSales, qrisSales, revenue, cost, tax, expectedDrawer, onConfirm, onClose }) {
  const [counted, setCounted] = useState('')
  const [loading, setLoading] = useState(false)

  // Full day totals (both shifts combined)
  const allActive = daySales.filter((s) => !s.voided)
  const dayRevenue = allActive.reduce((a, x) => a + (x.total - x.tax), 0)
  const dayCost = allActive.reduce((a, x) => a + x.cost, 0)
  const dayTax = allActive.reduce((a, x) => a + x.tax, 0)
  const dayCash = allActive.filter((s) => s.method === 'cash').reduce((a, x) => a + x.total, 0)
  const dayQris = allActive.filter((s) => s.method === 'qris').reduce((a, x) => a + x.total, 0)

  const countedNum = counted === '' ? null : Number(counted) || 0

  const confirm = async () => {
    setLoading(true)
    await onConfirm(countedNum)
    setLoading(false)
  }

  return (
    <div style={styles.modalOverlay} onClick={onClose}>
      <div style={{ ...styles.modal, maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
        <div style={styles.modalHead}>
          <span>Tutup Kas — Akhir Hari Kerja</span>
          <button onClick={onClose} style={styles.modalClose}><X size={20} /></button>
        </div>

        <div style={{ background: '#2b21181a', borderRadius: 12, padding: '12px 16px', marginBottom: 16 }}>
          <div style={{ fontWeight: 700 }}>{warungName}</div>
          <div style={{ fontSize: 12.5, opacity: 0.6 }}>
            Hari kerja {new Date(day.opened_at).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' })}
          </div>
        </div>

        <div style={{ ...styles.panelTitle, fontSize: 14, marginBottom: 8 }}>Ringkasan Hari Penuh (kedua shift)</div>
        <div style={styles.reconSummary}>
          <div style={styles.reconLine}><span>Total transaksi hari ini</span><span>{allActive.length}</span></div>
          <div style={styles.reconLine}><span>Pendapatan (sebelum pajak)</span><span>{rp(dayRevenue)}</span></div>
          <div style={styles.reconLine}><span>Modal / HPP</span><span>{rp(dayCost)}</span></div>
          <div style={styles.reconLine}><span>Keuntungan</span><span style={{ color: '#1c7a3e', fontWeight: 700 }}>{rp(dayRevenue - dayCost)}</span></div>
          <div style={styles.reconLine}><span>Pajak terkumpul</span><span>{rp(dayTax)}</span></div>
          <div style={styles.reconLine}><span>Total tunai hari ini</span><span>{rp(dayCash)}</span></div>
          <div style={styles.reconLine}><span>Total QRIS hari ini</span><span>{rp(dayQris)}</span></div>
        </div>

        <div style={{ ...styles.panelTitle, fontSize: 14, margin: '16px 0 8px' }}>Kas Shift Malam</div>
        <div style={styles.reconSummary}>
          <div style={styles.reconLine}><span>Modal awal malam</span><span>{rp(session.starting_cash || 0)}</span></div>
          <div style={styles.reconLine}><span>+ Penjualan tunai malam</span><span>{rp(cashSales)}</span></div>
          <div style={styles.reconExpected}><span>Kas seharusnya</span><span>{rp(expectedDrawer)}</span></div>
        </div>

        <label style={styles.fieldLabel}>Jumlah tunai yang dihitung (opsional)</label>
        <div style={styles.field2}>
          <span style={{ opacity: 0.5 }}>Rp</span>
          <input type="number" value={counted} placeholder="kosongkan jika belum dihitung"
            onChange={(e) => setCounted(e.target.value)} style={styles.field2Input} autoFocus />
        </div>
        <p style={styles.reconHint}>Sisakan Rp 200.000 di laci sebagai modal awal hari berikutnya.</p>

        <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
          <button onClick={onClose} style={styles.ghostBtn}>Batal</button>
          <button onClick={confirm} disabled={loading}
            style={{ ...styles.primaryBtn, background: 'linear-gradient(145deg,#2b2118,#4a3728)', ...(loading ? styles.payBtnDisabled : {}) }}>
            {loading ? 'Menutup…' : <><Lock size={17} /> Tutup Hari Kerja</>}
          </button>
        </div>
      </div>
    </div>
  )
}

// ---- Admin PIN gate -----------------------------------------------------
function AdminLock({ onUnlock }) {
  const [pin, setPin] = useState('')
  const [err, setErr] = useState(false)
  const TEMP_PIN = '1234'
  const submit = () => { if (pin === TEMP_PIN) onUnlock(); else { setErr(true); setPin('') } }
  return (
    <div style={styles.lockWrap}>
      <div style={styles.lockCard}>
        <div style={styles.lockIcon}><Lock size={26} /></div>
        <h2 style={styles.lockTitle}>Area Admin</h2>
        <p style={styles.lockSub}>Masukkan PIN sementara untuk mengelola menu &amp; pegawai.</p>
        <input type="password" value={pin} autoFocus
          onChange={(e) => { setPin(e.target.value); setErr(false) }}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          placeholder="••••"
          style={{ ...styles.pinInput, ...(err ? { borderColor: '#c0392b' } : {}) }} />
        {err && <div style={styles.pinErr}>PIN salah. Coba lagi.</div>}
        <button onClick={submit} style={styles.lockBtn}>Buka</button>
        <div style={styles.lockHint}>PIN sementara: <b>1234</b> — akan diganti login sungguhan di Phase 5.</div>
      </div>
    </div>
  )
}

// ---- Admin panel --------------------------------------------------------
function AdminPanel({ warungs }) {
  const [tab, setTab] = useState('warung')
  return (
    <div style={styles.dashWrap}>
      <div style={styles.dashHead}>
        <div>
          <h2 style={styles.dashTitle}>Data Master</h2>
          <p style={styles.dashDate}>Pengaturan warung, pajak &amp; pembulatan</p>
        </div>
        <div style={styles.scopeSwitch}>
          <button onClick={() => setTab('warung')} style={{ ...styles.scopeBtn, ...(tab === 'warung' ? styles.scopeBtnActive : {}) }}>
            <Store size={15} style={{ marginRight: 6, verticalAlign: '-2px' }} />Warung
          </button>
          <button onClick={() => setTab('tax')} style={{ ...styles.scopeBtn, ...(tab === 'tax' ? styles.scopeBtnActive : {}) }}>
            <Percent size={15} style={{ marginRight: 6, verticalAlign: '-2px' }} />Pajak
          </button>
        </div>
      </div>
      {tab === 'warung' && <WarungInfo warungs={warungs} />}
      {tab === 'tax' && <TaxInfo warungs={warungs} />}
    </div>
  )
}

function WarungInfo({ warungs }) {
  return (
    <div style={styles.panel}>
      <h3 style={styles.panelTitle}>Daftar Warung</h3>
      <p style={styles.histHint}>Edit menu, harga, pegawai, dan pengaturan pajak akan tersedia di phase berikutnya.</p>
      {warungs.map((w) => (
        <div key={w.id} style={styles.dataRow}>
          <div style={{ flex: 1 }}>
            <div style={styles.dataName}>{w.name}</div>
            <div style={styles.dataMeta}>
              Pajak: {w.tax_enabled ? `aktif ${w.tax_rate}%` : 'nonaktif'} ·{' '}
              Pembulatan tunai: {w.cash_rounding ? 'aktif' : 'nonaktif'}
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}

function TaxInfo({ warungs }) {
  return (
    <div style={styles.panel}>
      <h3 style={styles.panelTitle}>Pengaturan Pajak per Warung</h3>
      <p style={styles.histHint}>Pajak dicatat terpisah dari keuntungan. Keuntungan = penjualan sebelum pajak − modal.</p>
      {warungs.map((w) => (
        <div key={w.id} style={styles.taxCard}>
          <div style={{ flex: 1 }}>
            <div style={styles.dataName}>{w.name}</div>
            <div style={styles.dataMeta}>
              {w.tax_enabled ? `Pajak aktif · ${w.tax_rate}%` : 'Pajak nonaktif'} ·{' '}
              Pembulatan: {w.cash_rounding ? 'aktif' : 'nonaktif'}
            </div>
          </div>
          <div style={{ ...styles.switch, ...(w.tax_enabled ? styles.switchOn : {}), cursor: 'default', opacity: 0.8 }}>
            <span style={{ ...styles.switchKnob, ...(w.tax_enabled ? styles.switchKnobOn : {}) }} />
          </div>
        </div>
      ))}
    </div>
  )
}

// ---- Global CSS + styles (identical to prototype) -----------------------
const globalCSS = `
  * { box-sizing: border-box; }
  @import url('https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,600;9..144,700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap');
  .menu-card:active { transform: scale(0.96); }
  .menu-card:hover { border-color: #b8531f !important; box-shadow: 0 6px 18px rgba(184,83,31,0.14); }
  .pay-btn:not(:disabled):active { transform: scale(0.98); }
  input[type=number]::-webkit-inner-spin-button { -webkit-appearance: none; }
  ::-webkit-scrollbar { width: 8px; }
  ::-webkit-scrollbar-thumb { background: rgba(0,0,0,0.15); border-radius: 4px; }
  @media (max-width: 760px) {
    .pos-wrap { flex-direction: column !important; }
    .order-panel { width: 100% !important; }
    .dash-cols, .admin-cols { grid-template-columns: 1fr !important; }
    .kpi-grid { grid-template-columns: 1fr 1fr !important; }
    .nav-label { display: none; }
    .menu-grid { grid-template-columns: repeat(auto-fill, minmax(130px,1fr)) !important; }
  }
  @media print {
    @page { size: 58mm auto; margin: 0; }
    body * { visibility: hidden; }
    .receipt-print, .receipt-print * { visibility: visible; }
    .receipt-print {
      position: absolute; left: 0; top: 0;
      width: 48mm !important; max-width: 48mm !important;
      padding: 2mm !important; margin: 0 !important;
      box-shadow: none !important; border-radius: 0 !important;
      background: #fff !important; color: #000 !important;
      font-size: 11px !important;
    }
    .receipt-print * { color: #000 !important; }
    .no-print { display: none !important; }
  }
`

const card = '#fffdf8'
const ink = '#2b2118'
const line = '#ece3d6'
const muted2 = '#9a8d78'

const styles = {
  app: { fontFamily: "'Plus Jakarta Sans', sans-serif", background: 'radial-gradient(140% 100% at 0% 0%, #fbf4e9 0%, #f4ead9 55%, #efe1cd 100%)', minHeight: '100vh', color: ink, display: 'flex', flexDirection: 'column' },
  loadWrap: { minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#f4ead9', fontFamily: 'system-ui, sans-serif' },
  loadText: { color: '#7a6b56', fontSize: 16 },
  loadError: { background: '#fbecec', border: '1px solid #f0c9c0', borderRadius: 12, padding: 20, maxWidth: 400, color: '#8a2b1f' },
  topbar: { display: 'flex', alignItems: 'center', gap: 12, padding: '12px 22px', background: 'rgba(255,253,248,0.85)', backdropFilter: 'blur(8px)', borderBottom: '1px solid ' + line, position: 'sticky', top: 0, zIndex: 20, flexWrap: 'wrap' },
  brand: { display: 'flex', alignItems: 'center', gap: 12, marginRight: 'auto' },
  logoMark: { width: 42, height: 42, borderRadius: 12, background: 'linear-gradient(145deg,#b8531f,#d97b2e)', color: '#fff', display: 'grid', placeItems: 'center', fontFamily: 'Fraunces, serif', fontWeight: 700, fontSize: 24, boxShadow: '0 4px 12px rgba(184,83,31,0.3)' },
  brandName: { fontFamily: 'Fraunces, serif', fontWeight: 700, fontSize: 19, lineHeight: 1 },
  brandSub: { fontSize: 11.5, opacity: 0.55, marginTop: 3, letterSpacing: 0.2 },
  warungSwitch: { display: 'flex', alignItems: 'center', gap: 8, background: card, border: '1px solid ' + line, borderRadius: 10, padding: '7px 12px' },
  select: { border: 'none', background: 'transparent', font: 'inherit', fontWeight: 600, fontSize: 14, outline: 'none', cursor: 'pointer', color: ink },
  shiftChip: { display: 'flex', alignItems: 'center', gap: 5, background: '#fff0e2', color: '#b8531f', border: '1px solid #f0c9c0', borderRadius: 999, padding: '5px 12px', fontSize: 12.5, fontWeight: 700 },
  liveChip: { marginLeft: 10, fontSize: 12, fontWeight: 700, color: '#1c7a3e', background: '#eef7f0', padding: '3px 10px', borderRadius: 999, verticalAlign: '3px' },
  nav: { display: 'flex', gap: 4, background: '#f1e7d8', padding: 4, borderRadius: 12 },
  navBtn: { display: 'flex', alignItems: 'center', gap: 7, border: 'none', background: 'transparent', padding: '9px 14px', borderRadius: 9, font: 'inherit', fontWeight: 600, fontSize: 14, cursor: 'pointer', color: '#7a6b56' },
  navBtnActive: { background: card, color: '#b8531f', boxShadow: '0 2px 6px rgba(0,0,0,0.06)' },
  posWrap: { display: 'flex', gap: 18, padding: 18, flex: 1, minHeight: 0, maxWidth: 1400, width: '100%', margin: '0 auto' },
  menuPanel: { flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 },
  catRow: { display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' },
  catBtn: { border: '1px solid ' + line, background: card, padding: '10px 20px', borderRadius: 999, font: 'inherit', fontWeight: 600, fontSize: 14, cursor: 'pointer', color: '#7a6b56' },
  catBtnActive: { background: '#2b2118', color: '#fff', borderColor: '#2b2118' },
  menuGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(165px, 1fr))', gap: 12, alignContent: 'start' },
  menuCard: { position: 'relative', textAlign: 'left', background: card, border: '1.5px solid ' + line, borderRadius: 16, padding: '16px 16px 18px', cursor: 'pointer', transition: 'all .15s ease', minHeight: 104, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', font: 'inherit' },
  menuCardName: { fontWeight: 600, fontSize: 15, lineHeight: 1.3, color: ink, paddingRight: 28 },
  menuCardPrice: { fontFamily: 'Fraunces, serif', fontWeight: 600, fontSize: 17, color: '#b8531f', marginTop: 8 },
  menuCardAdd: { position: 'absolute', top: 14, right: 14, width: 26, height: 26, borderRadius: 8, background: '#b8531f', color: '#fff', display: 'grid', placeItems: 'center' },
  orderPanel: { width: 380, flexShrink: 0, background: card, border: '1px solid ' + line, borderRadius: 18, display: 'flex', flexDirection: 'column', boxShadow: '0 10px 30px rgba(120,90,50,0.08)', overflow: 'hidden' },
  orderHead: { display: 'flex', alignItems: 'center', gap: 10, padding: '16px 20px', borderBottom: '1px solid ' + line, fontWeight: 700, fontSize: 16, fontFamily: 'Fraunces, serif' },
  orderCount: { marginLeft: 'auto', background: '#b8531f', color: '#fff', fontSize: 13, fontWeight: 700, padding: '2px 10px', borderRadius: 999, fontFamily: "'Plus Jakarta Sans',sans-serif" },
  cashierRow: { display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px 0' },
  cashierLabel: { fontSize: 13, fontWeight: 600, opacity: 0.55 },
  cashierSelect: { flex: 1, border: '1px solid ' + line, background: '#faf5ec', borderRadius: 9, padding: '8px 10px', font: 'inherit', fontWeight: 600, fontSize: 13.5, color: ink, outline: 'none', cursor: 'pointer' },
  typeRow: { display: 'flex', gap: 8, padding: '12px 16px 6px' },
  typeBtn: { flex: 1, border: '1px solid ' + line, background: '#faf5ec', padding: '10px', borderRadius: 10, font: 'inherit', fontWeight: 600, fontSize: 13.5, cursor: 'pointer', color: '#7a6b56' },
  typeBtnActive: { background: '#fff0e2', borderColor: '#b8531f', color: '#b8531f' },
  cartList: { flex: 1, overflowY: 'auto', padding: '8px 16px', minHeight: 140 },
  emptyCart: { height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, color: muted2, textAlign: 'center', fontSize: 14, opacity: 0.7, padding: 30 },
  cartItem: { display: 'flex', alignItems: 'center', gap: 10, padding: '11px 0', borderBottom: '1px solid #f3ece0' },
  cartName: { fontWeight: 600, fontSize: 14.5 },
  cartPrice: { fontSize: 12.5, opacity: 0.55, marginTop: 2 },
  qtyCtrl: { display: 'flex', alignItems: 'center', gap: 4, background: '#f6efe4', borderRadius: 9, padding: 3 },
  qtyBtn: { width: 28, height: 28, border: 'none', background: '#fff', borderRadius: 7, cursor: 'pointer', display: 'grid', placeItems: 'center', color: ink, boxShadow: '0 1px 2px rgba(0,0,0,0.06)' },
  qtyNum: { minWidth: 20, textAlign: 'center', fontWeight: 700, fontSize: 14 },
  trashBtn: { border: 'none', background: 'transparent', color: '#c0826b', cursor: 'pointer', padding: 4 },
  totalsBox: { padding: '14px 20px', borderTop: '1px solid ' + line, background: '#fffaf2' },
  totalRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 14, padding: '5px 0', color: '#6a5c48' },
  discInputWrap: { display: 'flex', alignItems: 'center', gap: 4, background: card, border: '1px solid ' + line, borderRadius: 8, padding: '4px 10px' },
  discInput: { width: 80, border: 'none', outline: 'none', font: 'inherit', fontWeight: 600, textAlign: 'right', background: 'transparent', color: ink },
  grandTotal: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 8, paddingTop: 10, borderTop: '1px dashed ' + line, fontFamily: 'Fraunces, serif', fontWeight: 700, fontSize: 22 },
  payBtn: { margin: 16, marginTop: 8, border: 'none', borderRadius: 14, background: 'linear-gradient(145deg,#1c7a3e,#23924b)', color: '#fff', padding: '16px', font: 'inherit', fontWeight: 700, fontSize: 16, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, boxShadow: '0 6px 16px rgba(28,122,62,0.3)', transition: 'transform .1s' },
  payBtnDisabled: { background: '#d8cfc0', color: '#fff', cursor: 'not-allowed', boxShadow: 'none' },
  modalOverlay: { position: 'fixed', inset: 0, background: 'rgba(43,33,24,0.45)', backdropFilter: 'blur(3px)', display: 'grid', placeItems: 'center', zIndex: 50, padding: 20, overflowY: 'auto' },
  modal: { background: card, borderRadius: 22, padding: 24, width: '100%', maxWidth: 420, boxShadow: '0 30px 60px rgba(0,0,0,0.25)', margin: 'auto' },
  modalHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontFamily: 'Fraunces, serif', fontWeight: 700, fontSize: 19, marginBottom: 16 },
  modalClose: { border: 'none', background: '#f1e7d8', borderRadius: 9, width: 34, height: 34, display: 'grid', placeItems: 'center', cursor: 'pointer', color: ink },
  modalTotal: { display: 'flex', flexDirection: 'column', gap: 4, background: '#fff0e2', borderRadius: 14, padding: '16px 18px', marginBottom: 16 },
  modalTotalNum: { fontFamily: 'Fraunces, serif', fontWeight: 700, fontSize: 30, color: '#b8531f' },
  roundNote: { fontSize: 12, opacity: 0.6, marginTop: 4, fontWeight: 500 },
  roundingBar: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', background: '#fffaf2', border: '1px solid ' + line, borderRadius: 12, padding: '11px 16px', marginBottom: 16, fontSize: 13, color: '#6a5c48', marginTop: -2 },
  methodRow: { display: 'flex', gap: 8, marginBottom: 16 },
  methodBtn: { flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, border: '1.5px solid ' + line, background: '#faf5ec', padding: '13px', borderRadius: 12, font: 'inherit', fontWeight: 700, fontSize: 14.5, cursor: 'pointer', color: '#7a6b56' },
  methodBtnActive: { background: '#fff0e2', borderColor: '#b8531f', color: '#b8531f' },
  modalLabel: { fontSize: 13, fontWeight: 600, opacity: 0.6, display: 'block', marginBottom: 8 },
  cashInputWrap: { display: 'flex', alignItems: 'center', gap: 8, border: '1.5px solid ' + line, borderRadius: 12, padding: '12px 16px', fontSize: 22, fontWeight: 700 },
  cashInput: { flex: 1, border: 'none', outline: 'none', font: 'inherit', fontWeight: 700, background: 'transparent', color: ink },
  quickRow: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  quickBtn: { border: '1px solid ' + line, background: '#faf5ec', borderRadius: 9, padding: '8px 14px', font: 'inherit', fontWeight: 600, fontSize: 13, cursor: 'pointer', color: '#7a6b56' },
  changeBox: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 18, padding: '14px 18px', background: '#f6efe4', borderRadius: 12, fontSize: 16, fontWeight: 600 },
  qrisBox: { textAlign: 'center', padding: '6px 0' },
  qrisFrame: { width: 150, height: 150, margin: '0 auto 14px', border: '2px dashed #c9b79c', borderRadius: 16, display: 'grid', placeItems: 'center', color: '#b8531f', background: '#fffaf2' },
  qrisText: { fontSize: 14, fontWeight: 600, margin: '0 0 6px' },
  qrisNote: { fontSize: 12, opacity: 0.5, lineHeight: 1.4, margin: 0 },
  receipt: { background: '#fffefb', borderRadius: 18, padding: '26px 24px', width: '100%', maxWidth: 360, boxShadow: '0 30px 60px rgba(0,0,0,0.28)', margin: 'auto' },
  receiptTop: { textAlign: 'center' },
  receiptCheck: { width: 48, height: 48, borderRadius: '50%', background: '#eef7f0', color: '#1c7a3e', display: 'grid', placeItems: 'center', margin: '0 auto 12px' },
  receiptName: { fontFamily: 'Fraunces, serif', fontWeight: 700, fontSize: 20 },
  receiptMeta: { fontSize: 12, opacity: 0.6, marginTop: 6, lineHeight: 1.5 },
  receiptDivider: { borderTop: '1.5px dashed #ddd0bd', margin: '16px 0' },
  receiptItems: { display: 'flex', flexDirection: 'column', gap: 10 },
  receiptItemRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 },
  receiptItemName: { fontWeight: 600, fontSize: 14 },
  receiptItemSub: { fontSize: 12, opacity: 0.5, marginTop: 1 },
  receiptItemAmt: { fontWeight: 600, fontSize: 14, whiteSpace: 'nowrap' },
  receiptTotals: { display: 'flex', flexDirection: 'column', gap: 7 },
  receiptLine: { display: 'flex', justifyContent: 'space-between', fontSize: 13.5, color: '#6a5c48' },
  receiptGrand: { display: 'flex', justifyContent: 'space-between', fontFamily: 'Fraunces, serif', fontWeight: 700, fontSize: 19, color: ink, padding: '4px 0' },
  receiptThanks: { textAlign: 'center', fontSize: 13, opacity: 0.6, margin: '18px 0 4px', fontStyle: 'italic' },
  receiptBtns: { display: 'flex', gap: 8, marginTop: 18 },
  dashWrap: { padding: 22, maxWidth: 1300, width: '100%', margin: '0 auto' },
  dashHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 22, flexWrap: 'wrap', gap: 14 },
  dashTitle: { fontFamily: 'Fraunces, serif', fontWeight: 700, fontSize: 28, margin: 0 },
  dashDate: { opacity: 0.55, fontSize: 14, margin: '6px 0 0', textTransform: 'capitalize' },
  headControls: { display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-end' },
  scopeSwitch: { display: 'flex', gap: 4, background: '#f1e7d8', padding: 4, borderRadius: 11 },
  scopeBtn: { border: 'none', background: 'transparent', padding: '9px 16px', borderRadius: 8, font: 'inherit', fontWeight: 600, fontSize: 13.5, cursor: 'pointer', color: '#7a6b56' },
  scopeBtnActive: { background: card, color: '#b8531f', boxShadow: '0 2px 5px rgba(0,0,0,0.06)' },
  dayNav: { display: 'flex', alignItems: 'center', gap: 6 },
  dayNavBtn: { border: '1px solid ' + line, background: card, borderRadius: 8, padding: '7px 12px', font: 'inherit', fontWeight: 600, fontSize: 12.5, cursor: 'pointer', color: '#7a6b56' },
  dayNavBtnDisabled: { opacity: 0.4, cursor: 'not-allowed' },
  dayNavLabel: { display: 'flex', alignItems: 'center', gap: 5, fontSize: 12.5, fontWeight: 700, color: '#b8531f', minWidth: 70, justifyContent: 'center' },
  kpiGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14, marginBottom: 16 },
  kpiCard: { background: card, border: '1px solid ' + line, borderRadius: 18, padding: 18, boxShadow: '0 6px 18px rgba(120,90,50,0.06)' },
  kpiIcon: { width: 40, height: 40, borderRadius: 11, display: 'grid', placeItems: 'center', marginBottom: 12 },
  kpiLabel: { fontSize: 13, fontWeight: 600, opacity: 0.55 },
  kpiValue: { fontFamily: 'Fraunces, serif', fontWeight: 700, fontSize: 24, marginTop: 4 },
  kpiSub: { fontSize: 12.5, opacity: 0.5, marginTop: 4, fontWeight: 500 },
  kpiDelta: { display: 'flex', alignItems: 'center', gap: 4, fontSize: 12.5, fontWeight: 700, marginTop: 8 },
  kpiDeltaLbl: { opacity: 0.6, fontWeight: 500 },
  payMixRow: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 14, marginBottom: 16 },
  payMixCard: { background: card, border: '1px solid ' + line, borderRadius: 16, padding: 16, display: 'flex', alignItems: 'center', gap: 14, boxShadow: '0 6px 18px rgba(120,90,50,0.06)' },
  payMixVal: { fontFamily: 'Fraunces, serif', fontWeight: 700, fontSize: 20, marginTop: 2 },
  trendChart: { display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 8, height: 170, paddingTop: 10 },
  trendCol: { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 },
  trendBarWrap: { height: 124, display: 'flex', alignItems: 'flex-end', width: '100%', justifyContent: 'center' },
  trendBar: { width: '70%', maxWidth: 34, borderRadius: '6px 6px 0 0', transition: 'height .3s ease' },
  trendLabel: { fontSize: 12, textTransform: 'capitalize' },
  trendVal: { fontSize: 11, opacity: 0.5, fontWeight: 600 },
  dashCols: { display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: 16 },
  reconCols: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 },
  panel: { background: card, border: '1px solid ' + line, borderRadius: 18, padding: 20, boxShadow: '0 6px 18px rgba(120,90,50,0.06)' },
  panelTitle: { fontFamily: 'Fraunces, serif', fontWeight: 700, fontSize: 18, margin: '0 0 16px' },
  muted: { opacity: 0.5, fontSize: 14 },
  itemRow: { marginBottom: 16 },
  itemBarLabel: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 },
  itemName: { fontWeight: 600, fontSize: 14.5 },
  itemQty: { fontSize: 12.5, opacity: 0.55, fontWeight: 600 },
  barTrack: { height: 8, background: '#f1e7d8', borderRadius: 999, overflow: 'hidden' },
  barFill: { height: '100%', background: 'linear-gradient(90deg,#d97b2e,#b8531f)', borderRadius: 999 },
  itemMoney: { display: 'flex', justifyContent: 'space-between', marginTop: 5, fontSize: 13 },
  itemProfit: { color: '#1c7a3e', fontWeight: 600 },
  txList: { display: 'flex', flexDirection: 'column' },
  txRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '11px 0', borderBottom: '1px solid #f3ece0', gap: 12 },
  txItems: { fontWeight: 600, fontSize: 14, lineHeight: 1.3 },
  txMeta: { fontSize: 12, opacity: 0.5, marginTop: 3 },
  txTotal: { fontFamily: 'Fraunces, serif', fontWeight: 700, fontSize: 16, color: '#b8531f', whiteSpace: 'nowrap' },
  field2: { display: 'flex', alignItems: 'center', gap: 8, border: '1.5px solid ' + line, borderRadius: 12, padding: '12px 16px', fontSize: 18, fontWeight: 700, background: '#faf5ec', marginBottom: 4 },
  field2Input: { flex: 1, border: 'none', outline: 'none', font: 'inherit', fontWeight: 700, background: 'transparent', color: ink },
  reconSummary: { background: '#fffaf2', border: '1px solid ' + line, borderRadius: 12, padding: '14px 16px', margin: '14px 0 18px' },
  reconLine: { display: 'flex', justifyContent: 'space-between', fontSize: 14, padding: '4px 0', color: '#6a5c48' },
  reconExpected: { display: 'flex', justifyContent: 'space-between', marginTop: 8, paddingTop: 10, borderTop: '1px dashed ' + line, fontFamily: 'Fraunces, serif', fontWeight: 700, fontSize: 18 },
  reconResult: { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '16px', borderRadius: 12, fontSize: 16, fontWeight: 700, marginTop: 16, textAlign: 'center' },
  reconHint: { fontSize: 12, opacity: 0.5, marginTop: 10, lineHeight: 1.4 },
  shiftStaffRow: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 16 },
  staffChip: { background: '#fff0e2', color: '#b8531f', fontSize: 12.5, fontWeight: 600, padding: '4px 12px', borderRadius: 999 },
  reconStats: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 16 },
  reconStat: { background: '#fffaf2', border: '1px solid ' + line, borderRadius: 11, padding: '11px 14px' },
  reconStatLbl: { fontSize: 12, opacity: 0.55, fontWeight: 600, display: 'block' },
  reconStatVal: { fontFamily: 'Fraunces, serif', fontWeight: 700, fontSize: 17, marginTop: 3, display: 'block' },
  lockWrap: { flex: 1, display: 'grid', placeItems: 'center', padding: 40 },
  lockCard: { background: card, border: '1px solid ' + line, borderRadius: 22, padding: '36px 32px', width: '100%', maxWidth: 360, textAlign: 'center', boxShadow: '0 16px 40px rgba(120,90,50,0.12)' },
  lockIcon: { width: 56, height: 56, borderRadius: 16, background: '#fff0e2', color: '#b8531f', display: 'grid', placeItems: 'center', margin: '0 auto 16px' },
  lockTitle: { fontFamily: 'Fraunces, serif', fontWeight: 700, fontSize: 22, margin: '0 0 6px' },
  lockSub: { fontSize: 13.5, opacity: 0.6, margin: '0 0 20px', lineHeight: 1.4 },
  pinInput: { width: '100%', border: '1.5px solid ' + line, borderRadius: 12, padding: '14px', fontSize: 24, textAlign: 'center', letterSpacing: 8, outline: 'none', font: 'inherit', fontWeight: 700, color: ink, background: '#faf5ec' },
  pinErr: { color: '#c0392b', fontSize: 13, fontWeight: 600, marginTop: 10 },
  lockBtn: { width: '100%', marginTop: 16, border: 'none', borderRadius: 12, background: 'linear-gradient(145deg,#b8531f,#d97b2e)', color: '#fff', padding: '14px', font: 'inherit', fontWeight: 700, fontSize: 15, cursor: 'pointer', boxShadow: '0 6px 16px rgba(184,83,31,0.3)' },
  lockHint: { fontSize: 12, opacity: 0.45, marginTop: 16 },
  adminCols: { display: 'grid', gridTemplateColumns: 'minmax(280px, 360px) 1fr', gap: 16, alignItems: 'start' },
  fieldLabel: { fontSize: 12.5, fontWeight: 600, opacity: 0.6, display: 'block', margin: '12px 0 6px' },
  field: { width: '100%', border: '1.5px solid ' + line, borderRadius: 10, padding: '11px 12px', font: 'inherit', fontSize: 14, fontWeight: 500, color: ink, background: '#faf5ec', outline: 'none' },
  fieldRow: { display: 'flex', gap: 10 },
  primaryBtn: { flex: 1, border: 'none', borderRadius: 11, background: 'linear-gradient(145deg,#b8531f,#d97b2e)', color: '#fff', padding: '13px', font: 'inherit', fontWeight: 700, fontSize: 14.5, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, boxShadow: '0 5px 14px rgba(184,83,31,0.28)' },
  ghostBtn: { border: '1px solid ' + line, borderRadius: 11, background: card, color: '#7a6b56', padding: '13px 20px', font: 'inherit', fontWeight: 600, fontSize: 14.5, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 },
  catHeader: { fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: '#b8531f', marginBottom: 8, opacity: 0.8 },
  dataRow: { display: 'flex', alignItems: 'center', gap: 12, padding: '11px 0', borderBottom: '1px solid #f3ece0' },
  dataName: { fontWeight: 600, fontSize: 14.5 },
  dataMeta: { fontSize: 12.5, opacity: 0.55, marginTop: 2 },
  iconBtn: { border: '1px solid ' + line, background: card, borderRadius: 9, width: 34, height: 34, display: 'grid', placeItems: 'center', cursor: 'pointer', color: ink, flexShrink: 0 },
  historyBtn: { marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 5, border: '1px solid ' + line, background: '#faf5ec', borderRadius: 8, padding: '6px 11px', font: 'inherit', fontWeight: 600, fontSize: 12.5, cursor: 'pointer', color: '#7a6b56', fontFamily: "'Plus Jakarta Sans',sans-serif" },
  txVoided: { textDecoration: 'line-through', opacity: 0.6 },
  voidBadge: { marginLeft: 8, fontSize: 10, fontWeight: 700, letterSpacing: 0.5, color: '#c0392b', background: '#fbecec', padding: '2px 7px', borderRadius: 999, verticalAlign: '1px', textDecoration: 'none', display: 'inline-block' },
  histHint: { fontSize: 13, opacity: 0.55, margin: '0 0 14px' },
  histList: { display: 'flex', flexDirection: 'column', maxHeight: '55vh', overflowY: 'auto' },
  histRow: { display: 'flex', alignItems: 'center', gap: 12, padding: '12px 0', borderBottom: '1px solid #f3ece0' },
  histItems: { fontWeight: 600, fontSize: 14, lineHeight: 1.35 },
  histMeta: { fontSize: 12, opacity: 0.6, marginTop: 3 },
  histActions: { display: 'flex', gap: 6, flexShrink: 0 },
  voidReason: { fontSize: 11.5, color: '#c0392b', marginTop: 3, fontStyle: 'italic' },
  voidSummary: { background: '#fff0e2', borderRadius: 12, padding: '14px 16px', marginBottom: 16 },
  voidTotal: { fontFamily: 'Fraunces, serif', fontWeight: 700, fontSize: 18, color: '#b8531f', marginTop: 4 },
  reasonRow: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  reasonBtn: { border: '1px solid ' + line, background: '#faf5ec', borderRadius: 9, padding: '9px 14px', font: 'inherit', fontWeight: 600, fontSize: 13, cursor: 'pointer', color: '#7a6b56' },
  reasonBtnActive: { background: '#fff0e2', borderColor: '#b8531f', color: '#b8531f' },
  voidWarn: { fontSize: 12, opacity: 0.6, lineHeight: 1.45, marginBottom: 8, background: '#faf5ec', padding: '10px 12px', borderRadius: 9 },
  dangerBtn: { flex: 1, border: 'none', borderRadius: 11, background: 'linear-gradient(145deg,#c0392b,#d65a4c)', color: '#fff', padding: '13px', font: 'inherit', fontWeight: 700, fontSize: 14.5, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, boxShadow: '0 5px 14px rgba(192,57,43,0.28)' },
  taxToggle: { display: 'flex', alignItems: 'center', gap: 8, border: 'none', background: 'transparent', font: 'inherit', fontSize: 14, fontWeight: 600, color: '#6a5c48', cursor: 'pointer', padding: 0 },
  taxCheck: { width: 18, height: 18, borderRadius: 5, border: '1.5px solid #cbbfa9', display: 'grid', placeItems: 'center', color: '#fff', background: '#fff' },
  taxCheckOn: { background: '#b8531f', borderColor: '#b8531f' },
  taxCard: { display: 'flex', alignItems: 'center', gap: 14, padding: '16px 0', borderBottom: '1px solid #f3ece0' },
  switch: { width: 48, height: 28, borderRadius: 999, border: 'none', background: '#d8cfc0', position: 'relative', cursor: 'pointer', flexShrink: 0, transition: 'background .2s', padding: 0 },
  switchOn: { background: '#1c7a3e' },
  switchKnob: { position: 'absolute', top: 3, left: 3, width: 22, height: 22, borderRadius: '50%', background: '#fff', transition: 'left .2s', boxShadow: '0 1px 3px rgba(0,0,0,0.2)' },
  switchKnobOn: { left: 23 },
}
