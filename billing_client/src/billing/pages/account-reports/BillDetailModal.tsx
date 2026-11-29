import React, { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { billingApi } from '../../../api/billing/billing-api-service';
import { downloadBillCard, openBillWhatsApp } from '../../components/whatsAppBill';
import './BillDetail.css';

type Line = {
  code?: string; name: string; categoryName?: string; hsn?: string; unitName?: string;
  qty: number; price: number; discount: number; total: number; gst: number;
  isExchanged?: number;
};
type Pay = { date: string; mode: string; method: string; paid: number; balance: number };
type Bill = {
  billDisplay: string; customerName?: string; customerPhone?: string; customerAddress?: string; customerGstin?: string;
  date: string; time: string; priceTotal: number; productDiscount: number; extraDiscount: number;
  exchangePointUsed?: number;
  payable: number; paid: number; balance: number; oldBalance?: number; finalBalance?: number;
  cashPaid?: number; bankPaid?: number; paymentMode?: number; isTaxBill?: number;
  exchanged?: boolean; returned?: boolean;
  companyName?: string; companyAddress?: string; companyGstin?: string;
  items: Line[]; payments: Pay[];
};

const money = (v?: number) =>
  `₹${Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const n2 = (v?: number) => Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const hasVal = (v?: string) => !!v && v !== '-';

const lineStatus = (v?: number) => (v === 1 ? 'Exchanged' : v === 2 ? 'Returned' : 'Sale');

const billStatus = (bill: Bill) => {
  if (bill.exchanged && bill.returned) return 'Exchanged / Returned';
  if (bill.exchanged) return 'Exchanged';
  if (bill.returned) return 'Returned';
  return '';
};

const payLabel = (mode?: number) => (mode === 2 ? 'Bank' : mode === 3 ? 'Cash & Bank' : 'Cash');

const fmtWhen = (date?: string, time?: string) => {
  const d = String(date || '').slice(0, 10);
  const dt = d ? new Date(`${d}T00:00:00`) : null;
  const day = dt && !Number.isNaN(dt.getTime())
    ? dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
    : date || '';
  const parts = String(time || '').split(':');
  if (parts.length < 2) return day;
  let h = Number(parts[0]);
  if (!Number.isFinite(h)) return `${day} ${time}`;
  const ampm = h >= 12 ? 'pm' : 'am';
  h = h % 12 || 12;
  return `${day} · ${h}:${parts[1]} ${ampm}`;
};

type Props = { billNo: string; onClose: () => void };

const BillDetailModal: React.FC<Props> = ({ billNo, onClose }) => {
  const [bill, setBill] = useState<Bill | null>(null);

  useEffect(() => {
    let live = true;
    billingApi.printBill(billNo).then((res: any) => {
      if (!live) return;
      if (res?.success && res.data) setBill(res.data);
      else {
        toast.error('Bill not found');
        onClose();
      }
    }).catch(() => {
      if (!live) return;
      toast.error('Could not load bill details');
      onClose();
    });
    return () => { live = false; };
  }, [billNo]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const share = () => {
    if (!bill) return;
    void openBillWhatsApp({
      billDisplay: bill.billDisplay,
      customerName: bill.customerName,
      customerPhone: bill.customerPhone,
      payable: bill.payable,
      exchPoint: bill.exchangePointUsed,
      date: bill.date,
      time: bill.time,
    }, { downloadCard: true }).catch(() => toast.error('Could not open WhatsApp'));
  };

  const card = () => {
    if (!bill) return;
    void downloadBillCard(bill)
      .then(() => toast.success('Bill card downloaded'))
      .catch(() => toast.error('Could not download card'));
  };

  const status = bill ? billStatus(bill) : '';
  const due = Number(bill?.balance || 0) > 0;
  const finalDue = Number(bill?.finalBalance || 0);

  return (
    <div className="bd-back" onClick={onClose}>
      <div className="bd-modal" onClick={(e) => e.stopPropagation()}>
        <header className="bd-head">
          <div>
            <p className="bd-kicker">{bill?.isTaxBill === 1 ? 'Tax invoice' : 'Sales invoice'}</p>
            <h3 className="bd-title">#{bill?.billDisplay || billNo}</h3>
            <div className="bd-shop">
              {bill?.companyName || 'Loading…'}
              {bill ? ` · ${fmtWhen(bill.date, bill.time)}` : ''}
              {hasVal(bill?.companyGstin) ? ` · GSTIN ${bill?.companyGstin}` : ''}
            </div>
          </div>
          <div className="bd-acts">
            {bill && (
              <>
                <button className="bd-btn wa" type="button" onClick={share}>
                  <i className="fab fa-whatsapp" /> WhatsApp
                </button>
                <button className="bd-btn" type="button" onClick={card}>
                  <i className="fas fa-download" /> Card
                </button>
              </>
            )}
            <button className="bd-btn close" type="button" onClick={onClose}>
              <i className="fas fa-times" /> Close
            </button>
          </div>
        </header>

        {!bill ? (
          <div className="bd-empty">Loading bill…</div>
        ) : (
          <div className="bd-body">
            <div className="bd-top">
              <section className="bd-card">
                <p className="bd-card-h">Billed to</p>
                <h4 className="bd-name">{bill.customerName || 'Walk-in'}</h4>
                <div className="bd-meta">
                  {hasVal(bill.customerPhone) ? <div>{bill.customerPhone}</div> : null}
                  {hasVal(bill.customerGstin) ? <div>GSTIN {bill.customerGstin}</div> : null}
                  {hasVal(bill.customerAddress) ? <div>{bill.customerAddress}</div> : null}
                </div>
                <div className="bd-chips">
                  <span className="bd-chip">{payLabel(bill.paymentMode)}</span>
                  {bill.isTaxBill === 1 && <span className="bd-chip gst">GST</span>}
                  {due ? <span className="bd-chip due">Due</span> : <span className="bd-chip ok">Paid</span>}
                  {status ? <span className="bd-chip exch">{status}</span> : null}
                </div>
              </section>
              <section className="bd-card">
                <p className="bd-card-h">Account</p>
                <div className="bd-facts">
                  <div className="bd-fact pay"><span>Payable</span><b>{money(bill.payable)}</b></div>
                  <div className="bd-fact"><span>Paid</span><b>{money(bill.paid)}</b></div>
                  <div className="bd-fact"><span>Old balance</span><b>{money(bill.oldBalance)}</b></div>
                  <div className={`bd-fact ${due ? 'due' : ''}`}><span>Bill balance</span><b>{money(bill.balance)}</b></div>
                  <div className="bd-fact final"><span>Final balance</span><b>{money(finalDue)}</b></div>
                </div>
              </section>
            </div>

            <section className="bd-section">
              <div className="bd-section-h">Items · {(bill.items || []).length}</div>
              <div className="bd-table-wrap">
                <table className="bd-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Product</th>
                      <th>HSN</th>
                      <th>Unit</th>
                      <th>Status</th>
                      <th className="num">Qty</th>
                      <th className="num">Price</th>
                      <th className="num">Disc</th>
                      <th className="num">GST%</th>
                      <th className="num">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(bill.items || []).length === 0 && (
                      <tr><td colSpan={10} className="bd-empty">No line items.</td></tr>
                    )}
                    {(bill.items || []).map((line, i) => (
                      <tr key={`${line.name}-${i}`}>
                        <td>{i + 1}</td>
                        <td>
                          <div className="bd-prod">{line.name}</div>
                          {line.code ? <div className="bd-code">{line.code}</div> : null}
                        </td>
                        <td>{line.hsn || '—'}</td>
                        <td>{line.unitName || '—'}</td>
                        <td>{lineStatus(line.isExchanged)}</td>
                        <td className="num">{n2(line.qty)}</td>
                        <td className="num">{n2(line.price)}</td>
                        <td className="num">{n2(line.discount)}</td>
                        <td className="num">{n2(line.gst)}</td>
                        <td className="num"><b>{n2(line.total)}</b></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <div className="bd-foot">
              <section className="bd-section" style={{ marginBottom: 0 }}>
                <div className="bd-section-h">Payments</div>
                {(bill.payments || []).length === 0 ? (
                  <div className="bd-empty">No payment rows.</div>
                ) : (
                  <div className="bd-table-wrap">
                    <table className="bd-table">
                      <thead>
                        <tr>
                          <th>Date</th><th>Mode</th><th>Method</th>
                          <th className="num">Paid</th><th className="num">Balance</th>
                        </tr>
                      </thead>
                      <tbody>
                        {bill.payments.map((p, i) => (
                          <tr key={`${p.date}-${i}`}>
                            <td>{p.date}</td>
                            <td>{p.mode}</td>
                            <td>{p.method}</td>
                            <td className="num">{n2(p.paid)}</td>
                            <td className="num">{n2(p.balance)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
              <section className="bd-card bd-sum">
                <p className="bd-card-h">Totals</p>
                <div className="bd-sum-row"><span>Total</span><b>{money(bill.priceTotal)}</b></div>
                {Number(bill.productDiscount) > 0 && (
                  <div className="bd-sum-row"><span>Item discount</span><b>- {money(bill.productDiscount)}</b></div>
                )}
                {Number(bill.extraDiscount) > 0 && (
                  <div className="bd-sum-row"><span>Extra discount</span><b>- {money(bill.extraDiscount)}</b></div>
                )}
                {Number(bill.exchangePointUsed) > 0 && (
                  <div className="bd-sum-row"><span>Exchange point</span><b>- {money(bill.exchangePointUsed)}</b></div>
                )}
                <div className="bd-sum-row pay"><span>Payable</span><b>{money(bill.payable)}</b></div>
                <div className="bd-sum-row"><span>Cash</span><b>{money(bill.cashPaid)}</b></div>
                <div className="bd-sum-row"><span>Bank</span><b>{money(bill.bankPaid)}</b></div>
                <div className="bd-sum-row old"><span>Old balance</span><b>{money(bill.oldBalance)}</b></div>
                <div className="bd-sum-row final"><span>Final balance</span><b>{money(bill.finalBalance)}</b></div>
              </section>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export const useBillDetail = () => {
  const [billNo, setBillNo] = useState<string | null>(null);
  return {
    openBill: (no?: string | null) => {
      const value = (no || '').trim();
      if (value) setBillNo(value);
    },
    billModal: billNo ? <BillDetailModal billNo={billNo} onClose={() => setBillNo(null)} /> : null,
  };
};

export default BillDetailModal;
