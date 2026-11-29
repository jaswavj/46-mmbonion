import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import { billingApi } from '../../../api/billing/billing-api-service';
import { creditApi, creditData, creditError } from '../../../api/credit/credit-api-service';
import { handleThermalDispatch } from '../../../api/billing/local-print-agent';
import ListPagination, { DEFAULT_PAGE_SIZE, normalizePage } from '../../components/ListPagination';
import { downloadBillCard, openBillWhatsApp } from '../../components/whatsAppBill';
import { routerPathNames } from '../../../routes/routerPathNames';
import { useBillDetail } from '../account-reports/BillDetailModal';
import { n2 } from '../account-reports/reportHelpers';
import '../master/Master.css';
import '../credit/Credit.css';
import './Bills.css';

type BillRow = {
  billId: number;
  billDisplay: string;
  customerName: string;
  customerPhone: string;
  customerId?: number;
  date: string;
  time: string;
  payable: number;
  paid?: number;
  balance?: number;
  cashPaid?: number;
  bankPaid?: number;
  paymentMode: number;
  isTaxBill: number;
  stateLabel: string;
  exchanged?: boolean;
  returned?: boolean;
  exchPoint?: number;
};

type Summary = { count: number; payable: number; paid: number; balance: number };
type DueParty = { id: number; name: string; phone: string; balance: number };

const emptySummary: Summary = { count: 0, payable: 0, paid: 0, balance: 0 };

const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const monthStart = () => localDate(new Date(new Date().getFullYear(), new Date().getMonth(), 1));

const inr = (n?: number) =>
  `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const payLabel = (mode: number) => (mode === 2 ? 'Bank' : mode === 3 ? 'Mixed' : 'Cash');

const BillsPage: React.FC = () => {
  const navigate = useNavigate();
  const { openBill, billModal } = useBillDetail();
  const today = localDate();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [billNo, setBillNo] = useState('');
  const [customer, setCustomer] = useState('');
  const [phone, setPhone] = useState('');
  const [paymentMode, setPaymentMode] = useState('0');
  const [rows, setRows] = useState<BillRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [summary, setSummary] = useState<Summary>(emptySummary);
  const [loading, setLoading] = useState(false);
  const [dues, setDues] = useState<DueParty[]>([]);
  const [dueTerm, setDueTerm] = useState('');
  const [dueId, setDueId] = useState(0);
  const [dueOpen, setDueOpen] = useState(false);
  const [busyId, setBusyId] = useState('');

  const loadDues = async () => {
    try {
      const data = creditData<{ dueList: DueParty[] }>(await creditApi.customerSummary());
      setDues(data.dueList || []);
    } catch (err) {
      toast.error(creditError(err, 'Could not load due customers'));
    }
  };

  const load = async (p = 0, override?: Partial<{
    from: string; to: string; billNo: string; customer: string; phone: string;
    customerId: number; paymentMode: string;
  }>) => {
    const f = {
      from: override?.from ?? from,
      to: override?.to ?? to,
      billNo: override?.billNo ?? billNo,
      customer: override?.customer ?? customer,
      phone: override?.phone ?? phone,
      customerId: override?.customerId ?? dueId,
      paymentMode: override?.paymentMode ?? paymentMode,
    };
    setLoading(true);
    try {
      const res: any = await billingApi.searchBills({
        from: f.from,
        to: f.to,
        billNo: f.billNo.trim() || undefined,
        customer: f.customerId ? undefined : f.customer.trim() || undefined,
        phone: f.customerId ? undefined : f.phone.trim() || undefined,
        customerId: f.customerId || undefined,
        paymentMode: Number(f.paymentMode),
        page: p,
        size: DEFAULT_PAGE_SIZE,
      });
      if (!res?.success) throw new Error(res?.data?.error || 'Could not load bills');
      const pg = normalizePage<BillRow>(res.data?.bills);
      setRows(pg.items);
      setTotal(pg.total);
      setPage(pg.page);
      setSummary({ ...emptySummary, ...(res.data?.summary || {}) });
    } catch (err: any) {
      toast.error(err?.response?.data?.data?.error || err?.message || 'Could not load bills');
      setRows([]);
      setTotal(0);
      setSummary(emptySummary);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(0);
    loadDues();
  }, []);

  useEffect(() => {
    if (!dueOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDueOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dueOpen]);

  const search = () => load(0);
  const reset = () => {
    setFrom(today);
    setTo(today);
    setBillNo('');
    setCustomer('');
    setPhone('');
    setPaymentMode('0');
    setDueId(0);
    void load(0, {
      from: today, to: today, billNo: '', customer: '', phone: '', customerId: 0,
      paymentMode: '0',
    });
  };

  const applyDates = (nextFrom: string, nextTo: string) => {
    setFrom(nextFrom);
    setTo(nextTo);
    void load(0, { from: nextFrom, to: nextTo });
  };

  const pickDue = (row: DueParty) => {
    const name = row.name || '';
    const mobile = row.phone && row.phone !== '-' ? row.phone : '';
    setDueId(row.id);
    setCustomer(name);
    setPhone(mobile);
    setBillNo('');
    setDueOpen(false);
    void load(0, { customer: name, phone: mobile, billNo: '', customerId: row.id });
  };

  const printBill = async (billDisplay: string) => {
    try {
      const res: any = await billingApi.dispatchPrint(billDisplay);
      const result = await handleThermalDispatch(res, (no) => {
        navigate(`/app/billing/print/${encodeURIComponent(no || billDisplay)}`);
      });
      if (result === 'printed' || result === 'local') toast.success('Receipt printed');
    } catch (err: any) {
      toast.error(err?.response?.data?.data?.error || err?.message || 'Print failed');
    }
  };

  const shareWhatsApp = async (row: BillRow) => {
    setBusyId(`${row.billDisplay}-wa`);
    try {
      await openBillWhatsApp(row, { downloadCard: true });
    } catch {
      toast.error('Could not open WhatsApp');
    } finally {
      setBusyId('');
    }
  };

  const saveCard = async (row: BillRow) => {
    setBusyId(`${row.billDisplay}-card`);
    try {
      const res: any = await billingApi.printBill(row.billDisplay);
      if (!res?.success || !res.data) throw new Error('Bill not found');
      await downloadBillCard({ ...res.data, ...row });
      toast.success('Bill card downloaded');
    } catch (err: any) {
      toast.error(err?.message || 'Could not download card');
    } finally {
      setBusyId('');
    }
  };

  const dueFiltered = useMemo(() => {
    const q = dueTerm.trim().toLowerCase();
    if (!q) return dues;
    return dues.filter((d) =>
      `${d.name} ${d.phone}`.toLowerCase().includes(q)
    );
  }, [dues, dueTerm]);

  const dueTotal = dues.reduce((s, d) => s + Number(d.balance || 0), 0);

  return (
    <div className="mst-page bl-page">
      <h2 className="mst-title"><i className="fas fa-receipt" /> Bills</h2>

      <div className="mst-card no-print" style={{ marginBottom: 12 }}>
        <div className="mst-card-b bl-filters">
          <div className="mst-fg">
            <label>From Date</label>
            <input className="mst-inp" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="mst-fg">
            <label>To Date</label>
            <input className="mst-inp" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="mst-fg">
            <label>Bill No</label>
            <input className="mst-inp" value={billNo} placeholder="Invoice #" onChange={(e) => setBillNo(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} />
          </div>
          <div className="mst-fg">
            <label>Customer</label>
            <input className="mst-inp" value={customer} placeholder="Name" onChange={(e) => { setCustomer(e.target.value); setDueId(0); }} onKeyDown={(e) => e.key === 'Enter' && search()} />
          </div>
          <div className="mst-fg">
            <label>Phone</label>
            <input className="mst-inp" value={phone} placeholder="Mobile" onChange={(e) => setPhone(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} />
          </div>
          <div className="mst-fg">
            <label>Payment</label>
            <select className="mst-sel" value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)}>
              <option value="0">All modes</option>
              <option value="1">Cash</option>
              <option value="2">Bank</option>
              <option value="3">Mixed</option>
            </select>
          </div>
          <div className="bl-acts">
            <button className="mst-btn mst-btn-primary" type="button" disabled={loading} onClick={search}>
              {loading ? 'Loading…' : 'Search'}
            </button>
            <button className="mst-btn mst-btn-outline" type="button" onClick={reset}>Reset</button>
            <button className="mst-btn bl-due-btn" type="button" onClick={() => setDueOpen(true)}>
              <i className="fas fa-exclamation-circle" /> Due customers
              {dues.length > 0 ? <span className="bl-due-count">{dues.length}</span> : null}
            </button>
            <div className="bl-quick">
              <button className="mst-btn mst-btn-outline" type="button" onClick={() => applyDates(today, today)}>Today</button>
              <button className="mst-btn mst-btn-outline" type="button" onClick={() => applyDates(monthStart(), today)}>This month</button>
            </div>
          </div>
        </div>
      </div>

      {rows && (
        <>
          <div className="bl-stats no-print">
            <div className="mst-card bl-stat">
              <div className="bl-stat-l">Bills</div>
              <div className="bl-stat-v">{summary.count}</div>
            </div>
            <div className="mst-card bl-stat">
              <div className="bl-stat-l">Payable</div>
              <div className="bl-stat-v">{inr(summary.payable)}</div>
            </div>
            <div className="mst-card bl-stat">
              <div className="bl-stat-l">Paid</div>
              <div className="bl-stat-v">{inr(summary.paid)}</div>
            </div>
            <div className="mst-card bl-stat">
              <div className="bl-stat-l">Due</div>
              <div className="bl-stat-v due">{inr(summary.balance)}</div>
            </div>
          </div>

          <div className="mst-card">
              <div className="mst-card-h">
                <span>Bills {from} — {to}</span>
                <span className="mst-note">{total} found</span>
              </div>
              <div className="mst-table-wrap">
                <table className="mst-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Bill No</th>
                      <th>Customer</th>
                      <th>Phone</th>
                      <th className="num">Payable</th>
                      <th className="num">Paid</th>
                      <th className="num">Balance</th>
                      <th>Mode</th>
                      <th>Date</th>
                      <th>Time</th>
                      <th className="no-print">Share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.length === 0 && (
                      <tr><td colSpan={11} className="mst-empty">No bills found for this search.</td></tr>
                    )}
                    {rows.map((row, i) => (
                      <tr key={row.billId} className="mst-click-row" onClick={() => openBill(row.billDisplay)}>
                        <td>{page * DEFAULT_PAGE_SIZE + i + 1}</td>
                        <td>
                          <strong>{row.billDisplay}</strong>
                          <div className="mst-note" style={{ display: 'flex', gap: 4, marginTop: 4, flexWrap: 'wrap' }}>
                            {row.isTaxBill === 1 && <span className="bl-chip gst">GST</span>}
                            {Number(row.balance) > 0 && <span className="bl-chip due">Due</span>}
                            {row.exchanged && <span className="bl-chip">Exchanged</span>}
                            {row.returned && <span className="bl-chip">Returned</span>}
                          </div>
                        </td>
                        <td>{row.customerName || 'Walk-in'}</td>
                        <td>{row.customerPhone || '-'}</td>
                        <td className="num">{n2(row.payable)}</td>
                        <td className="num">{n2(row.paid)}</td>
                        <td className={`num ${Number(row.balance) > 0 ? 'bl-bal' : ''}`}>{n2(row.balance)}</td>
                        <td>{payLabel(row.paymentMode)}</td>
                        <td>{row.date}</td>
                        <td>{row.time}</td>
                        <td className="no-print" onClick={(e) => e.stopPropagation()}>
                          <div className="bl-row-acts">
                            <button className="bl-ico wa" type="button" title="WhatsApp + card" disabled={busyId === `${row.billDisplay}-wa`} onClick={() => shareWhatsApp(row)}>
                              <i className="fab fa-whatsapp" />
                            </button>
                            <button className="bl-ico card" type="button" title="Download card" disabled={busyId === `${row.billDisplay}-card`} onClick={() => saveCard(row)}>
                              <i className="fas fa-download" />
                            </button>
                            <button className="bl-ico" type="button" title="Print" onClick={() => printBill(row.billDisplay)}>
                              <i className="fas fa-print" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ListPagination page={page} size={DEFAULT_PAGE_SIZE} total={total} onChange={(p) => load(p)} />
            </div>
        </>
      )}

      {dueOpen && (
        <div className="crd-modal" onClick={() => setDueOpen(false)}>
          <div className="crd-modal-box bl-due-pop" onClick={(e) => e.stopPropagation()}>
            <div className="crd-modal-h">
              <div>
                <div style={{ fontWeight: 800 }}>
                  <i className="fas fa-exclamation-circle" style={{ color: '#dc2626', marginRight: 8 }} />
                  Due customers
                </div>
                <div className="mst-note" style={{ marginTop: 2 }}>
                  {dues.length} customer{dues.length !== 1 ? 's' : ''} · Total {inr(dueTotal)}
                </div>
              </div>
              <button className="mst-icon-btn" type="button" onClick={() => setDueOpen(false)}>&times;</button>
            </div>
            <div className="mst-card-b" style={{ paddingBottom: 8 }}>
              <input
                className="mst-inp"
                autoFocus
                placeholder="Search name or phone"
                value={dueTerm}
                onChange={(e) => setDueTerm(e.target.value)}
              />
            </div>
            <div className="crd-modal-body">
              <table className="mst-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Customer</th>
                    <th>Phone</th>
                    <th className="num">Due</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {dueFiltered.length === 0 && (
                    <tr><td colSpan={5} className="mst-empty">No due customers.</td></tr>
                  )}
                  {dueFiltered.map((row, i) => (
                    <tr
                      key={row.id}
                      className={`crd-due-row${dueId === row.id ? ' on' : ''}`}
                      onClick={() => pickDue(row)}
                    >
                      <td>{i + 1}</td>
                      <td style={{ fontWeight: 700 }}>{row.name}</td>
                      <td>{row.phone && row.phone !== '-' ? row.phone : '—'}</td>
                      <td className="num" style={{ color: '#dc2626', fontWeight: 800 }}>{inr(row.balance)}</td>
                      <td>
                        <button
                          className="bl-ico"
                          type="button"
                          title="Open ledger"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDueOpen(false);
                            navigate(`${routerPathNames.credit.customerBalance}?id=${row.id}`);
                          }}
                        >
                          <i className="fas fa-book" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      {billModal}
    </div>
  );
};

export default BillsPage;
