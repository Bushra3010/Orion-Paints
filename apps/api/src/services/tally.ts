import { config } from '../config.js';
import { money, toPaise, xmlEscape } from '../lib/export.js';
import { monthEndCompact, monthLabel } from '../lib/periods.js';

export interface TallyCn {
  cnNumber: string;
  dealerName: string;
  dealerCode: string;
  month: string;
  /** Daily CN date (YYYY-MM-DD); monthly CNs leave it out and use the month end. */
  date?: string;
  validScans: number;
  approvedAmount: number;
}

/**
 * TallyPrime "Import Data" envelope with one Credit Note voucher per party:
 *   Cr  <dealer party ledger>              approved amount   (ISDEEMEDPOSITIVE=No,  positive AMOUNT)
 *   Dr  <coupon reimbursement expense>     approved amount   (ISDEEMEDPOSITIVE=Yes, negative AMOUNT)
 * Each voucher nets to zero. The party ledger name must match the dealer's ledger in Tally exactly.
 */
export function tallyXml(cns: TallyCn[]): { xml: string; totalPaise: number } {
  let totalPaise = 0;
  const vouchers = cns.map((cn) => {
    const paise = toPaise(cn.approvedAmount);
    totalPaise += paise;
    const amt = money(paise / 100);
    const party = xmlEscape(cn.dealerName);
    const narration = xmlEscape(
      `Painter loyalty coupon reimbursement for ${cn.date ?? monthLabel(cn.month)}: ${cn.validScans} valid QR scans paid in cash at counter by ${cn.dealerName} (${cn.dealerCode}).`,
    );
    return `   <TALLYMESSAGE xmlns:UDF="TallyUDF">
    <VOUCHER VCHTYPE="Credit Note" ACTION="Create" OBJVIEW="Accounting Voucher View">
     <DATE>${cn.date ? cn.date.replace(/-/g, '') : monthEndCompact(cn.month)}</DATE>
     <VOUCHERTYPENAME>Credit Note</VOUCHERTYPENAME>
     <VOUCHERNUMBER>${xmlEscape(cn.cnNumber)}</VOUCHERNUMBER>
     <REFERENCE>${xmlEscape(cn.cnNumber)}</REFERENCE>
     <PARTYLEDGERNAME>${party}</PARTYLEDGERNAME>
     <PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>
     <ISINVOICE>No</ISINVOICE>
     <NARRATION>${narration}</NARRATION>
     <ALLLEDGERENTRIES.LIST>
      <LEDGERNAME>${party}</LEDGERNAME>
      <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
      <ISPARTYLEDGER>Yes</ISPARTYLEDGER>
      <AMOUNT>${amt}</AMOUNT>
     </ALLLEDGERENTRIES.LIST>
     <ALLLEDGERENTRIES.LIST>
      <LEDGERNAME>${xmlEscape(config.tally.expenseLedger)}</LEDGERNAME>
      <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
      <ISPARTYLEDGER>No</ISPARTYLEDGER>
      <AMOUNT>-${amt}</AMOUNT>
     </ALLLEDGERENTRIES.LIST>
    </VOUCHER>
   </TALLYMESSAGE>`;
  });
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
 <HEADER>
  <TALLYREQUEST>Import Data</TALLYREQUEST>
 </HEADER>
 <BODY>
  <IMPORTDATA>
   <REQUESTDESC>
    <REPORTNAME>Vouchers</REPORTNAME>
    <STATICVARIABLES>
     <SVCURRENTCOMPANY>${xmlEscape(config.tally.company)}</SVCURRENTCOMPANY>
    </STATICVARIABLES>
   </REQUESTDESC>
   <REQUESTDATA>
${vouchers.join('\n')}
   </REQUESTDATA>
  </IMPORTDATA>
 </BODY>
</ENVELOPE>
`;
  return { xml, totalPaise };
}
