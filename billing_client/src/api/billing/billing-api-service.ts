import HttpClientWrapper from '../http-client-wrapper';

export class BillingApiService {
  private http = new HttpClientWrapper();

  options = () => this.http.get('/v1/billing/options');
  menu = () => this.http.get('/v1/billing/menu');
  searchProducts = (term: string) => this.http.get(`/v1/billing/products?term=${encodeURIComponent(term)}`);
  productByCode = (code: string) => this.http.get(`/v1/billing/products/by-code?code=${encodeURIComponent(code)}`);
  productByName = (name: string) => this.http.get(`/v1/billing/products/by-name?name=${encodeURIComponent(name)}`);
  productStock = (id: number) => this.http.get(`/v1/billing/products/${id}/stock`);
  productHistory = (id: number, customerId?: number) =>
    this.http.get(`/v1/billing/products/${id}/history${customerId ? `?customerId=${customerId}` : ''}`);
  searchCustomers = (query?: string, phone?: string) => {
    const params = new URLSearchParams();
    if (query) params.set('query', query);
    if (phone) params.set('phone', phone);
    return this.http.get(`/v1/billing/customers?${params.toString()}`);
  };
  saveBill = (payload: any) => this.http.post('/v1/billing/save', payload);
  saveHold = (payload: any) => this.http.post('/v1/billing/hold', payload);
  holds = () => this.http.get('/v1/billing/holds');
  holdDetails = (id: number) => this.http.get(`/v1/billing/holds/${id}`);
  printHold = (id: number) => this.http.get(`/v1/billing/holds/${id}/print`);
  cancelHold = (id: number) => this.http.post(`/v1/billing/holds/${id}/cancel`, {});
  recentBills = () => this.http.get('/v1/billing/recent');
  monthBills = (year: number, month: number, page = 0, size = 12) =>
    this.http.get(`/v1/billing/month-bills?year=${year}&month=${month}&page=${page}&size=${size}`);
  searchBills = (params: {
    from: string;
    to: string;
    billNo?: string;
    customer?: string;
    phone?: string;
    customerId?: number;
    paymentMode?: number;
    taxBill?: number;
    status?: number;
    page?: number;
    size?: number;
  }) => {
    const q = new URLSearchParams({ from: params.from, to: params.to });
    if (params.billNo) q.set('billNo', params.billNo);
    if (params.customer) q.set('customer', params.customer);
    if (params.phone) q.set('phone', params.phone);
    if (params.customerId) q.set('customerId', String(params.customerId));
    if (params.paymentMode) q.set('paymentMode', String(params.paymentMode));
    if (params.taxBill) q.set('taxBill', String(params.taxBill));
    if (params.status) q.set('status', String(params.status));
    q.set('page', String(params.page || 0));
    q.set('size', String(params.size || 25));
    return this.http.get(`/v1/billing/bills?${q}`);
  };
  editBill = (billNo: string) => this.http.get(`/v1/billing/edit/${encodeURIComponent(billNo)}`);
  updateBill = (billId: number, payload: any) => this.http.post(`/v1/billing/update/${billId}`, payload);
  printBill = (billNo: string) => this.http.get(`/v1/billing/print/${encodeURIComponent(billNo)}`);
  dispatchPrint = (billNo: string) => this.http.post(`/v1/billing/print/${encodeURIComponent(billNo)}`, {});
}

export const billingApi = new BillingApiService();
