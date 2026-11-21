# Mercury Books default Chart of Accounts (captured template)

Captured from the live Chart of Accounts page (183 ledgers). Format: `code name`. **N** = normal balance (D = debit, C = credit).
Account-specific bank ledgers are summarized, not listed. Use this as the seed COA for the rebuild (`seed/coa.ts`).

Mercury's numbering: 5-digit codes with gaps of 50–100, so users can insert accounts between them. Bank/card accounts get 4-digit codes
(`1101…1117` checking/savings under Cash, `2101` Mercury Credit card under Credit Cards Payable). Each one is linked to a source account.

## Assets
**Current Assets (D):** 10000 Cash and Cash Equivalents · 10100 Petty Cash · 10300 Savings and Treasury Accounts · 10400 Payment Processor Balances ·
10600 Undeposited Funds · 10900 Cash - Adjustments · 13000 Prepaid Expenses · 13100 Prepaid Insurance · 14100 Inventory · 14150 Inventory In Transit ·
14400 Short-Term Investments · 15000 Other Current Assets
*Linked bank ledgers:* 1101–1117 (one per Mercury checking/savings account; parent = Cash and Cash Equivalents)

**Non-Current Assets (D):** 16000 Loans To Shareholders · 16600 Intangible Assets · 16630 Fixed Assets · 16640 Fixed Assets: Computers and Equipment ·
16650 Fixed Assets: Furniture and Fixtures · 16660 Fixed Assets: Leasehold Improvements · 16680 Fixed Assets: Vehicles · 16850 Startup and Organizational Costs ·
16900 Security Deposits · 18000 Other Non-Current Assets
**Non-Current contra-assets (C):** 16610 Accumulated Amortization - Intangible Assets · 16645 Accumulated Depreciation: Computers and Equipment ·
16655 Accumulated Depreciation: Furniture and Fixtures · 16665 Accumulated Depreciation: Leasehold Improvements · 16685 Accumulated Depreciation: Vehicles ·
16690 Fixed Assets: Other · 16695 Accumulated Depreciation: Other

**Transfers Between Accounts — clearing (D, should net to 0):** 19000 Transfers Between Accounts · 19200 Processor Transfers in Transit ·
19300 Credit Card Payments in Transit · 19400 Bill Pay Clearing

## Liabilities
**Current (C):** 21000 Credit Cards Payable (parent of linked card ledgers, e.g. 2101) · 21990 Credit Cards Payable - Adjustments · 24150 Wages Payable ·
24200 Sales Taxes Payable · 24400 Payroll Taxes Payable · 24500 Short Term Debt · 24900 Other Current Liabilities · 24980 Stock Exercise Clearing · 24990 Payroll Clearing
**Non-Current (C):** 27000 Loans From Shareholders · 27050 Long Term Debt · 27200 Convertible Notes Payable · 27900 Other Non-Current Liabilities

## Equity
**(C):** 31000 Common Stock · 31100 Preferred Stock · 32000 Additional Paid-In Capital · 32200 Owner, Partner, or Member Contributions ·
32400 Owner, Partner, or Member Capital · 33000 SAFE Notes
**(D):** 32300 Owner, Partner, or Member Draws · 32500 Equity Issuance Costs · 37000 Dividends and Distributions Paid · 38000 Treasury Stock
**Retained Earnings (C, system):** 80100 Opening Balance Retained Earnings · 80200 Retained Earnings · 80300 Current Year Earnings

## Revenues
**Operating (C):** 41000 Sales Revenue · 41100 Subscription Revenue · 41200 Services Revenue · 41300 Product Revenue · 41400 Usage Revenue · 41900 Other Revenue
**Operating contra-revenue (D):** 41150/41160 Subscription Revenue: Refunds/Discounts · 41250/41260 Services Revenue: Refunds/Discounts ·
41350/41360 Product Revenue: Refunds/Discounts · 41450/41460 Usage Revenue: Refunds/Discounts · 42300 Chargebacks and Disputes
**Other Income (C):** 43000 Dividend Income · 43100 Interest Income · 43450 Gain or Loss on Disposal of Fixed Assets · 43500 Other Income ·
43520 Credit Card Rewards and Cashback · 43580 Grant Income · 43590 Tax Credit Income · 43600 **Uncategorized Cash Inflow**

## Expenses
**Cost of Goods Sold (D):** 51000 Cost of Revenue · 51100 …Inventory · 51200 …Hosting and Infrastructure · 51250 …AI Models and Inference · 51300 …Software ·
51400 …Payment Processing Fees · 51450 …Platform Fees · 51500 …Shipping and Fulfillment · 51600 …Contractors · 51700 …Employees · 51900 …Other

**Operating Expenses (D):**
- Payroll: 53000 Payroll Expenses · 53010 Salaries and Wages · 53020 Bonuses · 53040 Commissions · 53100 Officers' Salaries · 53150 Guaranteed Payments to Partners ·
  53180 Contractors and Consultants · 53200 Benefits Expense · 53210 Group Term Life Insurance · 53230 Officers' Life Insurance ·
  53250 Shareholder Health Insurance (2% S-Corp) · 53300 Retirement Plan Contributions · 53400 Payroll Taxes · 53500 Payroll Processing Fees
- People: 53530 Recruiting · 53540 Employee Reimbursements · 53550 Other Employee Costs · 53560 Learning, Training, and Development · 53580 Employee Gifts · 53620 Team Events
- R&D: 53690 Research and Development · 53710 R&D Compute and Data
- Sales & Marketing: 53790 Sales and Marketing · 53810 Advertising · 53820 Influencer and Affiliate Marketing · 53830 Conferences, Events, and Sponsorships · 53840 Swag · 53890 Other Sales and Marketing
- Facilities: 53910 Rent · 53930 Utilities, Phone, and Internet · 53950 Repairs and Maintenance
- Technology: 54000 Technology · 54020 Software and Subscriptions · 54040 Computers and Hardware · 54080 Other Technology
- Insurance: 54800 Insurance · 54820 Business Insurance · 54840 Workers' Compensation Insurance · 54860 Other Insurance
- Professional services: 55000 Professional Services · 55020 Legal · 55040 Accounting, Tax, and Audit · 55070 Other Professional Services · 55090 Design and Creative Services
- Vehicle & travel: 55370 Vehicle Lease · 55390 Gas and Auto · 55400 Travel · 55420 Airfare · 55440 Lodging · 55460 Ground Transportation · 55470 Travel Meals · 55490 Travel - Other
- Meals & office: 55500 Meals · 55600 Entertainment · 55620 Office Supplies · 55640 Equipment and Small Tools · 55660 Shipping and Postage · 55680 Bank Fees
- Taxes & licenses: 55800 Taxes and Licenses · 55820 Dues, Licenses, and Registrations · 55840 Franchise and State Taxes · 55880 Sales and Use Tax · 55890 Other Taxes and Licenses
- Other: 55930 Charitable Contributions · 56000 Penalties and Settlements · 56200 Depreciation · 56250 Amortization of Intangibles · 56900 Other Operating Expenses

**Other Expenses (D):** 59000 Interest Paid · 59500 Non-Operating Expenses · 59900 **Uncategorized Cash Outflow** · 60100 Income Taxes

## Ledger attributes to model (from `POST /books/{id}/ledgers`)
`id, name, sortCode (the code), type, subType, debitCredit, parent, editable, deletable, isRequired (system), isAutocatCategory (model may predict it),
reportCashFlow (counts as cash in cash-flow report), createdAt` + opening balance.
