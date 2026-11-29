package com.billing.pos;

import com.billing.admin.AdminService;
import com.billing.admin.dto.CompanyDetailsData;
import com.billing.common.JdbcPageHelper;
import com.billing.core.pagination.PageResult;
import com.billing.master.dto.NamedItemData;
import com.billing.pos.dto.BillingMenuData;
import com.billing.pos.dto.BillingOptionsData;
import com.billing.pos.dto.CustomerData;
import com.billing.pos.dto.EditBillLoadData;
import com.billing.pos.dto.MonthBillCard;
import com.billing.pos.dto.PrintBillData;
import com.billing.pos.dto.ProductHistoryData;
import com.billing.pos.dto.ProductLookupData;
import com.billing.pos.dto.QuotationData;
import com.billing.pos.dto.QuotationEditData;
import com.billing.pos.dto.QuotationLineData;
import com.billing.pos.dto.RecentBillData;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import jakarta.annotation.PostConstruct;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Service
@RequiredArgsConstructor
public class BillingReadService {

    private final JdbcTemplate jdbcTemplate;
    private volatile boolean quotationFlagsReady;

    @PostConstruct
    public void ensureQuotationFlags() {
        if (quotationFlagsReady) {
            return;
        }
        addQuotationColumn("is_tax_bill", "TINYINT NOT NULL DEFAULT 1");
        addQuotationColumn("is_commission", "TINYINT NOT NULL DEFAULT 0");
        addBillColumn("exchPoint", "DOUBLE(10,3) NOT NULL DEFAULT 0.000");
        quotationFlagsReady = true;
    }

    private void addQuotationColumn(String name, String definition) {
        Integer count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'prod_quotation' AND COLUMN_NAME = ?",
                Integer.class,
                name
        );
        if (count == null || count == 0) {
            jdbcTemplate.execute("ALTER TABLE prod_quotation ADD COLUMN " + name + " " + definition);
        }
    }

    private void addBillColumn(String name, String definition) {
        try {
            Integer count = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'prod_bill' AND COLUMN_NAME = ?",
                    Integer.class,
                    name
            );
            if (count == null || count == 0) {
                jdbcTemplate.execute("ALTER TABLE prod_bill ADD COLUMN " + name + " " + definition);
            }
        } catch (Exception ignored) {
            // existing databases keep 0 until the column can be added
        }
    }
    private final AdminService adminService;

    public BillingOptionsData options(Long userId) {
        Integer discPer = 100;
        try {
            discPer = jdbcTemplate.queryForObject(
                    "SELECT IFNULL(disc_per, 100) FROM users WHERE id = ?",
                    Integer.class,
                    userId
            );
        } catch (Exception ignored) {
            discPer = 100;
        }
        Integer permCount = 0;
        try {
            permCount = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM user_special_permission WHERE user_id = ? AND content_id = 1",
                    Integer.class,
                    userId
            );
        } catch (Exception ignored) {
            permCount = 0;
        }
        BillingOptionsData data = new BillingOptionsData();
        data.setDiscPer(discPer == null ? 100 : discPer);
        data.setCanBillWithoutStock(permCount != null && permCount > 0);
        var company = adminService.company();
        Integer billingType = company.getBillingType();
        data.setBillingType(billingType != null && billingType == 2 ? 2 : 1);
        Integer editablePrice = company.getIsEditablePrice();
        data.setIsEditablePrice(editablePrice != null && editablePrice == 1 ? 1 : 0);
        return data;
    }

    public BillingMenuData menu() {
        BillingMenuData data = new BillingMenuData();
        data.setCategories(jdbcTemplate.query(
                "SELECT id, NAME AS name FROM prod_category WHERE is_active = 1 ORDER BY NAME",
                (rs, i) -> {
                    NamedItemData row = new NamedItemData();
                    row.setId(rs.getLong("id"));
                    row.setName(rs.getString("name"));
                    return row;
                }
        ));
        data.setProducts(jdbcTemplate.query(
                "SELECT a.id, a.code, a.name, a.category_id, b.mrp AS selected_mrp, " +
                        "IFNULL(b.disc_type, 0) AS disc_type, IFNULL(b.discount, 0) AS master_discount, " +
                        "ROUND(CASE WHEN b.disc_type = 1 THEN b.discount " +
                        "WHEN b.disc_type = 2 THEN (b.mrp * b.discount) / 100 ELSE 0 END, 2) AS discount_amount, " +
                        "b.id AS batch_id, a.unit_id, IFNULL(u.name,'') AS unit_name, IFNULL(b.commission,0) AS commission, " +
                        "IFNULL(u.convertion_unit,'') AS convertion_unit, IFNULL(s.total_stock, 0) AS total_stock " +
                        "FROM prod_product a " +
                        "JOIN prod_batch b ON b.product_id = a.id AND b.id = (SELECT MIN(id) FROM prod_batch WHERE product_id = a.id) " +
                        "LEFT JOIN prod_units u ON u.id = a.unit_id " +
                        "LEFT JOIN (SELECT product_id, SUM(stock) AS total_stock FROM prod_batch GROUP BY product_id) s ON s.product_id = a.id " +
                        "WHERE a.is_active = 1 ORDER BY a.name",
                (rs, i) -> {
                    ProductLookupData row = mapProduct(rs, i);
                    row.setCategoryId(rs.getLong("category_id"));
                    row.setStock(rs.getDouble("total_stock"));
                    return row;
                }
        ));
        return data;
    }

    public List<String> searchProductNames(String term) {
        String like = "%" + term + "%";
        return jdbcTemplate.query(
                "SELECT name FROM prod_product WHERE is_active = 1 AND (name LIKE ? OR CAST(code AS CHAR) LIKE ?) " +
                        "ORDER BY CASE WHEN CAST(code AS CHAR) = ? THEN 0 WHEN CAST(code AS CHAR) LIKE ? THEN 1 ELSE 2 END, name LIMIT 20",
                (rs, i) -> rs.getString("name"),
                like, like, term, term + "%"
        );
    }

    public ProductLookupData findProductByCode(String code) {
        List<ProductLookupData> rows = jdbcTemplate.query(
                productLookupSql("a.code = ?"),
                this::mapProduct,
                code
        );
        return rows.isEmpty() ? null : withStock(rows.get(0));
    }

    public ProductLookupData findProductByName(String name) {
        List<ProductLookupData> rows = jdbcTemplate.query(
                productLookupSql("a.name = ?"),
                this::mapProduct,
                name
        );
        return rows.isEmpty() ? null : withStock(rows.get(0));
    }

    public Double productStock(Long productId) {
        Double stock = jdbcTemplate.query(
                "SELECT SUM(stock) AS total_stock FROM prod_batch WHERE product_id = ?",
                rs -> rs.next() ? rs.getDouble("total_stock") : 0d,
                productId
        );
        return stock == null ? 0d : stock;
    }

    public List<CustomerData> searchCustomers(String query, String phone) {
        if (phone != null && !phone.isBlank()) {
            return jdbcTemplate.query(
                    customerSql("a.phone_number LIKE ?"),
                    this::mapCustomer,
                    "%" + phone + "%"
            );
        }
        return jdbcTemplate.query(
                customerSql("a.name LIKE ?"),
                this::mapCustomer,
                "%" + (query == null ? "" : query) + "%"
        );
    }

    public List<QuotationData> quotationList() {
        ensureQuotationFlags();
        return jdbcTemplate.query(
                "SELECT id, bill_display, cusName, cusPhn, payable, extraDisc, customerId, date, time, is_tax_bill, is_commission " +
                        "FROM prod_quotation WHERE is_cancelled = 0 AND is_billed = 0 " +
                        "ORDER BY date DESC, time DESC",
                (rs, i) -> mapQuotation(rs)
        );
    }

    public QuotationEditData quotationForEdit(Long quotId) {
        ensureQuotationFlags();
        List<QuotationData> headers = jdbcTemplate.query(
                "SELECT id, bill_display, cusName, cusPhn, payable, extraDisc, customerId, date, time, is_tax_bill, is_commission " +
                        "FROM prod_quotation WHERE id = ? AND is_cancelled = 0",
                (rs, i) -> mapQuotation(rs),
                quotId
        );
        if (headers.isEmpty()) {
            throw new RuntimeException("Hold not found");
        }
        QuotationData header = headers.get(0);
        List<QuotationLineData> lines = quotationDetails(quotId);
        boolean anyGst = lines.stream().anyMatch(line -> line.getGst() != null && line.getGst() > 0);
        boolean commissionFromTotal = lines.stream().anyMatch(line -> {
            double qty = line.getQty() == null ? 0 : line.getQty();
            double price = line.getPrice() == null ? 0 : line.getPrice();
            double disc = line.getDiscount() == null ? 0 : line.getDiscount();
            double total = line.getTotal() == null ? 0 : line.getTotal();
            return total + 0.05 < (qty * price - disc);
        });
        QuotationEditData data = new QuotationEditData();
        data.setCustomerName(header.getCustomerName());
        data.setCustomerPhone(header.getCustomerPhone());
        data.setCustomerId(header.getCustomerId());
        data.setExtraDiscount(header.getExtraDiscount());
        int storedTax = header.getIsTaxBill() == null ? 1 : header.getIsTaxBill();
        data.setIsTaxBill(storedTax == 0 ? 0 : (anyGst || storedTax == 1 ? 1 : 0));
        int commission = header.getIsCommission() == null ? 0 : header.getIsCommission();
        if (commission == 0 && commissionFromTotal) {
            commission = 1;
        }
        data.setIsCommission(commission);
        data.setLines(lines);
        return data;
    }

    private QuotationData mapQuotation(java.sql.ResultSet rs) throws java.sql.SQLException {
        QuotationData row = new QuotationData();
        row.setId(rs.getLong("id"));
        row.setBillDisplay(rs.getString("bill_display"));
        row.setCustomerName(rs.getString("cusName"));
        row.setCustomerPhone(rs.getString("cusPhn"));
        row.setPayable(rs.getDouble("payable"));
        row.setExtraDiscount(rs.getDouble("extraDisc"));
        row.setCustomerId(rs.getLong("customerId"));
        row.setDate(String.valueOf(rs.getDate("date")));
        row.setTime(String.valueOf(rs.getTime("time")));
        row.setIsTaxBill(rs.getInt("is_tax_bill"));
        row.setIsCommission(rs.getInt("is_commission"));
        return row;
    }

    public List<QuotationLineData> quotationDetails(Long quotId) {
        return jdbcTemplate.query(
                "SELECT d.prod_id, p.name AS prod_name, p.code, d.qty, d.price, d.disc, d.total, d.gst, " +
                        "IFNULL(b.id, 0) AS batch_id, IFNULL(b.commission, 0) AS commission, IFNULL(u.name, '') AS unit_name " +
                        "FROM prod_quotation_details d " +
                        "JOIN prod_product p ON p.id = d.prod_id " +
                        "LEFT JOIN prod_batch b ON b.product_id = p.id " +
                        "LEFT JOIN prod_units u ON u.id = p.unit_id " +
                        "WHERE d.quot_id = ? AND d.is_cancelled = 0",
                (rs, i) -> {
                    QuotationLineData row = new QuotationLineData();
                    row.setProductId(rs.getLong("prod_id"));
                    row.setName(rs.getString("prod_name"));
                    row.setCode(rs.getString("code"));
                    row.setQty(rs.getDouble("qty"));
                    row.setPrice(rs.getDouble("price"));
                    row.setDiscount(rs.getDouble("disc"));
                    row.setTotal(rs.getDouble("total"));
                    row.setGst(rs.getInt("gst"));
                    row.setBatchId(rs.getLong("batch_id"));
                    row.setCommission(rs.getDouble("commission"));
                    row.setUnitName(rs.getString("unit_name"));
                    return row;
                },
                quotId
        );
    }

    public PageResult<MonthBillCard> monthBills(int year, int month, int page, int size) {
        if (year < 2000 || month < 1 || month > 12) {
            throw new RuntimeException("Select a valid month");
        }
        String companyGstin = "";
        try {
            CompanyDetailsData company = adminService.company();
            if (company != null && company.getGstin() != null) {
                companyGstin = company.getGstin();
            }
        } catch (Exception ignored) {
            // company row may be missing
        }
        String fallbackGstin = companyGstin;
        java.time.YearMonth ym = java.time.YearMonth.of(year, month);
        String start = ym.atDay(1).toString();
        String end = ym.atEndOfMonth().toString();
        String sql = "SELECT a.id, a.bill_display, a.payable, a.date, a.time, a.paymentMode, a.is_tax_bill, " +
                "IFNULL(a.exchPoint, 0) AS exch_point, " +
                "IFNULL(c.name, a.cusName) AS customer_name, " +
                "IFNULL(c.phone_number, a.cusPhn) AS phone, " +
                "IFNULL(c.gstin, '') AS gstin, " +
                "EXISTS(SELECT 1 FROM prod_bill_details d WHERE d.bill_id = a.id AND IFNULL(d.is_exchanged,0)=1) AS exchanged, " +
                "EXISTS(SELECT 1 FROM prod_bill_details d WHERE d.bill_id = a.id AND IFNULL(d.is_exchanged,0)=2) AS returned " +
                "FROM prod_bill a LEFT JOIN customers c ON c.id = a.customerId " +
                "WHERE a.is_cancelled = 0 AND a.date BETWEEN ? AND ? " +
                "ORDER BY a.date DESC, a.time DESC, a.id DESC";
        return JdbcPageHelper.query(
                jdbcTemplate,
                sql,
                (rs, i) -> {
                    MonthBillCard row = new MonthBillCard();
                    row.setBillId(rs.getLong("id"));
                    row.setBillDisplay(rs.getString("bill_display"));
                    String name = nz(rs.getString("customer_name"));
                    row.setCustomerName("-".equals(name) ? "" : name);
                    String phone = nz(rs.getString("phone"));
                    row.setCustomerPhone("-".equals(phone) ? "" : phone);
                    row.setDate(String.valueOf(rs.getDate("date")));
                    row.setTime(String.valueOf(rs.getTime("time")));
                    row.setPayable(rs.getDouble("payable"));
                    row.setExchPoint(rs.getDouble("exch_point"));
                    row.setPaymentMode(rs.getInt("paymentMode"));
                    row.setIsTaxBill(rs.getInt("is_tax_bill"));
                    row.setExchanged(rs.getInt("exchanged") == 1);
                    row.setReturned(rs.getInt("returned") == 1);
                    String gstin = nz(rs.getString("gstin"));
                    if (gstin.isEmpty()) {
                        gstin = fallbackGstin;
                    }
                    row.setStateLabel(gstStateLabel(gstin));
                    return row;
                },
                page,
                size,
                start,
                end
        );
    }

    public Map<String, Object> searchBills(String from, String to, String billNo, String customer, String phone,
                                           Long customerId, Integer paymentMode, Integer taxBill, Integer status, int page, int size) {
        LocalDate fromDate;
        LocalDate toDate;
        try {
            fromDate = LocalDate.parse(from == null ? "" : from.trim());
            toDate = LocalDate.parse(to == null ? "" : to.trim());
        } catch (Exception e) {
            throw new RuntimeException("Select a valid date range");
        }
        if (toDate.isBefore(fromDate)) {
            throw new RuntimeException("To date cannot be before from date");
        }
        String companyGstin = "";
        try {
            CompanyDetailsData company = adminService.company();
            if (company != null && company.getGstin() != null) {
                companyGstin = company.getGstin();
            }
        } catch (Exception ignored) {
            // company row may be missing
        }
        String fallbackGstin = companyGstin;
        String billTerm = nz(billNo);
        String customerTerm = nz(customer);
        String phoneTerm = nz(phone);
        int mode = paymentMode == null ? 0 : paymentMode;
        int tax = taxBill == null ? 0 : taxBill;
        int st = status == null ? 0 : status;

        StringBuilder where = new StringBuilder("WHERE a.is_cancelled = 0 AND a.date BETWEEN ? AND ? ");
        List<Object> args = new ArrayList<>();
        args.add(fromDate.toString());
        args.add(toDate.toString());
        if (!billTerm.isEmpty()) {
            where.append("AND a.bill_display LIKE ? ");
            args.add("%" + billTerm + "%");
        }
        if (!customerTerm.isEmpty()) {
            where.append("AND (IFNULL(c.name, '') LIKE ? OR IFNULL(a.cusName, '') LIKE ?) ");
            args.add("%" + customerTerm + "%");
            args.add("%" + customerTerm + "%");
        }
        if (!phoneTerm.isEmpty()) {
            where.append("AND (IFNULL(c.phone_number, '') LIKE ? OR IFNULL(a.cusPhn, '') LIKE ?) ");
            args.add("%" + phoneTerm + "%");
            args.add("%" + phoneTerm + "%");
        }
        if (customerId != null && customerId > 0) {
            where.append("AND a.customerId = ? ");
            args.add(customerId);
        }
        if (mode == 1 || mode == 2 || mode == 3) {
            where.append("AND a.paymentMode = ? ");
            args.add(mode);
        }
        if (tax == 1) {
            where.append("AND a.is_tax_bill = 1 ");
        } else if (tax == 2) {
            where.append("AND IFNULL(a.is_tax_bill, 0) <> 1 ");
        }
        if (st == 1) {
            where.append("AND EXISTS(SELECT 1 FROM prod_bill_details d WHERE d.bill_id = a.id AND IFNULL(d.is_exchanged,0)=1) ");
        } else if (st == 2) {
            where.append("AND EXISTS(SELECT 1 FROM prod_bill_details d WHERE d.bill_id = a.id AND IFNULL(d.is_exchanged,0)=2) ");
        } else if (st == 3) {
            where.append("AND NOT EXISTS(SELECT 1 FROM prod_bill_details d WHERE d.bill_id = a.id AND IFNULL(d.is_exchanged,0)=1) ");
            where.append("AND NOT EXISTS(SELECT 1 FROM prod_bill_details d WHERE d.bill_id = a.id AND IFNULL(d.is_exchanged,0)=2) ");
        } else if (st == 4) {
            where.append("AND IFNULL(a.balance, 0) > 0 ");
        } else if (st == 5) {
            where.append("AND IFNULL(a.balance, 0) <= 0 ");
        }

        String fromJoin = "FROM prod_bill a LEFT JOIN customers c ON c.id = a.customerId ";
        String listFrom = fromJoin
                + "LEFT JOIN (SELECT bill_id, SUM(IFNULL(cash,0)) AS cash, SUM(IFNULL(bank,0)) AS bank "
                + "FROM prod_bill_payment GROUP BY bill_id) pay ON pay.bill_id = a.id ";
        String select = "SELECT a.id, a.bill_display, a.payable, IFNULL(a.paid, 0) AS paid, IFNULL(a.balance, 0) AS balance, "
                + "a.date, a.time, a.paymentMode, a.is_tax_bill, IFNULL(a.exchPoint, 0) AS exch_point, "
                + "IFNULL(a.customerId, 0) AS customer_id, "
                + "IFNULL(c.name, a.cusName) AS customer_name, "
                + "IFNULL(c.phone_number, a.cusPhn) AS phone, "
                + "IFNULL(c.gstin, '') AS gstin, "
                + "IFNULL(pay.cash, 0) AS cash_paid, IFNULL(pay.bank, 0) AS bank_paid, "
                + "EXISTS(SELECT 1 FROM prod_bill_details d WHERE d.bill_id = a.id AND IFNULL(d.is_exchanged,0)=1) AS exchanged, "
                + "EXISTS(SELECT 1 FROM prod_bill_details d WHERE d.bill_id = a.id AND IFNULL(d.is_exchanged,0)=2) AS returned "
                + listFrom + where + "ORDER BY a.date DESC, a.time DESC, a.id DESC";

        PageResult<MonthBillCard> bills = JdbcPageHelper.query(
                jdbcTemplate,
                select,
                (rs, i) -> {
                    MonthBillCard row = new MonthBillCard();
                    row.setBillId(rs.getLong("id"));
                    row.setBillDisplay(rs.getString("bill_display"));
                    String name = nz(rs.getString("customer_name"));
                    row.setCustomerName("-".equals(name) ? "" : name);
                    String phoneVal = nz(rs.getString("phone"));
                    row.setCustomerPhone("-".equals(phoneVal) ? "" : phoneVal);
                    row.setDate(String.valueOf(rs.getDate("date")));
                    row.setTime(String.valueOf(rs.getTime("time")));
                    row.setPayable(rs.getDouble("payable"));
                    row.setPaid(rs.getDouble("paid"));
                    row.setBalance(rs.getDouble("balance"));
                    row.setCashPaid(rs.getDouble("cash_paid"));
                    row.setBankPaid(rs.getDouble("bank_paid"));
                    row.setExchPoint(rs.getDouble("exch_point"));
                    row.setCustomerId(rs.getLong("customer_id"));
                    row.setPaymentMode(rs.getInt("paymentMode"));
                    row.setIsTaxBill(rs.getInt("is_tax_bill"));
                    row.setExchanged(rs.getInt("exchanged") == 1);
                    row.setReturned(rs.getInt("returned") == 1);
                    String gstin = nz(rs.getString("gstin"));
                    if (gstin.isEmpty()) {
                        gstin = fallbackGstin;
                    }
                    row.setStateLabel(gstStateLabel(gstin));
                    return row;
                },
                page,
                size,
                args.toArray()
        );

        Map<String, Object> summary = jdbcTemplate.query(
                "SELECT COUNT(*) AS cnt, IFNULL(SUM(a.payable),0) AS payable, IFNULL(SUM(a.paid),0) AS paid, "
                        + "IFNULL(SUM(a.balance),0) AS balance "
                        + fromJoin + where,
                rs -> {
                    Map<String, Object> row = new LinkedHashMap<>();
                    if (!rs.next()) {
                        row.put("count", 0);
                        row.put("payable", 0d);
                        row.put("paid", 0d);
                        row.put("balance", 0d);
                        return row;
                    }
                    row.put("count", rs.getLong("cnt"));
                    row.put("payable", rs.getDouble("payable"));
                    row.put("paid", rs.getDouble("paid"));
                    row.put("balance", rs.getDouble("balance"));
                    return row;
                },
                args.toArray()
        );

        Map<String, Object> data = new LinkedHashMap<>();
        data.put("bills", bills);
        data.put("summary", summary == null ? Map.of("count", 0, "payable", 0, "paid", 0, "balance", 0) : summary);
        return data;
    }

    public EditBillLoadData editBill(String billNo) {
        String no = billNo == null ? "" : billNo.trim();
        if (no.isEmpty()) {
            throw new RuntimeException("Bill number is required");
        }
        List<EditBillLoadData> headers = jdbcTemplate.query(
                "SELECT b.id, b.bill_display, b.cusName, b.cusPhn, b.customerId, b.is_tax_bill, b.extraDisc, " +
                        "b.paymentMode, b.paymentType, b.balance, b.payable, " +
                        "IFNULL(pay.cash, 0) AS cash, IFNULL(pay.bank, 0) AS bank, " +
                        "IFNULL(c.name, '') AS cust_name, IFNULL(c.phone_number, '') AS phone, " +
                        "IFNULL(c.exchange_point, 0) AS exchange_point, " +
                        "COALESCE(c.is_eligible_for_commission, 0) AS is_eligible " +
                        "FROM prod_bill b " +
                        "LEFT JOIN prod_bill_payment pay ON pay.bill_id = b.id " +
                        "LEFT JOIN customers c ON c.id = b.customerId " +
                        "WHERE b.bill_display = ? AND IFNULL(b.is_cancelled, 0) = 0 LIMIT 1",
                (rs, i) -> {
                    EditBillLoadData data = new EditBillLoadData();
                    data.setBillId(rs.getLong("id"));
                    data.setBillDisplay(rs.getString("bill_display"));
                    String custName = nz(rs.getString("cust_name"));
                    data.setCustomerName(custName.isEmpty() || "-".equals(custName) ? nz(rs.getString("cusName")) : custName);
                    String phone = nz(rs.getString("phone"));
                    data.setCustomerPhone(phone.isEmpty() || "-".equals(phone) ? nz(rs.getString("cusPhn")) : phone);
                    long customerId = rs.getLong("customerId");
                    data.setCustomerId(rs.wasNull() ? 0L : customerId);
                    data.setIsTaxBill(rs.getInt("is_tax_bill"));
                    data.setExtraDisc(rs.getDouble("extraDisc"));
                    data.setPaymentMode(rs.getInt("paymentMode"));
                    int payType = rs.getInt("paymentType");
                    data.setPaymentType(payType <= 0 ? 1 : payType);
                    data.setCashPaid(rs.getDouble("cash"));
                    data.setBankPaid(rs.getDouble("bank"));
                    data.setBalance(rs.getDouble("balance"));
                    data.setPayable(rs.getDouble("payable"));
                    data.setExchangePoint(rs.getDouble("exchange_point"));
                    data.setIsEligibleForCommission(rs.getInt("is_eligible"));
                    return data;
                },
                no
        );
        if (headers.isEmpty()) {
            throw new RuntimeException("Bill not found or has been cancelled");
        }
        EditBillLoadData bill = headers.get(0);
        if ("-".equals(bill.getCustomerName())) {
            bill.setCustomerName("");
        }
        if ("-".equals(bill.getCustomerPhone())) {
            bill.setCustomerPhone("");
        }
        bill.setProducts(jdbcTemplate.query(
                "SELECT d.prod_id, p.name AS prod_name, p.code, d.qty, d.price, d.disc, d.total, d.gst, " +
                        "IFNULL(d.commission, 0) AS commission, IFNULL(u.name, '') AS unit_name, " +
                        "IFNULL((SELECT id FROM prod_batch WHERE product_id = d.prod_id ORDER BY id DESC LIMIT 1), 0) AS batch_id " +
                        "FROM prod_bill_details d " +
                        "JOIN prod_product p ON p.id = d.prod_id " +
                        "LEFT JOIN prod_units u ON u.id = p.unit_id " +
                        "WHERE d.bill_id = ?",
                (rs, i) -> {
                    QuotationLineData row = new QuotationLineData();
                    row.setProductId(rs.getLong("prod_id"));
                    row.setName(rs.getString("prod_name"));
                    row.setCode(rs.getString("code"));
                    row.setQty(rs.getDouble("qty"));
                    row.setPrice(rs.getDouble("price"));
                    row.setDiscount(rs.getDouble("disc"));
                    row.setTotal(rs.getDouble("total"));
                    row.setGst(rs.getInt("gst"));
                    row.setBatchId(rs.getLong("batch_id"));
                    row.setCommission(rs.getDouble("commission"));
                    row.setUnitName(rs.getString("unit_name"));
                    return row;
                },
                bill.getBillId()
        ));
        return bill;
    }

    public List<RecentBillData> recentBills() {
        return jdbcTemplate.query(
                "SELECT id, bill_display, total, paid, DATE, TIME, cusName FROM prod_bill " +
                        "WHERE is_cancelled = 0 ORDER BY id DESC LIMIT 50",
                (rs, i) -> {
                    RecentBillData row = new RecentBillData();
                    row.setId(rs.getLong("id"));
                    row.setBillDisplay(rs.getString("bill_display"));
                    row.setTotal(rs.getDouble("total"));
                    row.setPaid(rs.getDouble("paid"));
                    row.setDate(String.valueOf(rs.getDate("DATE")));
                    row.setTime(String.valueOf(rs.getTime("TIME")));
                    row.setCustomerName(rs.getString("cusName"));
                    return row;
                }
        );
    }

    public List<ProductHistoryData> productHistory(Long productId, Long customerId) {
        String sql = "SELECT pb.bill_display, pb.date, pb.time, pbd.qty, pbd.price, pbd.disc, pbd.total, pb.cusName " +
                "FROM prod_bill pb JOIN prod_bill_details pbd ON pb.id = pbd.bill_id " +
                "WHERE pbd.prod_id = ? AND (pb.is_cancelled IS NULL OR pb.is_cancelled = 0) ";
        if (customerId != null && customerId > 0) {
            sql += "AND pb.customerId = ? ";
        }
        sql += "ORDER BY pb.date DESC, pb.time DESC LIMIT 6";
        Object[] args = (customerId != null && customerId > 0)
                ? new Object[]{productId, customerId}
                : new Object[]{productId};
        return jdbcTemplate.query(sql, (rs, i) -> {
            ProductHistoryData row = new ProductHistoryData();
            row.setBillNo(rs.getString("bill_display"));
            row.setDate(String.valueOf(rs.getDate("date")));
            row.setTime(String.valueOf(rs.getTime("time")));
            row.setQty(rs.getDouble("qty"));
            row.setPrice(rs.getDouble("price"));
            row.setDiscount(rs.getDouble("disc"));
            row.setTotal(rs.getDouble("total"));
            row.setCustomerName(rs.getString("cusName"));
            return row;
        }, args);
    }

    public PrintBillData printBill(String billNo) {
        List<PrintBillData> headers = jdbcTemplate.query(
                "SELECT b.id, b.bill_display, b.cusName, b.cusPhn, b.DATE, b.TIME, b.total, b.prodDisc, b.extraDisc, " +
                        "IFNULL(b.exchPoint, 0) AS exchPoint, b.payable, b.paid, b.balance, b.paymentMode, b.paymentType, b.is_tax_bill, " +
                        "IFNULL(b.customerId, 0) AS customer_id, IFNULL(b.currentBalance, b.balance) AS current_balance, " +
                        "c.name AS cust_name, c.phone_number, c.address, c.gstin " +
                        "FROM prod_bill b LEFT JOIN customers c ON c.id = b.customerId " +
                        "WHERE b.bill_display = ? AND b.is_cancelled = 0",
                (rs, i) -> {
                    PrintBillData data = new PrintBillData();
                    data.setBillId(rs.getLong("id"));
                    data.setCustomerId(rs.getLong("customer_id"));
                    data.setBillDisplay(rs.getString("bill_display"));
                    String custName = nz(rs.getString("cust_name"));
                    data.setCustomerName(custName.isEmpty() ? nz(rs.getString("cusName")) : custName);
                    String phone = nz(rs.getString("phone_number"));
                    data.setCustomerPhone(phone.isEmpty() ? nz(rs.getString("cusPhn")) : phone);
                    data.setCustomerAddress(nz(rs.getString("address")));
                    data.setCustomerGstin(nz(rs.getString("gstin")));
                    data.setDate(String.valueOf(rs.getDate("DATE")));
                    data.setTime(String.valueOf(rs.getTime("TIME")));
                    data.setPriceTotal(rs.getDouble("total"));
                    data.setProductDiscount(rs.getDouble("prodDisc"));
                    data.setExtraDiscount(rs.getDouble("extraDisc"));
                    data.setExchangePointUsed(rs.getDouble("exchPoint"));
                    data.setPayable(rs.getDouble("payable"));
                    data.setPaid(rs.getDouble("paid"));
                    data.setBalance(rs.getDouble("balance"));
                    data.setPaymentMode(rs.getInt("paymentMode"));
                    data.setPaymentType(rs.getInt("paymentType"));
                    data.setIsTaxBill(rs.getInt("is_tax_bill"));
                    data.setOldBalance(0d);
                    data.setFinalBalance(rs.getDouble("current_balance"));
                    return data;
                },
                billNo
        );
        if (headers.isEmpty()) {
            throw new RuntimeException("Bill not found");
        }
        PrintBillData bill = headers.get(0);
        attachAccountBalances(bill);
        CompanyDetailsData company = adminService.company();
        bill.setPrintType(company.getPrintType() == null ? 1 : company.getPrintType());
        bill.setPrinterName(nz(company.getPrinterName()));
        bill.setCompanyName(nz(company.getShopName()));
        bill.setCompanyAddress(nz(company.getAddress()));
        bill.setCompanyGstin(nz(company.getGstin()));
        bill.setCompanyBankDetails(nz(company.getBankDetails()));
        bill.setAmountInWords(AmountInWords.from(bill.getPaid() == null ? 0 : bill.getPaid()));
        bill.setItems(jdbcTemplate.query(
                "SELECT p.code, p.name, d.qty, d.price, d.disc, d.total, d.gst, IFNULL(d.is_exchanged,0) AS is_exchanged, " +
                        "IFNULL(cat.name,'') AS category_name, " +
                        "CASE WHEN p.hsn IS NULL OR p.hsn = 0 THEN '' ELSE CAST(p.hsn AS CHAR) END AS hsn, " +
                        "IFNULL(u.name,'') AS unit_name " +
                        "FROM prod_bill_details d JOIN prod_product p ON p.id = d.prod_id " +
                        "JOIN prod_bill b ON b.id = d.bill_id " +
                        "LEFT JOIN prod_category cat ON cat.id = p.category_id " +
                        "LEFT JOIN prod_units u ON u.id = p.unit_id " +
                        "WHERE b.bill_display = ?",
                (rs, i) -> {
                    PrintBillData.PrintLineData line = new PrintBillData.PrintLineData();
                    line.setCode(rs.getString("code"));
                    line.setName(rs.getString("name"));
                    line.setCategoryName(nz(rs.getString("category_name")));
                    line.setHsn(nz(rs.getString("hsn")));
                    line.setUnitName(nz(rs.getString("unit_name")));
                    line.setQty(rs.getDouble("qty"));
                    line.setPrice(rs.getDouble("price"));
                    line.setDiscount(rs.getDouble("disc"));
                    line.setTotal(rs.getDouble("total"));
                    line.setGst(rs.getInt("gst"));
                    line.setIsExchanged(rs.getInt("is_exchanged"));
                    return line;
                },
                billNo
        ));
        if (bill.getItems() != null) {
            bill.setExchanged(bill.getItems().stream().anyMatch(l -> l.getIsExchanged() != null && l.getIsExchanged() == 1));
            bill.setReturned(bill.getItems().stream().anyMatch(l -> l.getIsExchanged() != null && l.getIsExchanged() == 2));
        }
        attachPayments(bill);
        boolean taxBill = bill.getIsTaxBill() != null && bill.getIsTaxBill() == 1;
        bill.setDocTitle(taxBill ? "Tax Invoice" : "");
        bill.setDocNoLabel("Invoice No.");
        return bill;
    }

    public PrintBillData printHold(Long quotId) {
        List<PrintBillData> headers = jdbcTemplate.query(
                "SELECT q.id, q.bill_display, q.cusName, q.cusPhn, q.date, q.time, q.total, q.prodDisc, q.extraDisc, q.payable, " +
                        "c.name AS cust_name, c.phone_number, c.address, c.gstin " +
                        "FROM prod_quotation q LEFT JOIN customers c ON c.id = q.customerId " +
                        "WHERE q.id = ? AND q.is_cancelled = 0",
                (rs, i) -> {
                    PrintBillData data = new PrintBillData();
                    data.setBillId(rs.getLong("id"));
                    data.setBillDisplay(rs.getString("bill_display"));
                    String custName = nz(rs.getString("cust_name"));
                    data.setCustomerName(custName.isEmpty() ? nz(rs.getString("cusName")) : custName);
                    String phone = nz(rs.getString("phone_number"));
                    data.setCustomerPhone(phone.isEmpty() ? nz(rs.getString("cusPhn")) : phone);
                    data.setCustomerAddress(nz(rs.getString("address")));
                    data.setCustomerGstin(nz(rs.getString("gstin")));
                    data.setDate(String.valueOf(rs.getDate("date")));
                    data.setTime(String.valueOf(rs.getTime("time")));
                    data.setPriceTotal(rs.getDouble("total"));
                    data.setProductDiscount(rs.getDouble("prodDisc"));
                    data.setExtraDiscount(rs.getDouble("extraDisc"));
                    data.setPayable(rs.getDouble("payable"));
                    data.setPaid(0d);
                    data.setBalance(rs.getDouble("payable"));
                    return data;
                },
                quotId
        );
        if (headers.isEmpty()) {
            throw new RuntimeException("Hold not found");
        }
        PrintBillData bill = headers.get(0);
        applyCompany(bill);
        bill.setAmountInWords(AmountInWords.from(bill.getPayable() == null ? 0 : bill.getPayable()));
        bill.setDocTitle("Quotation");
        bill.setDocNoLabel("Quotation No.");
        bill.setItems(jdbcTemplate.query(
                "SELECT p.code, p.name, d.qty, d.price, d.disc, d.total, d.gst, " +
                        "IFNULL(cat.name,'') AS category_name, " +
                        "CASE WHEN p.hsn IS NULL OR p.hsn = 0 THEN '' ELSE CAST(p.hsn AS CHAR) END AS hsn, " +
                        "IFNULL(u.name,'') AS unit_name " +
                        "FROM prod_quotation_details d JOIN prod_product p ON p.id = d.prod_id " +
                        "LEFT JOIN prod_category cat ON cat.id = p.category_id " +
                        "LEFT JOIN prod_units u ON u.id = p.unit_id " +
                        "WHERE d.quot_id = ? AND d.is_cancelled = 0",
                (rs, i) -> {
                    PrintBillData.PrintLineData line = new PrintBillData.PrintLineData();
                    line.setCode(rs.getString("code"));
                    line.setName(rs.getString("name"));
                    line.setCategoryName(nz(rs.getString("category_name")));
                    line.setHsn(nz(rs.getString("hsn")));
                    line.setUnitName(nz(rs.getString("unit_name")));
                    line.setQty(rs.getDouble("qty"));
                    line.setPrice(rs.getDouble("price"));
                    line.setDiscount(rs.getDouble("disc"));
                    line.setTotal(rs.getDouble("total"));
                    line.setGst(rs.getInt("gst"));
                    return line;
                },
                quotId
        ));
        return bill;
    }

    private void applyCompany(PrintBillData bill) {
        CompanyDetailsData company = adminService.company();
        bill.setPrintType(company.getPrintType() == null ? 1 : company.getPrintType());
        bill.setPrinterName(nz(company.getPrinterName()));
        bill.setCompanyName(nz(company.getShopName()));
        bill.setCompanyAddress(nz(company.getAddress()));
        bill.setCompanyGstin(nz(company.getGstin()));
        bill.setCompanyBankDetails(nz(company.getBankDetails()));
    }

    private void attachAccountBalances(PrintBillData bill) {
        double thisDue = bill.getBalance() == null ? 0d : Math.max(0d, bill.getBalance());
        long customerId = resolveCustomerForPrint(bill);
        if (customerId > 0) {
            bill.setCustomerId(customerId);
        }
        double account = customerAccountBalance(customerId);
        // Customer details (customer_account) is the source of old/final due.
        // If this bill still has unpaid that is already inside the account, take it out of old.
        double oldBal = account;
        if (thisDue > 0.001 && account + 0.001 >= thisDue) {
            oldBal = account - thisDue;
        }
        if (oldBal < 0) {
            oldBal = 0;
        }
        bill.setOldBalance(oldBal);
        bill.setFinalBalance(oldBal + thisDue);
    }

    private long resolveCustomerForPrint(PrintBillData bill) {
        long id = bill.getCustomerId() == null ? 0L : bill.getCustomerId();
        if (id > 0) {
            Integer exists = jdbcTemplate.query(
                    "SELECT 1 FROM customers WHERE id = ? AND IFNULL(is_active, 1) = 1 LIMIT 1",
                    rs -> rs.next() ? 1 : 0,
                    id
            );
            if (exists != null && exists > 0) {
                return id;
            }
        }
        String phone = nz(bill.getCustomerPhone()).replaceAll("\\D", "");
        if (phone.length() >= 10) {
            String last10 = phone.substring(phone.length() - 10);
            List<Long> byPhone = jdbcTemplate.query(
                    "SELECT id FROM customers WHERE is_active = 1 "
                            + "AND RIGHT(REPLACE(REPLACE(IFNULL(phone_number,''), '-', ''), ' ', ''), 10) = ? "
                            + "ORDER BY id DESC LIMIT 1",
                    (rs, i) -> rs.getLong(1),
                    last10
            );
            if (!byPhone.isEmpty()) {
                return byPhone.get(0);
            }
        }
        String name = nz(bill.getCustomerName());
        if (!name.isEmpty() && !"-".equals(name)) {
            List<Long> byName = jdbcTemplate.query(
                    "SELECT id FROM customers WHERE is_active = 1 AND name = ? ORDER BY id DESC LIMIT 1",
                    (rs, i) -> rs.getLong(1),
                    name
            );
            if (!byName.isEmpty()) {
                return byName.get(0);
            }
        }
        return 0L;
    }

    private double customerAccountBalance(long customerId) {
        if (customerId <= 0) {
            return 0d;
        }
        Double account = jdbcTemplate.query(
                "SELECT IFNULL(balance, 0) FROM customer_account WHERE customer_id = ?",
                rs -> rs.next() ? rs.getDouble(1) : 0d,
                customerId
        );
        return account == null ? 0d : account;
    }

    private void attachPayments(PrintBillData bill) {
        double cash = 0;
        double bank = 0;
        List<double[]> amounts = jdbcTemplate.query(
                "SELECT IFNULL(cash,0) AS cash, IFNULL(bank,0) AS bank FROM prod_bill_payment WHERE bill_id = ? LIMIT 1",
                (rs, i) -> new double[]{rs.getDouble("cash"), rs.getDouble("bank")},
                bill.getBillId()
        );
        if (!amounts.isEmpty()) {
            cash = amounts.get(0)[0];
            bank = amounts.get(0)[1];
        }
        bill.setCashPaid(cash);
        bill.setBankPaid(bank);
        List<PrintBillData.PrintPaymentRow> rows = new ArrayList<>();
        PrintBillData.PrintPaymentRow first = new PrintBillData.PrintPaymentRow();
        first.setDate(bill.getDate());
        first.setMode(payModeLabel(bill.getPaymentMode()));
        first.setMethod(payTypeLabel(bill.getPaymentType()));
        first.setPaid(cash + bank);
        double initialBal = (bill.getPayable() == null ? 0 : bill.getPayable()) - (cash + bank);
        first.setBalance(Math.max(0, initialBal));
        rows.add(first);
        try {
            rows.addAll(jdbcTemplate.query(
                    "SELECT a.date, CASE WHEN a.mode=1 THEN 'Cash' ELSE 'Bank' END AS mode_name, " +
                            "CASE WHEN a.bankOption=0 THEN '-' WHEN a.bankOption=1 THEN 'UPI' WHEN a.bankOption=2 THEN 'Debit Card' " +
                            "WHEN a.bankOption=3 THEN 'Credit Card' WHEN a.bankOption=4 THEN 'NEFT' WHEN a.bankOption=5 THEN 'Wallet' ELSE '-' END AS method_name, " +
                            "a.paid, a.finalBalance FROM prod_bill_due_collection a WHERE a.bill_id = ? ORDER BY a.date, a.time",
                    (rs, i) -> {
                        PrintBillData.PrintPaymentRow row = new PrintBillData.PrintPaymentRow();
                        row.setDate(String.valueOf(rs.getDate("date")));
                        row.setMode(nz(rs.getString("mode_name")));
                        row.setMethod(nz(rs.getString("method_name")));
                        row.setPaid(rs.getDouble("paid"));
                        row.setBalance(rs.getDouble("finalBalance"));
                        return row;
                    },
                    bill.getBillId()
            ));
        } catch (Exception ignored) {
            // due collection table may be empty or unavailable
        }
        bill.setPayments(rows);
    }

    private String payModeLabel(Integer mode) {
        if (mode == null) return "-";
        return switch (mode) {
            case 1 -> "Cash";
            case 2 -> "Bank";
            case 3 -> "Cash & Bank";
            default -> "-";
        };
    }

    private String payTypeLabel(Integer type) {
        if (type == null) return "-";
        return switch (type) {
            case 1 -> "UPI";
            case 2 -> "Debit Card";
            case 3 -> "Credit Card";
            case 4 -> "NEFT";
            case 5 -> "Wallet";
            default -> "-";
        };
    }

    private String gstStateLabel(String gstin) {
        if (gstin == null || gstin.trim().length() < 2) {
            return "";
        }
        String code = gstin.trim().substring(0, 2);
        String name = switch (code) {
            case "01" -> "Jammu & Kashmir";
            case "02" -> "Himachal Pradesh";
            case "03" -> "Punjab";
            case "04" -> "Chandigarh";
            case "05" -> "Uttarakhand";
            case "06" -> "Haryana";
            case "07" -> "Delhi";
            case "08" -> "Rajasthan";
            case "09" -> "Uttar Pradesh";
            case "10" -> "Bihar";
            case "11" -> "Sikkim";
            case "12" -> "Arunachal Pradesh";
            case "13" -> "Nagaland";
            case "14" -> "Manipur";
            case "15" -> "Mizoram";
            case "16" -> "Tripura";
            case "17" -> "Meghalaya";
            case "18" -> "Assam";
            case "19" -> "West Bengal";
            case "20" -> "Jharkhand";
            case "21" -> "Odisha";
            case "22" -> "Chhattisgarh";
            case "23" -> "Madhya Pradesh";
            case "24" -> "Gujarat";
            case "26" -> "Dadra & Nagar Haveli and Daman & Diu";
            case "27" -> "Maharashtra";
            case "29" -> "Karnataka";
            case "30" -> "Goa";
            case "31" -> "Lakshadweep";
            case "32" -> "Kerala";
            case "33" -> "Tamil Nadu";
            case "34" -> "Puducherry";
            case "35" -> "Andaman & Nicobar";
            case "36" -> "Telangana";
            case "37" -> "Andhra Pradesh";
            case "38" -> "Ladakh";
            case "97" -> "Other Territory";
            default -> "";
        };
        if (name.isEmpty()) {
            return "";
        }
        return code + " - " + name;
    }

    private String nz(String value) {
        return value == null ? "" : value.trim();
    }

    private String productLookupSql(String where) {
        return "SELECT a.id, a.code, a.name, b.mrp AS selected_mrp, " +
                "IFNULL(b.disc_type, 0) AS disc_type, IFNULL(b.discount, 0) AS master_discount, " +
                "ROUND(CASE WHEN b.disc_type = 1 THEN b.discount " +
                "WHEN b.disc_type = 2 THEN (b.mrp * b.discount) / 100 ELSE 0 END, 2) AS discount_amount, " +
                "b.id AS batch_id, a.unit_id, IFNULL(u.name,'') AS unit_name, IFNULL(b.commission,0) AS commission, " +
                "IFNULL(u.convertion_unit,'') AS convertion_unit " +
                "FROM prod_product a JOIN prod_batch b ON b.product_id = a.id " +
                "LEFT JOIN prod_units u ON u.id = a.unit_id WHERE " + where;
    }

    private ProductLookupData mapProduct(java.sql.ResultSet rs, int i) throws java.sql.SQLException {
        ProductLookupData data = new ProductLookupData();
        data.setId(rs.getLong("id"));
        data.setCode(rs.getString("code"));
        data.setName(rs.getString("name"));
        data.setMrp(rs.getDouble("selected_mrp"));
        data.setDiscType(rs.getInt("disc_type"));
        data.setProductDiscount(rs.getDouble("master_discount"));
        data.setDiscount(rs.getDouble("discount_amount"));
        data.setBatchId(rs.getLong("batch_id"));
        data.setUnitId(rs.getLong("unit_id"));
        data.setUnitName(rs.getString("unit_name"));
        data.setCommission(rs.getDouble("commission"));
        data.setConvertionUnit(rs.getString("convertion_unit"));
        return data;
    }

    private ProductLookupData withStock(ProductLookupData data) {
        data.setStock(productStock(data.getId()));
        return data;
    }

    private String customerSql(String where) {
        return "SELECT a.id, a.name, " +
                "CASE WHEN a.phone_number = '' OR a.phone_number IS NULL THEN '-' ELSE a.phone_number END AS phone_number, " +
                "CASE WHEN a.address = '' OR a.address IS NULL THEN '-' ELSE a.address END AS address, " +
                "CASE WHEN a.gstin = '' OR a.gstin IS NULL THEN '-' ELSE a.gstin END AS gstin, " +
                "COALESCE(a.credit_limit, 0) AS credit_limit, COALESCE(a.is_gst, 0) AS is_gst, " +
                "COALESCE(a.is_eligible_for_commission, 0) AS is_eligible_for_commission, " +
                "COALESCE(a.exchange_point, 0) AS exchange_point, " +
                "COALESCE(ca.balance, 0) AS account_balance " +
                "FROM customers a LEFT JOIN customer_account ca ON ca.customer_id = a.id " +
                "WHERE a.is_active = 1 AND " + where + " ORDER BY a.name LIMIT 10";
    }

    private CustomerData mapCustomer(java.sql.ResultSet rs, int i) throws java.sql.SQLException {
        CustomerData data = new CustomerData();
        data.setId(rs.getLong("id"));
        data.setName(rs.getString("name"));
        data.setPhone(rs.getString("phone_number"));
        data.setAddress(rs.getString("address"));
        data.setGstin(rs.getString("gstin"));
        data.setCreditLimit(rs.getDouble("credit_limit"));
        data.setIsGst(rs.getInt("is_gst"));
        data.setIsEligibleForCommission(rs.getInt("is_eligible_for_commission"));
        data.setExchangePoint(rs.getDouble("exchange_point"));
        data.setBalance(rs.getDouble("account_balance"));
        return data;
    }
}
